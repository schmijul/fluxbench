import { simulate, defaults as ofdm } from './ofdm.mjs';
import { bins, emit, receiver, transmit } from './arrays-waveform.mjs';

export const defaults = Object.freeze({
  mode: 'mimo',
  snr: 24,
  noiseSeed: 1,
  equalizer: 'mmse',
  channelSource: 'known',
  echoDelay: 0,
  echoDb: -12,
  doppler: 0,
  phaseNoise: 0,
  iqGain: 0,
  iqPhase: 0,
  sfo: 0,
  backoff: 0,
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
    blocks: config.symbols,
    failedBlocks: Math.round(metrics.per * config.symbols),
    bler: metrics.per,
    points: constellation.slice(0, 2500),
  };
}
function mimo(c, configs, first, std, variance) {
  if (!['zf', 'mmse'].includes(c.equalizer)) throw Error('Choose ZF or MMSE.');
  if (!['known', 'estimated'].includes(c.channelSource)) throw Error('Choose known or estimated channel.');
  const { fft: n, cp, sampleRate, symbols } = configs[0];
  const stride = n + cp;
  check(c.delay, 0, cp, 'Cross-path delay in samples', true);
  check(c.echoDelay, 0, cp - c.delay, 'Extra echo delay in samples', true);
  check(c.echoDb, -80, 0, 'Echo level');
  check(c.doppler, 0, Math.min(1e6, sampleRate / 2), 'Doppler');
  check(c.phaseNoise, 0, 20, 'Phase noise');
  check(c.sfo, -1000, 1000, 'Sample-clock error');
  check(c.iqGain, -20, 20, 'Q gain');
  check(c.iqPhase, -90, 90, 'Q phase error');
  check(c.backoff, 0, 60, 'PA back-off');
  const h = ['a', 'b', 'c', 'd'].map((name) =>
    ['Re', 'Im'].map((k) => check(c[name + k], -10, 10, 'Path amplitude')),
  );
  const active = [...first.carriers, ...first.pilots];
  const widthBins = Math.max(...active) * 2 + 1;
  const lambda = c.equalizer === 'zf' ? 0 : variance;
  const size = first.tx.length;
  const tx = [first.tx, simulate(configs[1]).tx];
  // Time-orthogonal, full-band pilot symbols. The channel estimator sees
  // only the two received training slots and the clean training sequence.
  const [pilotRe, pilotIm] = bins(tx[0], stride + cp, n);
  tx[0].copyWithin(0, 2 * stride, 4 * stride);
  tx[0].fill(0, 2 * stride, 4 * stride);
  tx[1].fill(0, 0, 2 * stride);
  const echo = c.echoDelay ? 10 ** (c.echoDb / 20) : 0;
  const inputs = range(2).map(() => new Float64Array(size));
  const spectra = tx.map((samples, col) => {
    const { out, spectrum } = transmit(samples, configs[col], widthBins, c.backoff);
    for (let row = 0; row < 2; row++) {
      const path = h[2 * row + col],
        lag = row === col ? 0 : c.delay;
      for (let t = lag; t < size / 2; t++) {
        const s = 2 * (t - lag),
          p = s - 2 * c.echoDelay;
        const x = out[s] + echo * (out[p] ?? 0),
          y = out[s + 1] + echo * (out[p + 1] ?? 0);
        const angle = ((col ? -1 : 1) * tau * c.doppler * t) / sampleRate;
        const a = path[0] * Math.cos(angle) - path[1] * Math.sin(angle);
        const b = path[0] * Math.sin(angle) + path[1] * Math.cos(angle);
        inputs[row][2 * t] += a * x - b * y;
        inputs[row][2 * t + 1] += a * y + b * x;
      }
    }
    return spectrum;
  });
  const noise = noisy(2 * size, std, c.noiseSeed);
  const phaseSteps = noisy(size / 2, (tau * c.phaseNoise) / 360, c.noiseSeed ^ 0x7d0249ab);
  const { output, phase, analytic } = receiver(inputs, c, phaseSteps, [
    noise.subarray(0, size),
    noise.subarray(size),
  ]);
  const pilots = output.map((rx) => [bins(rx, cp, n), bins(rx, stride + cp, n)]);
  const rotation = (angle) => [Math.cos(angle), Math.sin(angle)];
  const index = (k) => (k + n) % n;
  const training = active.map((k) => {
    const f = index(k);
    const p = [pilotRe[f], pilotIm[f]];
    const inv = scale(conj(p), 1 / norm(p));
    const estimate = pilots.flat().map(([re, im]) => mul([re[f], im[f]], inv));
    const freq = (-tau * k) / n;
    const secondary = add([1, 0], scale(rotation(freq * c.echoDelay), echo));
    const transfer = h.map((z, i) =>
      mul(mul(z, secondary), rotation(i === 1 || i === 2 ? freq * c.delay : 0)),
    );
    return { f, k, estimate, transfer, ls: weights(estimate, lambda) };
  });
  const recovered = () => range(2).map(() => new Float32Array(size));
  const known = recovered(),
    estimated = recovered();
  let condition = 1,
    estimatedCondition = 1,
    power = 0,
    error = 0;
  for (let s = 0; s < symbols; s++) {
    const start = (s + 2) * stride,
      time = start + cp + (n - 1) / 2;
    const spectra = output.map((rx) => bins(rx, start + cp, n));
    const dst = range(2).map(() => range(2).map(() => [new Float64Array(n), new Float64Array(n)]));
    for (const { f, k, estimate, transfer, ls } of training) {
      // Diagonal-in-frequency reference at each symbol's centre. Residual
      // ICI, PA distortion and I/Q images remain in both observations.
      const offset = time * c.sfo * 1e-6;
      const common = mul(analytic, rotation(phase(time) + (tau * k * offset) / n));
      const doppler = (tau * c.doppler * (time + offset)) / sampleRate;
      const actual = transfer.map((z, i) => mul(mul(z, common), rotation(i % 2 ? -doppler : doppler)));
      const oracle = weights(actual, lambda);
      condition = Math.max(condition, oracle.condition);
      estimatedCondition = Math.max(estimatedCondition, ls.condition);
      for (let i = 0; i < 4; i++) {
        error += norm(add(estimate[i], scale(actual[i], -1)));
        power += norm(actual[i]);
      }
      const [u, v] = spectra.map(([re, im]) => [re[f], im[f]]);
      for (let d = 0; d < 2; d++) {
        const w = d ? ls.w : oracle.w;
        for (let i = 0; i < 2; i++) {
          const [real, imag] = add(mul(w[2 * i], u), mul(w[2 * i + 1], v));
          dst[d][i][0][f] = real;
          dst[d][i][1][f] = imag;
        }
      }
    }
    for (let i = 0; i < 2; i++) {
      emit(known[i], start, cp, ...dst[0][i]);
      emit(estimated[i], start, cp, ...dst[1][i]);
    }
  }
  function summarize(rx, worst) {
    const streams = configs.map((cfg, i) => recover(cfg, rx[i]));
    const bits = streams[0].bits + streams[1].bits,
      errors = streams[0].errors + streams[1].errors;
    const failedBlocks = streams[0].failedBlocks + streams[1].failedBlocks;
    return {
      streams,
      bits,
      errors,
      ber: errors / bits,
      condition: Number.isFinite(worst) ? worst : null,
      blocks: 2 * symbols,
      failedBlocks,
      bler: failedBlocks / (2 * symbols),
      meanEvm: (streams[0].evm + streams[1].evm) / 2,
    };
  }
  const reference = summarize(known, condition),
    fitted = summarize(estimated, estimatedCondition);
  const selected = c.channelSource === 'estimated' ? fitted : reference;
  const summary = ({ streams, ...totals }) => totals;
  return {
    ...selected,
    spectra,
    comparison: {
      known: summary(reference),
      estimated: summary(fitted),
      normalizedErrorDb: power ? db(error / power) : null,
      trainingSymbols: 2,
      activeBins: active.length,
      noiseSeed: c.noiseSeed,
    },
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
