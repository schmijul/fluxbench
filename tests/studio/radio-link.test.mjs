import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { codeword, recover, transport } from '../../dist/studio/radio-nr-ldpc.mjs';
import { runFrame } from '../../dist/studio/radio-core.mjs';

// Independent payload size and rate-matched bit digests from
// tests/studio/radio_link_reference.py. Each bit occupies one octet.
test('NR transport blocks agree with independent BG1, BG2, segmentation and RV vectors', () => {
  for (const [rb, mcs, rv, size, digest] of [
    [25, 4, 0, 269, 'c6a5fee9af259d53b13ce43f1abd7a3c8fe3ff70f1bdda1e6c4a954b4eea785d'],
    [25, 4, 3, 269, '15caee1508175773d9c5170d47f9d92e680be2545ce0bb9cf833eb6496c390fd'],
    [106, 12, 0, 3201, '94f1b777e646bee77deab50a2b2a3f22ba9d0467242cf2265fcf5cf358835172'],
    [106, 20, 0, 6273, '7db427c66e66f31da33f9eca54b304ad7f4d1e6dae4d0ebda798efc9a111c33c'],
  ]) {
    const t = transport(mcs, 144 * rb, rv);
    assert.equal(t.A, 8 * size);
    const bits = Uint8Array.from({ length: t.A }, (_, i) => ((31 * (i >> 3) + 7) >> (7 - (i % 8))) & 1);
    const coded = codeword(bits, t);
    assert.equal(createHash('sha256').update(coded).digest('hex'), digest);
    const rx = recover(
      Float32Array.from(coded, (x) => 1 - 2 * x),
      t,
    );
    assert.equal(rx.valid, true);
    assert.deepEqual(rx.bits, bits);
  }
});
test('PDSCH and PUSCH recover full slots, DM-RS and data across carriers with timing error, echo and CFO', () => {
  for (const [mode, bandwidth, mcs, pci, slot] of [
    ['nr-pdsch', 5, 4, 0, 0],
    ['nr-pusch', 5, 9, 1007, 9],
    ['nr-pdsch', 20, 12, 123, 7],
    ['nr-pusch', 20, 20, 802, 3],
  ]) {
    const settings = {
      mode,
      bandwidth,
      mcs,
      pci,
      slot,
      delay: 121,
      echo: true,
      offset: -2345,
      data: 'Fluxbench ⚡',
      blocks: 2,
    };
    const result = runFrame(settings);
    const m = result.measurement;
    assert.equal(result.sampleRate, bandwidth === 5 ? 7.68e6 : 30.72e6);
    assert.equal(result.tx.length, result.sampleRate / 500);
    assert.equal(m.start, 121);
    assert.ok(Math.abs(m.offset + 2345) < 15);
    assert.ok(m.evm < 6);
    assert.equal(m.valid, true);
    assert.equal(m.tbs, m.payload.length * 8);
    assert.equal(new TextDecoder().decode(m.payload.slice(0, 13)), settings.data);
    assert.deepEqual(result.statistics, {
      blocks: 2,
      blockErrors: 0,
      bler: 0,
      bits: 2 * m.tbs,
      bitErrors: 0,
      ber: 0,
    });
    const replay = runFrame(
      { ...settings, data: 'different' },
      { sampleRate: result.sampleRate, samples: result.rx },
    );
    assert.equal(replay.tx, null);
    assert.equal(replay.statistics.bits, 0);
    assert.equal(replay.statistics.ber, null);
    assert.equal(replay.statistics.blocks, 1);
    assert.deepEqual(replay.measurement.payload, m.payload);
  }
});
test('Corrupt shared channels, missing pilot evidence and undecodable standalone RV cannot pass', () => {
  const cfg = { mode: 'nr-pusch', snr: 50, mcs: 12 };
  const { tx } = runFrame(cfg);
  // Erase all data while leaving both reference symbols intact.
  let start = 0;
  for (let l = 0; l < 14; l++) {
    const end = start + 2 * (512 + (l % 7 === 0 ? 40 : 36));
    if (l !== 2 && l !== 11) tx.fill(0, start, end);
    start = end;
  }
  assert.equal(runFrame(cfg, { samples: tx }).statistics.bler, 1);
  const a = runFrame({ mode: 'nr-pdsch', rv: 1, mcs: 4 });
  assert.equal(a.measurement.converged, false);
  assert.equal(a.measurement.valid, false);
  assert.equal(a.measurement.payload, null);
  assert.equal(a.statistics.bler, 1);
  const damaged = runFrame({ ...cfg, blocks: 4, snr: -20 });
  assert.equal(damaged.statistics.blockErrors, 4);
  assert.equal(damaged.statistics.ber, null);
  const valid = runFrame(cfg);
  const unknown = runFrame({ ...cfg, rnti: 10 }, { samples: valid.rx });
  assert.equal(unknown.measurement.valid, false);
  assert.equal(unknown.measurement.payload, null);
  assert.equal(runFrame({ ...cfg, slot: 1 }, { samples: valid.rx }).statistics.bler, 1);
});
test('Known-grant validation rejects ambiguous input and bounds repeated experiments', () => {
  for (const extra of [
    { rnti: 0 },
    { slot: 10 },
    { mcs: 29 },
    { rv: -1 },
    { bandwidth: 10 },
    { blocks: 17 },
    { data: 'u'.repeat(270) },
  ])
    assert.throws(() => runFrame({ mode: 'nr-pdsch', ...extra }));
  const cfg = { mode: 'nr-pusch' };
  assert.throws(() => runFrame(cfg, { samples: new Float32Array(0), sampleRate: 1 }), /MS\/s/);
  assert.match(runFrame(cfg, { samples: new Float32Array(48) }).failure, /samples/);
  assert.equal(recover(new Float32Array(7200), transport(4, 3600, 0)).valid, false);
});
