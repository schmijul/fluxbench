import { simulate, defaults as ofdm } from './ofdm.mjs';
import { fftRadix2 } from '../fpga/iq.js';

export const defaults = Object.freeze({
  mode: 'mimo',
  snr: 24,
  noiseSeed: 1,
  equalizer: 'mmse',
  aRe: 1,
  aIm: 0,
  bRe: 0.45,
  bIm: 0.15,
  cRe: 0.3,
  cIm: -0.2,
  dRe: 1,
  dIm: 0,
  delay: 0,
  elements: 8,
  spacing: 0.5,
  steer: 15,
  arrival: 15,
  interference: false,
  jammerAngle: -25,
  jammerDb: 0,
});
const tau = 2 * Math.PI;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const waveKeys = [
  'fft',
  'cp',
  'symbols',
  'sampleRate',
  'guard',
  'code',
  'decoding',
  'modulation',
  'seed',
  'pilotSpacing',
];
const check = (x, min, max, name, integer = false) => {
  if (!Number.isFinite(x) || (integer && !Number.isInteger(x)) || x < min || x > max)
    throw Error(name + ' must be ' + (integer ? 'an integer ' : '') + 'between ' + min + ' and ' + max + '.');
  return x;
};
export function waveform(signal = {}) {
  const c = Object.fromEntries(waveKeys.map((key) => [key, signal[key] ?? ofdm[key]]));
  if ((c.fft + c.cp) * (c.symbols + 2) > 524288)
    throw Error('Reduce the current OFDM frame to at most 524,288 samples per transmitter.');
  return { ...c, channel: 'ideal', estimator: 'none', equalizer: 'none', correctCfo: false };
}
const mul = ([a, b], [x, y]) => [a * x - b * y, a * y + b * x];
const conj = ([x, y]) => [x, -y];
const add = ([a, b], [x, y]) => [a + x, b + y];
const scale = ([x, y], v) => [x * v, y * v];
const norm = ([x, y]) => x * x + y * y;

// Closed form of (HᴴH+λI)⁻¹ Hᴴ. This expression remains stable for nearly
// parallel columns without subtracting large terms in a Gram determinant.
export function weights([a, b, c, d], lambda) {
  check(lambda, 0, 1000, 'Regularization');
  const det = add(mul(a, d), scale(mul(b, c), -1)),
    p = norm(det);
  const total = norm(a) + norm(b) + norm(c) + norm(d);
  const maxPower = (total + Math.sqrt(Math.max(0, total ** 2 - 4 * p))) / 2;
  const condition = p > 0 ? maxPower / Math.sqrt(p) : Infinity;
  if (!lambda && condition >= 1e12)
    throw Error('Singular or ill-conditioned carrier. Use MMSE or change the paths.');
  const div = p + lambda * total + lambda ** 2;
  const adj = [d, scale(b, -1), scale(c, -1), a],
    ht = [a, c, b, d].map(conj);
  const w = adj.map((z, i) => scale(add(mul(conj(det), z), scale(ht[i], lambda)), 1 / div));
  return { w, condition };
}
function noisy(count, std, seed) {
  const y = new Float64Array(count);
  const uniform = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  for (let i = 0; i < count; i += 2) {
    const r = std * Math.sqrt(-2 * Math.log(uniform())),
      t = tau * uniform();
    y[i] = r * Math.cos(t);
    y[i + 1] = r * Math.sin(t);
  }
  return y;
}
function mix(y, tx, [a, b], delay = 0) {
  for (let j = 2 * delay, i = 0; j < y.length; j += 2, i += 2) {
    y[j] += tx[i] * a - tx[i + 1] * b;
    y[j + 1] += tx[i + 1] * a + tx[i] * b;
  }
}
function recover(config, input) {
  const { metrics, constellation } = simulate(config, input);
  return {
    seed: config.seed,
    ber: metrics.ber,
    evm: metrics.evm,
    bits: metrics.bits,
    errors: metrics.errors,
    points: constellation.slice(0, 2500),
  };
}
function mimo(c, configs, first, std, variance) {
  if (!['zf', 'mmse'].includes(c.equalizer)) throw Error('Choose ZF or MMSE.');
  const { fft: n, cp } = configs[0];
  check(c.delay, 0, cp, 'Cross-path delay in samples', true);
  const h = ['a', 'b', 'c', 'd'].map((name) =>
    ['Re', 'Im'].map((k) => check(c[name + k], -10, 10, 'Path amplitude')),
  );
  const [a, b, x, d] = h;
  const active = new Set([...first.carriers, ...first.pilots].map((i) => (i + n) % n));
  // Delaying both off-diagonal paths creates a different 2x2 inverse per
  // occupied tone. The prefix protects the useful samples within each block.
  const lambda = c.equalizer === 'zf' ? 0 : variance;
  let condition = 1;
  const filters = range(n).map((k) => {
    if (!active.has(k)) return null;
    const t = (-tau * k * c.delay) / n,
      z = [Math.cos(t), Math.sin(t)];
    const result = weights([a, mul(b, z), mul(x, z), d], lambda);
    condition = Math.max(condition, result.condition);
    return result.w;
  });
  const tx = [first.tx, simulate(configs[1]).tx],
    size = first.tx.length;
  const noise = noisy(2 * size, std, c.noiseSeed);
  const y = [noise.subarray(0, size), noise.subarray(size)];
  for (let i = 0; i < 2; i++)
    for (let j = 0; j < 2; j++) mix(y[i], tx[j], h[2 * i + j], i === j ? 0 : c.delay);
  const recovered = range(2).map(() => new Float32Array(size));
  const [re, im] = range(2).map(() => range(2).map(() => new Float64Array(n)));
  for (let start = 0; start < size / 2; start += n + cp) {
    for (let i = 0; i < 2; i++) {
      for (let k = 0; k < n; k++) {
        re[i][k] = y[i][2 * (start + cp + k)];
        im[i][k] = y[i][2 * (start + cp + k) + 1];
      }
      fftRadix2(re[i], im[i]);
    }
    for (let k = 0; k < n; k++) {
      const w = filters[k];
      const u = [re[0][k], im[0][k]],
        v = [re[1][k], im[1][k]];
      for (let i = 0; i < 2; i++) {
        const z = w ? add(mul(w[2 * i], u), mul(w[2 * i + 1], v)) : [0, 0];
        re[i][k] = z[0];
        im[i][k] = z[1];
      }
    }
    for (let i = 0; i < 2; i++) {
      fftRadix2(re[i], im[i], true);
      for (let k = 0; k < n + cp; k++) {
        const bin = (k + n - cp) % n;
        recovered[i][2 * (start + k)] = re[i][bin];
        recovered[i][2 * (start + k) + 1] = im[i][bin];
      }
    }
  }
  const streams = configs.map((cfg, i) => recover(cfg, recovered[i]));
  const bits = streams[0].bits + streams[1].bits,
    errors = streams[0].errors + streams[1].errors;
  return {
    streams,
    bits,
    errors,
    ber: errors / bits,
    condition: Number.isFinite(condition) ? condition : null,
  };
}

