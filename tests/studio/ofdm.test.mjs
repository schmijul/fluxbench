import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, sweep, choices } from '../../dist/studio/ofdm.mjs';

function near(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' ≠ ' + expected + ' within ' + tolerance);
}

test('Ideal round trip, all constellations, prefix and window', () => {
  for (const modulation of choices.modulation) {
    const r = simulate({ channel: 'ideal', modulation, window: 12 });
    assert.equal(r.reference.length, modulation);
    assert.deepEqual(r.rxBits, r.txBits);
    assert.equal(r.metrics.ber, 0);
    assert.equal(r.metrics.per, 0);
    assert.equal(r.metrics.ser, 0);
    assert.equal(r.metrics.snr, null);
    near(r.metrics.evm, 0, 1e-4);
    assert.equal(r.evmSymbol.length, r.config.symbols);
    assert.equal(r.evmCarrier.length, r.carriers.length);
    assert.equal(r.txBits.length, r.carriers.length * r.config.symbols * Math.log2(modulation));
    assert.equal(r.carriers.includes(0), false);
    assert.ok(r.pilots.every((p) => !r.carriers.includes(p)));
    const n = r.config.fft;
    for (let i = 12; i < r.config.cp; i++) {
      assert.equal(r.tx[2 * i], r.tx[2 * (i + n)]);
      assert.equal(r.tx[2 * i + 1], r.tx[2 * (i + n) + 1]);
    }
  }
});

test('Gray mapping and bin assignment against independent DFT of first payload symbol', () => {
  const r = simulate({ fft: 64, cp: 0, modulation: 16, channel: 'ideal', symbols: 1 });
  const norm = (0.25 * 64) / Math.sqrt(r.carriers.length + r.pilots.length);
  for (let bin = -32; bin < 32; bin++) {
    let a = 0,
      b = 0;
    for (let i = 0; i < 64; i++) {
      const t = (2 * Math.PI * bin * i) / 64,
        k = 2 * (128 + i);
      a += r.tx[k] * Math.cos(t) + r.tx[k + 1] * Math.sin(t);
      b += r.tx[k + 1] * Math.cos(t) - r.tx[k] * Math.sin(t);
    }
    const p = r.carriers.indexOf(bin);
    if (p >= 0) {
      const label = r.txBits.slice(4 * p, 4 * p + 4);
      const axis = [-3, -1, 3, 1];
      near(a / norm, axis[2 * label[0] + label[1]] / Math.sqrt(10), 1e-6);
      near(b / norm, axis[2 * label[2] + label[3]] / Math.sqrt(10), 1e-6);
    } else near(Math.hypot(a, b) / norm, r.pilots.includes(bin) ? 1 : 0, 1e-6);
  }
});

test('Uncoded coherent AWGN BER and EVM match theory with known timing and unity response', () => {
  // Q(sqrt(Es/N0)) for rectangular Gray QPSK. BPSK at 3.0103 dB lower
  // Es/N0 has identical Eb/N0. Five standard deviations at fixed trial count.
  for (const modulation of [2, 4]) {
    const snrs = [0, 3, 6, 9].map((v) => v - (modulation === 2 ? 10 * Math.log10(2) : 0));
    const reference = [0.15865525, 0.07889587, 0.02300714, 0.00241331];
    const results = sweep({ modulation, symbols: 700, correctCfo: false, estimator: 'none' }, snrs);
    results.forEach(({ snr, ber, bits, evm }, i) => {
      const p = reference[i],
        rms = 100 * 10 ** (-snr / 20);
      near(ber, p, 5 * Math.sqrt((p * (1 - p)) / bits));
      near(evm, rms, 0.01 * rms);
    });
  }
});

test('Deterministic fades, independent settings and repeatable SNR sweeps', () => {
  for (const channel of ['rician', 'rayleigh']) {
    const c = { channel, doppler: 130, seed: 10402, fft: 128 };
    assert.deepEqual(simulate(c).rx, simulate(c).rx);
    assert.notDeepEqual(simulate(c).rx, simulate({ ...c, doppler: 0 }).rx);
    assert.notDeepEqual(simulate(c).tx, simulate({ ...c, seed: 2 }).tx);
    assert.deepEqual(sweep(c, [0, 20]), sweep(c, [0, 20]));
  }
});

test('Synchronizer uses samples rather than requested delay/CFO, even with extra tail', () => {
  const c = { channel: 'ideal', fft: 128, cp: 8 };
  const frame = simulate({ ...c, cfo: -112000, timing: 83 });
  const capture = new Float32Array(frame.rx.length + 92);
  capture.set(frame.rx);
  const a = simulate(c, capture),
    b = simulate({ ...c, correctCfo: false }, capture);
  assert.equal(a.metrics.timing, 83);
  near(a.metrics.cfo, -112000, 0.02);
  assert.equal(a.metrics.errors, 0);
  assert.ok(b.metrics.ber > 0.1);
  assert.equal(a.metrics.snr, null);
});

