import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, constellationTable, softDemapper } from '../../dist/studio/ofdm.mjs';

test('Gray axis max-log metrics match exhaustive distances, including MMSE shrinkage', () => {
  for (const m of [2, 4, 16, 64, 256, 1024]) {
    const { points } = constellationTable(m);
    const demap = softDemapper(m);
    for (const power of [0.02, 1, 1.8]) {
      const reg = 0.1,
        gain = power / (power + reg);
      const x = 0.51,
        y = -0.42;
      const out = new Float64Array(Math.log2(m));
      demap(x, y, out, 0, power, reg);
      for (let j = 0; j < out.length; j++) {
        const d = [Infinity, Infinity];
        points.forEach(([a, b], k) => {
          const bit = (k >> (out.length - j - 1)) & 1;
          d[bit] = Math.min(d[bit], (x - gain * a) ** 2 + (y - gain * b) ** 2);
        });
        assert.ok(Math.abs(((d[1] - d[0]) * power) / (gain * gain) - out[j]) < 1e-10);
      }
    }
  }
});

test('Soft FEC round trips ideal packets and uses reliability on the same noisy payload', () => {
  for (const code of ['conv', 'ldpc', 'polar']) {
    const settings = { code, snr: 18, modulation: 64, seed: 42 };
    const hard = simulate(settings),
      soft = simulate({ ...settings, decoding: 'soft' });
    assert.deepEqual(hard.txBits, soft.txBits);
    assert.deepEqual(hard.rx, soft.rx);
    assert.ok(soft.metrics.ber < hard.metrics.ber, code);
    for (const modulation of [2, 4, 1024]) {
      const ideal = simulate({ channel: 'ideal', symbols: 2, modulation, code, decoding: 'soft' });
      assert.deepEqual(ideal.txBits, ideal.rxBits);
    }
  }
  assert.throws(() => simulate({ decoding: 'bogus' }), /decoding/);
});