export function steeringVector(elements, spacing, angle) {
  check(elements, 1, 128, 'Elements', true);
  check(spacing, 0.01, 4, 'Spacing in wavelengths');
  check(angle, -90, 90, 'Angle from broadside');
  const step = tau * spacing * Math.sin((angle * Math.PI) / 180);
  return range(elements).map((i) => scale([Math.cos(i * step), Math.sin(i * step)], 1 / Math.sqrt(elements)));
}
// The incoming wave has unit amplitude at each sensor. Unit-norm weights
// preserve the variance of spatially white noise.
export function arrayResponse(w, spacing, angle) {
  const v = steeringVector(w.length, spacing, angle);
  let sum = [0, 0];
  for (let i = 0; i < w.length; i++) sum = add(sum, mul(conj(w[i]), v[i]));
  return scale(sum, Math.sqrt(w.length));
}
const db = (x) => 10 * Math.log10(Math.max(1e-14, x));
function beam(c, configs, first, std, variance) {
  const w = steeringVector(c.elements, c.spacing, c.steer);
  const response = (angle) => arrayResponse(w, c.spacing, angle);
  const pattern = range(721).map((i) => {
    const angle = i / 4 - 90;
    return [angle, db(norm(response(angle)))];
  });
  const gain = response(c.arrival),
    power = norm(gain);
  const y = noisy(first.tx.length, std, c.noiseSeed);
  mix(y, first.tx, gain);
  let interference = 0;
  if (c.interference) {
    check(c.jammerDb, -60, 60, 'Interferer level');
    const h = scale(response(c.jammerAngle), 10 ** (c.jammerDb / 20));
    interference = norm(h);
    mix(y, simulate(configs[1]).tx, h);
  }
  const result = {
    pattern,
    gainDb: db(power),
    sinrDb: db(power / (variance + interference)),
    interference,
    streams: [],
  };
  if (power < 1e-12) return result;
  const estimated = new Float32Array(y.length);
  mix(estimated, y, scale(conj(gain), 1 / power));
  const stream = recover(configs[0], estimated);
  return { ...result, streams: [stream], ber: stream.ber, bits: stream.bits, errors: stream.errors };
}

export function runArrays(settings = {}, signal = {}) {
  const cfg = waveform(signal),
    c = { ...defaults, ...settings };
  if (!['mimo', 'beam'].includes(c.mode)) throw Error('Choose spatial multiplexing or beamforming.');
  check(c.noiseSeed, 1, 4294967295, 'Noise seed', true);
  check(c.snr, -30, 120, 'SNR in dB');
  if (c.mode === 'beam' && typeof c.interference !== 'boolean')
    throw Error('Choose whether to add an interferer.');
  const first = simulate(cfg);
  const configs = [cfg, { ...cfg, seed: 1 + ((cfg.seed - 1 + 104729) % 4294967295) }];
  const variance = 10 ** (-c.snr / 10),
    active = first.carriers.length + first.pilots.length;
  // The OFDM modulator targets 0.25 RMS. Accounting for unoccupied
  // bins makes the SNR refer to Es/N0 on an active unit-gain carrier.
  const std = 0.25 * Math.sqrt(((cfg.fft / active) * variance) / 2);
  return (c.mode === 'mimo' ? mimo : beam)(c, configs, first, std, variance);
}
