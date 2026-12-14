import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, profiles } from '../../dist/studio/hardware-model.mjs';
import {
  billOfMaterials,
  lowestCost,
  bomCSV,
  berUpper95,
  summarizeEvidence,
  hostPayload,
} from '../../dist/studio/hardware-planning.mjs';

const kit = {
  name: 'Radio 1',
  priceEUR: 149.99,
  bandwidthMHz: 20,
  parts: [
    { name: 'Cable', quantity: 2, unitEUR: 2.45 },
    { name: 'Adapter B', group: 'USB', quantity: 1, unitEUR: 7.02 },
    { name: 'Adapter A', group: 'USB', quantity: 2, unitEUR: 3.52 },
    { name: 'No quote', group: 'USB', quantity: 1, unitEUR: null },
  ],
};

test('LibreSDR profiles preserve variant identity and flag unknown dual-channel rates', () => {
  const radios = profiles.filter(({ id }) => id.startsWith('libresdr-'));
  const [b210, b220] = compare({ frequencyMHz: 915, rx: 2, sampleRateMSps: 20 }, radios);
  assert.match(b210.name, /AD9363/);
  assert.equal(b210.checks.find(({ key }) => key === 'frequencyMHz').status, 'unknown');
  assert.match(b220.name, /AD9361/);
  assert.equal(b220.checks.find(({ key }) => key === 'frequencyMHz').source, 'Vendor listing');
  assert.equal(b220.checks.find(({ key }) => key === 'sampleRateMSps').status, 'unknown');
  assert.equal(compare({ rx: 1, sampleRateMSps: 20 }, [radios[1]])[0].status, 'pass');
  assert.equal(compare({ rx: 2, sampleRateMSps: 80 }, [radios[1]])[0].status, 'fail');
});
test('bill of materials compares whole line costs and keeps mandatory quantities', () => {
  const b = billOfMaterials(kit);
  assert.equal(b.totalEUR, 161.91);
  assert.deepEqual(
    b.lines.map((p) => p.name),
    ['Radio 1', 'Cable', 'Adapter B'],
  );
  const devices = [
    kit,
    { ...kit, name: 'Unknown', priceEUR: null },
    { name: 'Outside limits', priceEUR: 10, bandwidthMHz: 1 },
  ];
  const results = compare({ budgetEUR: 161.91, bandwidthMHz: 10 }, devices);
  assert.deepEqual(
    results.map((r) => r.status),
    ['pass', 'unknown', 'fail'],
  );
  assert.equal(lowestCost(results).name, 'Radio 1');
  assert.equal(lowestCost(results.slice(1)), null);
  assert.equal(compare({ budgetEUR: 161.9 }, [kit])[0].status, 'fail');
  assert.equal(billOfMaterials({ ...kit, parts: [kit.parts[3]] }).totalEUR, null);
  for (const p of [
    { quantity: 0 },
    { quantity: 1.5 },
    { name: '' },
    { unitEUR: 1.234 },
    { unitEUR: -1 },
    { quantity: Number.MAX_SAFE_INTEGER },
  ]) {
    assert.throws(() => billOfMaterials({ ...kit, parts: [{ ...kit.parts[0], ...p }] }));
  }
});
test('bill of materials CSV quotes text, neutralizes formulas and excludes alternatives', () => {
  const text = bomCSV(compare({ bandwidthMHz: 10 }, [{ ...kit, name: '=quoted, "radio"' }]));
  assert.match(text, /"'=quoted, ""radio"""/);
  assert.match(text, /Adapter B/);
  assert.doesNotMatch(text, /Adapter A/);
  assert.equal(text.trim().split('\r\n').length, 4);
});
test('shared transport accounts for all simultaneous streams and explicit clock constraints', () => {
  const req = { sampleRateMSps: 10, sampleBytes: 4, tx: 1, rx: 2 };
  assert.equal(hostPayload(req), 120);
  const radio = { tx: 1, rx: 2, sampleRateMSps: 20, hostMBps: 120, clockMHz: 30 };
  assert.deepEqual(
    compare(req, [
      radio,
      { ...radio, hostMBps: 119.9 },
      { ...radio, clockMHz: 31 },
      { ...radio, hostMBps: null },
    ]).map((r) => r.status),
    ['pass', 'fail', 'fail', 'unknown'],
  );
  assert.throws(() => hostPayload({ ...req, rx: null }));
  assert.throws(() => hostPayload({ ...req, sampleBytes: 3 }));
  assert.throws(() => compare({ tx: 0, rx: 0 }));
});
function evidence() {
  return {
    kind: 'fluxbench.rx.v1',
    radioId: 'demo',
    serial: 'R1',
    setup: 'known frame',
    recordedAt: '2026-02-01T10:00:00Z',
    evmStandardPct: 0.3,
    receiver: { backend: 'synthetic', frequencyHz: 915e6, sampleRate: 20e6, gainDb: 7 },
    waveform: { fft: 256, modulation: 64, sampleRate: 20e6, symbols: 24, guard: 0.1 },
    frames: [1, 2].map((x) => ({
      sha256: String(x).repeat(64),
      evmPct: x,
      referenceEvmPct: 1,
      bits: 20000,
      errors: 0,
    })),
  };
}
test('RX profiles use expanded EVM and a conservative BER bound', () => {
  const e = evidence();
  const values = summarizeEvidence(e, 'demo');
  assert.equal(values.mean, 1.5);
  assert.ok(Math.abs(values.evmPct - (1.5 + 2 * Math.hypot(0.3, 0.5))) < 1e-12);
  assert.equal(values.bits, 40000);
  assert.ok(Math.abs(values.ber - (1 - 0.05 ** (1 / 40000))) < 1e-14);
  assert.equal(berUpper95(100, 100), 1);
  assert.ok(berUpper95(1, 100) > berUpper95(0, 100));
  assert.ok(berUpper95(2, 100) > berUpper95(1, 100));
  assert.throws(() => berUpper95(2, 1));
  const radio = {
    id: 'demo',
    evidence: e,
    evmPct: 0,
    ber: 0,
    minMHz: 70,
    maxMHz: 6000,
    sampleRateMSps: 30,
    bandwidthMHz: 25,
    rx: 2,
  };
  const status = (r) =>
    compare({ evmPct: 3, ber: 1e-4, frequencyMHz: 915, bandwidthMHz: 16.015625, sampleRateMSps: 20, ...r }, [
      radio,
    ])[0].status;
  assert.equal(status({}), 'pass');
  assert.equal(status({ evmPct: 2 }), 'fail');
  assert.equal(status({ ber: 0 }), 'fail');
  for (const changed of [{ sampleRateMSps: 21 }, { frequencyMHz: 916 }, { rx: 2 }, { bandwidthMHz: 20 }])
    assert.equal(status(changed), 'unknown');
});
test('do not qualify malformed profiles, mismatched identities or duplicate captures', () => {
  const e = evidence();
  assert.throws(() => summarizeEvidence(e, 'other'));
  for (const damaged of [
    { waveform: null },
    { recordedAt: 'bad' },
    { evmStandardPct: -1 },
    { frames: [] },
    { frames: [e.frames[0], e.frames[0]] },
  ])
    assert.throws(() => summarizeEvidence({ ...e, ...damaged }, 'demo'));
  for (const invalid of [{ errors: 20001 }, { bits: 0 }, { sha256: 'bad' }, { evmPct: Infinity }]) {
    const sample = evidence();
    Object.assign(sample.frames[0], invalid);
    assert.throws(() => summarizeEvidence(sample, 'demo'));
  }
});