test('Complex per-bin S21 is estimated on training and equalized, including pilots', () => {
  const c = { fft: 128, channel: 'ideal' };
  const transfer = Array.from({ length: 128 }, () => [0, -0.5]);
  for (const estimator of ['pilots', 'preamble']) {
    const r = simulate({ ...c, estimator }, null, transfer);
    near(r.metrics.rxDbfs - r.metrics.txDbfs, -6.0205999, 1e-5);
    assert.equal(r.metrics.errors, 0);
    for (const k of r.carriers) near(r.response[k + 64], -6.0205999, 1e-4);
  }
  assert.ok(simulate({ ...c, equalizer: 'none' }, null, transfer).metrics.ber > 0.1);
});

test('Two-tap echoes within prefix equalize, and a short prefix causes ISI', () => {
  const c = { fft: 256, snr: 150, channel: 'multipath', delay: 12, echo: -3, correctCfo: false };
  const r = simulate(c);
  assert.equal(r.metrics.errors, 0);
  for (const k of r.carriers) {
    const theta = (2 * Math.PI * k * c.delay) / c.fft;
    const gain = 10 ** (c.echo / 20);
    const db = 10 * Math.log10(1 + gain * gain + 2 * gain * Math.cos(theta));
    near(r.response[k + 128], db, 1e-4);
  }
  assert.ok(simulate({ ...c, cp: 2 }).metrics.evm > 1);
});

test('Individual analog impairments affect actual receiver samples', () => {
  const config = { channel: 'ideal', symbols: 12 };
  const base = simulate(config);
  for (const impairment of [
    { adcBits: 5 },
    { dacBits: 4 },
    { clip: 0.25 },
    { phaseNoise: 1 },
    { iqGain: 2 },
    { iqPhase: 12 },
    { sfo: 350 },
    { backoff: 3 },
  ]) {
    const r = simulate({ ...config, ...impairment });
    assert.ok(r.metrics.evm > 1, JSON.stringify(impairment));
    assert.deepEqual(base.tx, r.tx);
  }
  const dc = simulate({ ...config, dc: 0.1 });
  near(dc.rx[0] - base.rx[0], 0.1, 1e-6);
  assert.equal(dc.metrics.errors, 0); // DC bin reserved.
});

test('Data sizes beyond the legacy capture limit, finite plots and exportable bits', () => {
  const c = { fft: 4096, cp: 512, symbols: 230 };
  const r = simulate(c);
  assert.ok(r.tx.length > 2e6);
  assert.ok(r.constellation.length <= 8192);
  assert.ok(r.spectrumTx.every(Number.isFinite));
  assert.equal(r.spectrumTx.length, 4096);
  const power = r.spectrumTx.reduce((sum, v) => sum + 10 ** (v / 10), 0);
  near(10 * Math.log10(power), r.metrics.txDbfs, 0.15);
  assert.equal(r.rxBits.length, r.metrics.bits);
});

test('Reject incompatible parameters, transfer and incomplete captures', () => {
  for (const c of [
    { cfoo: 20 },
    { fft: 16 },
    { modulation: 8 },
    { cp: 129 },
    { window: 33 },
    { snr: Infinity },
    { timing: 258 },
    { symbols: 100000 },
    { fft: 4096, symbols: 1024 },
    { adcBits: 1 },
    { seed: 0 },
    { channel: 'bad' },
    { estimator: 'bad' },
    { pilotSpacing: 1 },
  ]) {
    assert.throws(() => simulate(c), RangeError);
  }
  assert.throws(() => simulate({}, new Float32Array(20)), /complete/);
  assert.throws(() => simulate({}, new Float32Array(50000).fill(NaN)), /amplitude/);
  assert.throws(() => simulate({}, null, []), /FFT/);
  assert.throws(() => simulate({}, null, Array(256).fill([Infinity, 0])), /network/);
  assert.throws(() => sweep({}, []), /SNR/);
});

test('PA memory and AM/PM require compression and alter phase and amplitude', () => {
  const base = { backoff: 3, channel: 'ideal' };
  assert.throws(() => simulate({ amPm: 30 }), /back-off/);
  const a = simulate(base),
    b = simulate({ ...base, memory: 0.8 }),
    c = simulate({ ...base, amPm: 50 });
  assert.notDeepEqual(a.rx, b.rx);
  assert.notDeepEqual(a.rx, c.rx);
  near(a.metrics.rxDbfs, c.metrics.rxDbfs, 1e-5);
  assert.ok(simulate({ channel: 'ideal', jitter: 5000 }).metrics.evm > 1);
});

