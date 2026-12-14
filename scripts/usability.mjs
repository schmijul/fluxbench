/** Check an externally reviewed usability study. Never print identities or field notes. */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tasks = ['wiredFilter', 'circuitFault', 'session5g', 'sdrComparison'];
const sha = /^[a-f0-9]{40}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = (data) => createHash('sha256').update(data).digest('hex');

function expect(condition, message) {
  if (!condition) throw Error(message);
}

function fields(data, keys, label) {
  expect(
    data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      Object.keys(data).length === keys.length &&
      keys.every((k) => Object.hasOwn(data, k)),
    'Expected the documented fields for ' + label + '.',
  );
}

function identifier(value) {
  return typeof value === 'string' && uuid.test(value);
}

export function evaluateStudy(study, revision) {
  expect(typeof revision === 'string' && sha.test(revision), 'Supply a full lowercase Git SHA.');
  fields(study, ['format', 'version', 'revision', 'observerId', 'rosterVerified', 'sessions'], 'the study');
  expect(
    study.format === 'fluxbench-usability' && study.version === 1,
    'Expected a Fluxbench usability v1 study.',
  );
  expect(study.revision === revision, 'Study revision differs from the release.');
  expect(
    identifier(study.observerId) && study.rosterVerified === true,
    'An observer must verify the participant roster.',
  );
  expect(
    Array.isArray(study.sessions) && study.sessions.length === 6,
    'Exactly six observed sessions are required.',
  );

  const ids = new Set([study.observerId]);
  const independent = Object.fromEntries(tasks.map((task) => [task, 0]));
  let misclassifications = 0;
  for (const [i, record] of study.sessions.entries()) {
    const label = 'session ' + (i + 1);
    fields(record, ['revision', 'engineerId', 'sessionId', 'observedAt', 'externalEngineer', 'tasks'], label);
    expect(record.revision === revision, 'Revision mismatch for ' + label + '.');
    for (const id of [record.engineerId, record.sessionId]) {
      expect(identifier(id) && !ids.has(id), 'Use distinct participant, session and observer IDs.');
      ids.add(id);
    }
    const when = record.observedAt;
    expect(
      typeof when === 'string' &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(when) &&
        Date.parse(when) <= Date.now() &&
        new Date(when).toISOString() === when.slice(0, -1) + '.000Z',
      'Invalid or future observation time for ' + label + '.',
    );
    expect(record.externalEngineer === true, 'External engineer required for ' + label + '.');
    fields(record.tasks, tasks, 'all four tasks in ' + label);
    for (const key of tasks) {
      const row = record.tasks[key];
      fields(row, ['outcome', 'mistookSimulationForMeasurement', 'observation'], label + ' / ' + key);
      expect(
        ['independent', 'assisted', 'incomplete'].includes(row.outcome) &&
          typeof row.mistookSimulationForMeasurement === 'boolean' &&
          typeof row.observation === 'string' &&
          row.observation.trim().length > 0 &&
          row.observation.length <= 1000,
        'Incomplete observation for ' + label + ' / ' + key + '.',
      );
      if (row.outcome === 'independent') independent[key]++;
      if (row.mistookSimulationForMeasurement) misclassifications++;
    }
  }
  const passed = tasks.every((key) => independent[key] >= 5) && misclassifications === 0;
  return { status: passed ? 'passed' : 'failed', revision, participants: 6, independent, misclassifications };
}

function read(path, limit, label) {
  try {
    const info = statSync(path);
    if (info.isFile() && info.size > 0 && info.size <= limit) return readFileSync(path);
  } catch {
    // Avoid disclosing private paths or observation text in a public CI log.
  }
  throw Error('Missing, unreadable or oversized ' + label + '.');
}

function checkSignature(file, bytes) {
  if (!Object.hasOwn(process.env, 'FLUXBENCH_USABILITY_PUBLIC_KEY')) return { verification: 'manual' };
  const keyBytes = read(process.env.FLUXBENCH_USABILITY_PUBLIC_KEY, 8192, 'observer public key');
  const signature = read(file + '.sig', 64, 'observer signature');
  try {
    const key = createPublicKey(keyBytes);
    if (
      keyBytes.toString().startsWith('-----BEGIN PUBLIC KEY-----') &&
      key.asymmetricKeyType === 'ed25519' &&
      verify(null, bytes, key, signature)
    )
      return {
        verification: 'ed25519',
        publicKeySha256: digest(key.export({ format: 'der', type: 'spki' })),
      };
  } catch {
    // Use one stable diagnostic for unsupported keys and bad signatures.
  }
  throw Error('Observer signature verification failed.');
}

function run(args) {
  const [file, flag, revision] = args;
  expect(
    args.length === 3 && flag === '--revision' && sha.test(revision),
    'Usage: node scripts/usability.mjs <results.json> --revision <fullSHA>',
  );
  const bytes = read(file, 256 * 1024, 'study file');
  const verification = checkSignature(file, bytes);
  let study;
  try {
    study = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw Error('Invalid UTF-8 JSON study.');
  }
  return { ...evaluateStudy(study, revision), ...verification, evidenceSha256: digest(bytes) };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const report = run(process.argv.slice(2));
    console.log(JSON.stringify(report));
    process.exitCode = report.status === 'passed' ? 0 : 1;
  } catch (error) {
    console.log(JSON.stringify({ status: 'invalid', error: error.message }));
    process.exitCode = 2;
  }
}
