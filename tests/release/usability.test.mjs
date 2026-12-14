import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, createHash } from 'node:crypto';
import { closeSync, mkdtempSync, openSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { evaluateStudy } from '../../scripts/usability.mjs';

const revision = 'a'.repeat(40);
const tasks = ['wiredFilter', 'circuitFault', 'session5g', 'sdrComparison'];
const script = fileURLToPath(new URL('../../scripts/usability.mjs', import.meta.url));

// Generated in memory with a dummy revision. Never publish this as evidence.
function fixture() {
  const sessions = Array.from({ length: 6 }, (_, i) => ({
    revision,
    engineerId: randomUUID(),
    sessionId: randomUUID(),
    observedAt: '2026-01-01T04:50:01Z',
    externalEngineer: true,
    tasks: Object.fromEntries(
      tasks.map((task, j) => [
        task,
        {
          outcome: i === j ? 'assisted' : 'independent',
          mistookSimulationForMeasurement: false,
          observation: 'Unit test only ' + i + ' ' + j,
        },
      ]),
    ),
  }));
  return {
    format: 'fluxbench-usability',
    version: 1,
    observerId: randomUUID(),
    rosterVerified: true,
    revision,
    sessions,
  };
}

test('five of six is calculated separately for each task', () => {
  const results = fixture();
  const report = evaluateStudy(results, revision);
  assert.equal(report.status, 'passed');
  assert.deepEqual(Object.values(report.independent), [5, 5, 5, 5]);
  for (const key of tasks) {
    const study = fixture();
    study.sessions[5].tasks[key].outcome = 'incomplete';
    const result = evaluateStudy(study, revision);
    assert.equal(result.status, 'failed');
    assert.equal(result.independent[key], 4);
  }
  results.sessions[0].tasks.wiredFilter.mistookSimulationForMeasurement = true;
  const bad = evaluateStudy(results, revision);
  assert.equal(bad.status, 'failed');
  assert.equal(bad.misclassifications, 1);
});

test('rejects invalid participants, unreviewed data, old revisions and missing observations', () => {
  for (const change of [
    (study) => study.sessions.pop(),
    (study) => study.sessions.push(fixture().sessions[0]),
    (study) => (study.sessions[2].engineerId = study.sessions[1].engineerId),
    (study) => (study.sessions[2].sessionId = study.sessions[1].sessionId),
    (study) => (study.observerId = study.sessions[1].engineerId),
    (study) => (study.rosterVerified = false),
    (study) => (study.synthetic = true),
    (study) => (study.revision = 'b'.repeat(40)),
    (study) => (study.sessions[1].revision = 'b'.repeat(40)),
    (study) => (study.sessions[2].externalEngineer = 'true'),
    (study) => (study.sessions[2].observedAt = '2026-02-31T12:00:00Z'),
    (study) => (study.sessions[2].observedAt = '9999-02-21T12:00:00Z'),
    (study) => delete study.sessions[2].tasks.session5g,
    (study) => (study.sessions[0].tasks.sdrComparison.outcome = 'yes'),
    (study) => (study.sessions[0].tasks.sdrComparison.observation = '  '),
    (study) => (study.sessions[0].tasks.sdrComparison.mistookSimulationForMeasurement = 'false'),
  ]) {
    const study = fixture();
    change(study);
    assert.throws(() => evaluateStudy(study, revision));
  }
  const doc = readFileSync(new URL('../../docs/usability.md', import.meta.url), 'utf8');
  const template = JSON.parse(doc.split('```json')[1].split('```')[0]);
  assert.throws(() => evaluateStudy(template, revision));
});

test('CLI fails closed, emits private aggregate counts and verifies an optional observer signature', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fluxbench-study-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'results.json'),
    key = join(dir, 'moderator.pem');
  const env = { ...process.env };
  delete env.FLUXBENCH_USABILITY_PUBLIC_KEY;
  const log = join(dir, 'report.json');
  const run = (expected, sha = revision) => {
    // Collect both streams so extra diagnostics would break the one-JSON-report contract.
    const fd = openSync(log, 'w');
    let result;
    try {
      result = spawnSync(process.execPath, [script, file, '--revision', sha], {
        env,
        stdio: ['ignore', fd, fd],
      });
    } finally {
      closeSync(fd);
    }
    assert.ifError(result.error);
    const stdout = readFileSync(log, 'utf8');
    assert.equal(result.status, expected, stdout);
    assert.ok(!stdout.includes('Unit test') && !stdout.includes('engineerId') && !stdout.includes(dir));
    return JSON.parse(stdout);
  };
  assert.equal(run(2).status, 'invalid');
  writeFileSync(file, 'Unit test invalid syntax');
  run(2);
  writeFileSync(file, Buffer.alloc(256 * 1024 + 1));
  assert.match(run(2).error, /oversized/);
  const study = fixture();
  const data = JSON.stringify(study);
  writeFileSync(file, data);
  run(2, 'aaaaaaa');
  assert.equal(run(0).verification, 'manual');
  assert.equal(run(0).evidenceSha256, createHash('sha256').update(data).digest('hex'));
  study.sessions[0].tasks.session5g.mistookSimulationForMeasurement = true;
  writeFileSync(file, JSON.stringify(study));
  assert.equal(run(1).status, 'failed');
  writeFileSync(file, data);
  env.FLUXBENCH_USABILITY_PUBLIC_KEY = key;
  run(2);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  writeFileSync(key, publicKey.export({ format: 'pem', type: 'spki' }));
  run(2);
  writeFileSync(file + '.sig', sign(null, Buffer.from(data), privateKey));
  assert.equal(run(0).verification, 'ed25519');
  writeFileSync(file, data + '\n');
  run(2);
});