test('All code options preserve seeded data, including padding and multiple packets', () => {
  for (const code of choices.code) {
    for (const modulation of [2, 16, 1024]) {
      const r = simulate({ channel: 'ideal', code, fft: 128, cp: 12, modulation });
      assert.ok(r.metrics.bits > 0);
      assert.equal(r.metrics.errors, 0);
      assert.deepEqual(r.rxBits, r.txBits);
      if (code !== 'none')
        assert.ok(r.metrics.bits * 2 <= r.config.symbols * r.carriers.length * Math.log2(modulation));
    }
  }
  for (const code of ['conv', 'ldpc', 'polar']) {
    const { metrics } = simulate({ code, modulation: 4, snr: 10 });
    assert.ok(metrics.ser > 0);
    assert.ok(metrics.ber < metrics.ser / 2);
    assert.throws(
      () => simulate({ code, modulation: 2, fft: 64, guard: 0.4, pilotSpacing: 2 }),
      /mapped bits/,
    );
  }
});

test('Codeword vectors and single-bit correction', async () => {
  const conv = await import('../../dist/studio/ofdm-convolution.mjs');
  const { codeFor } = await import('../../dist/studio/ofdm-block.mjs');
  const data = Uint8Array.from([1, 0, 1, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1]);
  // g=(7,5) impulse at t=0 followed by two zero-tail bits.
  assert.equal(conv.encode(Uint8Array.of(1)).join(''), '111011');
  for (const codec of [conv, codeFor('ldpc'), codeFor('polar')]) {
    const word = codec.encode(data);
    for (let i = 0; i < word.length; i++) {
      const damaged = word.slice();
      damaged[i] ^= 1;
      assert.deepEqual(codec.decode(damaged), data);
    }
  }
  const ldpc = codeFor('ldpc').encode(data);
  for (let i = 0; i < 16; i++) {
    const a = ldpc[i] ^ ldpc[(i + 1) % 16] ^ ldpc[(i + 4) % 16];
    const b = ldpc[16 + i] ^ ldpc[16 + ((i + 2) % 16)] ^ ldpc[16 + ((i + 7) % 16)];
    assert.equal(a ^ b, 0);
  }
});

test('Delay-domain LMMSE recovers in-prior channels and reduces training noise', () => {
  const config = { estimator: 'lmmse', channel: 'multipath', delay: 3, snr: 120 };
  const clean = simulate(config);
  near(clean.metrics.evm, 0, 0.001);
  const noisy = { ...config, snr: 20 };
  assert.ok(simulate(noisy).metrics.evm < simulate({ ...noisy, estimator: 'preamble' }).metrics.evm);
  const mmse = simulate({ ...noisy, equalizer: 'mmse' });
  assert.ok(mmse.metrics.evm > 0 && Number.isFinite(mmse.metrics.evm));
  assert.notDeepEqual(mmse.constellation, simulate(noisy).constellation);
  const narrow = simulate({ channel: 'ideal', fft: 64, guard: 0.4, estimator: 'lmmse' });
  assert.equal(narrow.metrics.errors, 0);
});

test('Known flat channel coherent BPSK at 10 dB Es/N0 matches Rayleigh theory using independent frames', () => {
  const count = 2500;
  let mean = 0, squares = 0;
  for (let k = 1; k <= count; k++) {
    // Multiplicative permutation prevents consecutive inputs to xorshift
    // from exposing correlated first RNG outputs across frames.
    const seed = Math.imul(k, 0x9e3779b9) >>> 0;
    const { metrics } = simulate({ fft: 64, cp: 0, modulation: 2, symbols: 4, channel: 'rayleigh',
      seed, snr: 10, doppler: 0, estimator: 'coherent', correctCfo: false });
    mean += metrics.ber;
    squares += metrics.ber ** 2;
  }
  mean /= count;
  // Within a frame the fading gain is shared across bits; treat frames as
  // independent clusters, not each bit as an independent fade.
  const se = Math.sqrt((squares - count * mean ** 2) / (count * (count - 1)));
  const expected = 0.5 * (1 - Math.sqrt(10 / 11));
  console.log({ mean, expected, ci95: [mean - 1.96 * se, mean + 1.96 * se], independentFrames: count });
  assert.ok(expected >= mean - 1.96 * se && expected <= mean + 1.96 * se);
  assert.ok(.0233 >= mean - 1.96 * se && .0233 <= mean + 1.96 * se);
  assert.throws(() => simulate({ channel: 'rayleigh', estimator: 'coherent', doppler: 1 }), /static/);
});