test('RF receiver targets have opposite bounds and do not invent hardware evidence', () => {
  const target = { noiseFigureDb: 5, dynamicRangeDb: 70 };
  const good = { noiseFigureDb: 4, dynamicRangeDb: 72 };
  const results = compare(target, [good, { ...good, noiseFigureDb: 6 }, { ...good, dynamicRangeDb: 69 }, {}]);
  assert.deepEqual(
    results.map((r) => r.status),
    ['pass', 'fail', 'fail', 'unknown'],
  );
  assert.ok(results.every((r) => r.origin === 'Missing evidence'));
  assert.equal(results[0].checks[0].source, 'User input');
  assert.equal(results[3].checks[0].source, 'Missing evidence');
});

test('operator origin and level calibration never turn simulated BER into a measured value', () => {
  const e = evidence();
  e.origin = 'measured';
  assert.equal(summarizeEvidence(e, 'demo').origin, 'Simulated');
  e.receiver.backend = 'UHD';
  assert.equal(summarizeEvidence(e, 'demo').origin, 'Measured');
  e.calibration = {
    serial: e.serial,
    reference: 'Meter A',
    receiver: { ...e.receiver },
    min_dbfs: -20,
    max_dbfs: -10,
    offset_db: -15,
    reference_standard_db: 0.1,
    scatter_db: 0,
    count: 3,
    worst_residual_db: 0,
  };
  for (const f of e.frames)
    f.power = { reference: 'Meter A', coverageFactor: 2, levelDbfs: -16, inputDbm: -31, expandedDb: 0.2 };
  const r = compare({ evmPct: 5 }, [{ id: 'demo', evidence: e }])[0];
  assert.equal(r.evidence.powerSource, 'Calibrated');
  assert.equal(r.checks[0].source, 'Measured');
  assert.equal(compare({ frequencyMHz: 300 }, [{ id: 'demo', evidence: e }])[0].origin, 'Missing evidence');
  e.frames[0].power.inputDbm += 2;
  assert.throws(() => summarizeEvidence(e, 'demo'), /inconsistent/);
});
