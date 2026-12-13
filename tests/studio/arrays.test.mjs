import test from 'node:test';
import assert from 'node:assert/strict';
import {
  weights,
  steeringVector,
  arrayResponse,
  runArrays,
  waveform,
} from '../../dist/studio/arrays-core.mjs';

const near = (x, y, tolerance = 1e-10) => assert.ok(Math.abs(x - y) < tolerance, `${x} differs from ${y}`);
const signal = { fft: 128, cp: 16, symbols: 6, modulation: 16 };
const zero = [0, 0],
  one = [1, 0];
const uncoupled = { bRe: 0, bIm: 0, cRe: 0, cIm: 0 };

test('Two-stream inverse handles rotated and swapped paths and MMSE regularization', () => {
  const { w, condition } = weights([zero, [0, 2], [-1, 0], zero], 0);
  near(condition, 2);
  const inverse = [zero, [-1, 0], [0, -0.5], zero];
  w.forEach((v, i) => {
    near(v[0], inverse[i][0]);
    near(v[1], inverse[i][1]);
  });
  const mmse = weights([one, zero, zero, [0, 2]], 0.25).w;
  near(mmse[0][0], 1 / 1.25);
  near(mmse[3][1], -2 / 4.25);
  assert.throws(() => weights([one, one, one, one], 0), /Singular/);
  const deficient = weights([one, one, one, one], 0.25);
  assert.equal(deficient.condition, Infinity);
  for (const [a, b] of deficient.w) {
    near(a, 1 / 4.25);
    near(b, 0);
  }
});
test('Delayed complex cross paths separate two distinct OFDM payloads up to the CP', () => {
  for (const delay of [0, 1, 16]) {
    const result = runArrays(
      { aRe: 0.2, dRe: 0.1, bRe: 0, bIm: 1, cRe: -0.8, cIm: 0.4, delay, snr: 110, equalizer: 'zf' },
      signal,
    );
    assert.equal(result.errors, 0);
    assert.ok(result.streams.every((s) => s.evm < 0.001));
    assert.notEqual(result.streams[0].seed, result.streams[1].seed);
    assert.equal(result.streams[0].bits * 2, result.bits);
    assert.ok(result.condition >= 1);
  }
  assert.throws(() => runArrays({ delay: 17 }, signal), /Cross-path delay/);
});
test('Fixed-seed receiver noise has the requested variance on active bins', () => {
  const settings = { ...uncoupled, snr: 20, equalizer: 'zf' };
  const a = runArrays(settings),
    b = runArrays(settings);
  assert.deepEqual(a, b);
  near(a.condition, 1);
  for (const stream of a.streams) near(stream.evm, 10, 0.5);
  const changed = runArrays({ ...settings, noiseSeed: 765 });
  assert.notDeepEqual(a.streams[0].points, changed.streams[0].points);
});
test('Rank loss is visible with MMSE and cannot silently pass zero forcing', () => {
  const same = { ...uncoupled, bRe: 1, cRe: 1, snr: 100 };
  assert.throws(() => runArrays({ ...same, equalizer: 'zf' }, signal), /Singular/);
  const result = runArrays(same, signal);
  assert.equal(result.condition, null);
  assert.ok(result.ber > 0 && Number.isFinite(result.ber));
});
test('Beamformer has unit-norm weights, coherent gain and the theoretical broadside null', () => {
  const w = steeringVector(4, 0.5, 0);
  near(
    w.reduce((s, [x, y]) => s + x * x + y * y, 0),
    1,
  );
  near(Math.hypot(...arrayResponse(w, 0.5, 30)), 0);
  const settings = { mode: 'beam', steer: 0, arrival: 0, elements: 4, snr: 20 };
  const aligned = runArrays(settings, signal);
  near(aligned.gainDb, 10 * Math.log10(4));
  near(aligned.sinrDb, 20 + aligned.gainDb);
  assert.equal(aligned.pattern.length, 721);
  near(aligned.pattern[360][1], aligned.gainDb);
  const nullResult = runArrays({ ...settings, arrival: 30 }, signal);
  assert.equal(nullResult.streams.length, 0);
  assert.equal(nullResult.ber, undefined);
  const rotated = runArrays({ ...settings, steer: 32, arrival: 32 }, signal);
  near(rotated.gainDb, aligned.gainDb);
});
test('A spatial null suppresses a second OFDM stream at equal input power', () => {
  const beam = { mode: 'beam', steer: 0, arrival: 0, elements: 4, interference: true, snr: 30 };
  const nuller = runArrays({ ...beam, jammerAngle: 30 }, signal);
  const collinear = runArrays({ ...beam, jammerAngle: 0 }, signal);
  near(nuller.interference, 0);
  near(collinear.interference, 4);
  near(collinear.sinrDb, 10 * Math.log10(4 / 4.001));
  assert.equal(nuller.errors, 0);
  assert.ok(collinear.ber > 0.1);
});
test('Waveform and aperture limits reject impossible inputs and preserve coding choices', () => {
  const cfg = waveform({ ...signal, code: 'conv', decoding: 'soft', channel: 'rayleigh', window: 2 });
  assert.equal(cfg.channel, 'ideal');
  assert.equal(cfg.decoding, 'soft');
  assert.equal(cfg.code, 'conv');
  assert.ok(!('window' in cfg));
  assert.throws(() => waveform({ fft: 4096, symbols: 200 }), /Reduce/);
  assert.throws(() => runArrays({ mode: 'beam', elements: 2.5 }, signal), /Elements/);
  assert.throws(() => runArrays({ snr: Infinity }), /SNR/);
  assert.throws(() => runArrays({ mode: 'beam', interference: 'false' }), /interferer/);
  assert.throws(() => steeringVector(4, 0.5, 91), /Angle/);
});
