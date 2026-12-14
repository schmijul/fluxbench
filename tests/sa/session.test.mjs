import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rehearsal } from '../../dist/studio/radio-session-demo.mjs';
import { reviewTrace } from '../../dist/studio/radio-session-core.mjs';
import { telemetry, validateTopology, expectedDigest } from '../../native/sa/controller.mjs';
import { runSession } from '../../scripts/sa-session.mjs';

const original = await rehearsal();
test('a scheduler rehearsal exercises both directions and disconnects without asserting live acceptance', async () => {
  assert.equal(original.source, 'fixture');
  assert.deepEqual(original, await rehearsal());
  const summary = reviewTrace(original);
  assert.equal(summary.periods.length, 8);
  assert.equal(summary.recovered, 1);
  assert.equal(summary.grants, 801);
  assert.equal(summary.decodedBytes, 1488000);
  assert.ok(summary.periods[1].terminals.A.bytes && summary.periods[1].terminals.B.bytes);
  assert.equal(summary.periods[7].terminals.A.bytes, 0);
  const spoof = reviewTrace({ ...original, source: 'oai' });
  assert.equal(spoof.status, undefined);
  await assert.rejects(runSession({ scenario: 'n78-two-ue', trace: original }), /operator/);
  await assert.rejects(runSession({ scenario: 'fixture' }), /operator/);
});
for (const [label, edit, pattern] of [
  ['unsafe profile', (t) => (t.profile = 'bad'), /n78/],
  ['missing security', (t) => t.events.splice(10, 1), /connect/],
  ['wrong subscriber', (t) => (t.events.find((e) => e.ue === 'X').kind = 'registered'), /Unknown subscriber/],
  ['duplicate identity', (t) => (t.events[15].rnti = t.events[14].rnti), /C-RNTI/],
  ['unconfirmed termination', (t) => (t.cleanStop = false), /shutdown/],
  ['wrong owner', (t) => (t.grants[0][1] = 2), /ownership/],
  ['missing radio resources', (t) => (t.grants[0][4] = 0), /PRB/],
  ['out of band', (t) => (t.grants[0][3] = 101), /PRB/],
  ['overlapping allocations', (t) => (t.grants[101][3] = 0), /Overlapping/],
  ['unrelated recovery', (t) => (t.impairment = { start: 5, end: 20 }), /HARQ recovery/],
  ['missing HARQ failure', (t) => (t.grants[100][9] = true), /HARQ history/],
  ['lost payload', (t) => t.payloads[2].rxBytes--, /Endpoint/],
  ['tampered hash', (t) => (t.payloads[1].rxSha256 = '0'.repeat(64)), /Endpoint/],
  ['duplicate receipt', (t) => (t.payloads[2] = t.payloads[1]), /duplicate/],
  ['broken UL', (t) => (t.grants = t.grants.filter((g) => g[2] === 'DL')), /HARQ/],
  ['starvation', (t) => (t.grants = t.grants.filter((g) => g[1] !== 2)), /Endpoint/],
  ['idle traffic', (t) => t.grants.push([159000, 2, 'DL', 1, 5, 4, 0, 0, 40, true]), /ownership/],
]) {
  test('5G trace rejects ' + label, () => {
    const t = structuredClone(original);
    edit(t);
    assert.throws(() => reviewTrace(t), pattern);
  });
}

test('5G telemetry separates runs and rejects a truncated observer stream', () => {
  const trace = { runId: 'mine', events: [], grants: [] };
  const collector = telemetry(trace);
  const send = (message) => collector.read('FB5G ' + JSON.stringify({ runId: 'mine', ...message }));
  collector.read('info: startup');
  assert.throws(() => send({ type: 'clock', slot: 1, runId: 'other' }), /Mismatched/);
  assert.throws(() => send({ type: 'clock', slot: 101 }), /profile/);
  send({ type: 'cell', profile: original.profile });
  send({ type: 'clock', slot: 101 });
  trace.firstSlot = 4000;
  send({ type: 'armed', firstSlot: 4000 });
  assert.equal(collector.slot, 101);
  assert.throws(() => send({ type: 'clock', slot: 100 }), /backwards/);
  send({ type: 'grant', value: original.grants[0] });
  assert.throws(() => send({ type: 'end', rows: 2 }), /Incomplete/);
  send({ type: 'end', rows: 1 });
  assert.ok(trace.end);
});
test('local topology must be digest-pinned, private and RFsimulator-only', () => {
  const names = [
    'mysql',
    'oai-amf',
    'oai-smf',
    'oai-upf',
    'oai-ext-dn',
    'fluxbench-observer',
    'oai-gnb',
    'oai-nr-ue',
    'oai-nr-ue2',
    'oai-nr-ue3',
  ];
  const services = Object.fromEntries(
    names.map((name) => [
      name,
      {
        image: 'test@sha256:' + '1'.repeat(64),
        networks: ['local'],
        environment: { USE_ADDITIONAL_OPTIONS: '--rfsim' },
      },
    ]),
  );
  const spec = { services, networks: { local: { internal: true } } };
  assert.equal(validateTopology(spec), spec);
  for (const modification of [
    { image: 'test:latest' },
    { privileged: true },
    { ports: [80] },
    { devices: ['/dev/bus/usb'] },
    { environment: {} },
  ]) {
    const copy = structuredClone(spec);
    Object.assign(copy.services['oai-gnb'], modification);
    assert.throws(() => validateTopology(copy));
  }
  spec.networks.local.internal = false;
  assert.throws(() => validateTopology(spec), /internal/);
});
test('the mandatory 5G release gate writes an unavailable report instead of a synthetic pass', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fluxbench-sa-'));
  try {
    const path = join(dir, 'report.json');
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../../scripts/sa-session.mjs', import.meta.url)), '--out', path],
      { env: { ...process.env, FLUXBENCH_OAI_CONFIG: '' } },
    );
    assert.equal(result.status, 2);
    const report = JSON.parse(await readFile(path));
    assert.equal(report.status, 'unavailable');
    assert.match(report.error, /FLUXBENCH_OAI_CONFIG/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('controller checks a Python-generated 128-datagram SHAKE-256 reference independently', () => {
  assert.equal(
    expectedDigest('test', 'A', 0),
    '568b2e686ac6635f38e8951eae3ff6b9b1ce7394c22358f43d8c7d5557147f7e',
  );
  assert.notEqual(expectedDigest('test', 'A', 0), expectedDigest('test', 'B', 0));
});
