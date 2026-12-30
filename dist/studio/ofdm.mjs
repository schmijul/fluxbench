/**
 * Deterministic SISO baseband experiment. One packet per OFDM data symbol.
 * TX: 2 training symbols (repeated halves + full comb), then payload. Every
 * symbol has the configured CP. Nominal RMS = 0.25 relative to full scale.
 * simulate(config, rxCapture) uses the supplied interleaved Float32Array
 * *instead* of simulating a channel. It must contain this same seeded frame,
 * from 0..fft samples before the preamble through the end, ≤ 4,200,000 pairs.
 */
import { estimate } from './ofdm-lmmse.mjs';
import { codeFor } from './ofdm-block.mjs';
import * as convolution from './ofdm-convolution.mjs';
import { fftRadix2 } from '../fpga/iq.js';

export const defaults = Object.freeze({
  fft: 256,
  cp: 32,
  modulation: 64,
  symbols: 24,
  sampleRate: 20e6,
  seed: 42,
  snr: 30,
  channel: 'awgn',
  cfo: 0,
  correctCfo: true,
  timing: 0,
  phaseNoise: 0,
  sfo: 0,
  iqGain: 0,
  iqPhase: 0,
  dc: 0,
  dacBits: 0,
  adcBits: 0,
  backoff: 0,
  clip: 0,
  delay: 4,
  echo: -6,
  doppler: 0,
  kFactor: 6,
  equalizer: 'zf',
  estimator: 'preamble',
  code: 'none',
  decoding: 'hard',
  jitter: 0,
  memory: 0,
  amPm: 0,
  pilotSpacing: 8,
  guard: 0.1,
  window: 0,
});
export const limits = {
  fft: [64, 4096],
  cp: [0, 2048],
  modulation: [2, 1024],
  symbols: [1, 32768],
  sampleRate: [1, 1e9],
  seed: [1, 4294967295],
  snr: [-30, 180], // dB, Es/N0 per active bin
  cfo: [-1e9, 1e9], // Hz. Estimator unambiguous over ±1 subcarrier
  timing: [0, 4096], // samples, ≤ fft
  phaseNoise: [0, 20], // Wiener RMS step, degrees per sample
  sfo: [-1000, 1000], // ppm
  iqGain: [-20, 20], // dB Q/I
  iqPhase: [-90, 90], // degrees
  dc: [-1, 1], // I offset, full scale
  dacBits: [0, 24],
  adcBits: [0, 24], // 0 off; otherwise 2–24
  backoff: [0, 60], // input backoff dB to saturation, 0 bypasses Rapp PA
  clip: [0, 4], // radial full scale, 0 off
  delay: [1, 4096], // echo delay in samples
  echo: [-100, 0], // echo amplitude dB
  doppler: [0, 1e6], // Hz max Doppler in fading channels
  kFactor: [-30, 40], // Rician K (dB)
  jitter: [0, 100000], // RMS sampling jitter (ps)
  amPm: [-180, 180], // asymptotic AM/PM phase shift in degrees
  memory: [0, 0.95], // envelope history fraction
  pilotSpacing: [2, 4096], // bins
  guard: [0, 0.4], // fraction per edge
  window: [0, 2048], // raised-cosine overlap in samples, ≤ cp
};
export const choices = {
  decoding: ['hard', 'soft'],
  code: ['none', 'conv', 'ldpc', 'polar'],
  channel: ['ideal', 'awgn', 'multipath', 'rayleigh', 'rician'],
  equalizer: ['zf', 'mmse', 'none'],
  estimator: ['preamble', 'pilots', 'lmmse', 'none', 'coherent'],
  modulation: [2, 4, 16, 64, 256, 1024],
  fft: [64, 128, 256, 512, 1024, 2048, 4096],
  correctCfo: [true, false],
};

const TAU = 2 * Math.PI;
const RMS = 0.25;
const integer = new Set([
  'fft',
  'cp',
  'modulation',
  'symbols',
  'seed',
  'timing',
  'dacBits',
  'adcBits',
  'delay',
  'pilotSpacing',
  'window',
]);
const db = (power) => 10 * Math.log10(Math.max(1e-20, power));
const linear = (dB) => 10 ** (dB / 20);
const vector = (n) => new Float64Array(n);
function validate(config) {
  if (!config || Array.isArray(config) || typeof config !== 'object')
    throw new TypeError('Expected OFDM settings.');
  for (const name of Object.keys(config)) {
    if (!Object.hasOwn(defaults, name)) throw new RangeError('Unknown OFDM setting: ' + name);
  }
  const c = { ...defaults, ...config };
  for (const [name, [min, max]] of Object.entries(limits)) {
    const x = c[name];
    if (!Number.isFinite(x) || x < min || x > max || (integer.has(name) && !Number.isInteger(x)))
      throw new RangeError(
        name +
          ' must be ' +
          (integer.has(name) ? 'an integer ' : '') +
          'between ' +
          min +
          ' and ' +
          max +
          '.',
      );
  }
  for (const [name, allowed] of Object.entries(choices)) {
    if (!allowed.includes(c[name]))
      throw new RangeError(name + ' must be one of ' + allowed.join(', ') + '.');
  }
  if ((c.amPm || c.memory) && !c.backoff)
    throw new RangeError('Enable PA back-off to use AM/PM or envelope memory.');
  if (c.cp > c.fft / 2) throw new RangeError('CP cannot exceed half the FFT size.');
  if (c.window > c.cp) throw new RangeError('Window overlap cannot exceed the CP.');
  if (c.timing > c.fft) throw new RangeError('Timing offset cannot exceed the FFT size.');
  if (c.dacBits === 1 || c.adcBits === 1) throw new RangeError('Use 2–24 converter bits or 0 for bypass.');
  if ((c.symbols + 2) * (c.fft + c.cp) > 4194304)
    throw new RangeError('Reduce symbols or FFT size to stay within 4,194,304 samples.');
  return c;
}

// Independent xorshift streams keep payload, fading and noise stable across sweeps.
function random(seed) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) + 0.5) / 4294967296;
  };
}

export function samplesPerSymbol(c) {
  return c.fft / allocation(c).active.length;
}

function allocation(c) {
  const edge = Math.min(c.fft / 2 - 1, Math.floor(c.fft * (0.5 - c.guard)));
  const carriers = [],
    pilots = [],
    active = [];
  for (let k = -edge; k <= edge; k++) {
    if (!k) continue;
    active.push(k);
    if ((Math.abs(k) - 1) % c.pilotSpacing === 0 || Math.abs(k) === edge) pilots.push(k);
    else carriers.push(k);
  }
  return { active, carriers, pilots };
}

// Binary-reflected Gray labels on each PAM axis. Normalized to unit ensemble power.
// Max-log bit metrics. Each Gray PAM axis is independent. When the channel
// gain after equalization is u, the centroid is u*x and variance ∝ u²/|H|².
// The common noise scale cancels in all three min-sum/path decoders.
export function softDemapper(m) {
  const size = m === 2 ? 2 : Math.sqrt(m),
    width = Math.log2(size),
    norm = m === 2 ? 1 : Math.sqrt((2 * (m - 1)) / 3);
  const levels = Array.from({ length: size }, (_, i) => (2 * i - size + 1) / norm);
  const distances = new Float64Array(size);
  function axis(v, out, start, u, weight) {
    for (let i = 0; i < size; i++) distances[i] = (v - u * levels[i]) ** 2;
    for (let bit = 0; bit < width; bit++) {
      let d0 = Infinity,
        d1 = Infinity;
      const mask = 1 << (width - bit - 1);
      for (let i = 0; i < size; i++) {
        if ((i ^ (i >> 1)) & mask) d1 = Math.min(d1, distances[i]);
        else d0 = Math.min(d0, distances[i]);
      }
      out[start + bit] = (d1 - d0) * weight;
    }
  }
  return (a, b, out, start, power = 1, regularizer = 0) => {
    const u = power / Math.max(1e-18, power + regularizer);
    const weight = u > 0 ? power / (u * u) : 0;
    axis(a, out, start, u, weight);
    if (m !== 2) axis(b, out, start + width, u, weight);
  };
}
export function constellationTable(m) {
  if (m === 2)
    return {
      points: [
        [-1, 0],
        [1, 0],
      ],
      slice: (i) => Number(i >= 0),
    };
  const side = Math.sqrt(m),
    scale = Math.sqrt((2 * (m - 1)) / 3);
  const gray = (k) => k ^ (k >> 1);
  const points = new Array(m);
  for (let i = 0; i < side; i++)
    for (let q = 0; q < side; q++) {
      points[gray(i) * side + gray(q)] = [(2 * i - side + 1) / scale, (2 * q - side + 1) / scale];
    }
  const level = (v) => gray(Math.min(side - 1, Math.max(0, Math.round((v * scale + side - 1) / 2))));
  return { points, slice: (i, q) => level(i) * side + level(q) };
}

function training(c, plan, half) {
  const rng = random(0xd19c4863);
  const bins = plan.active.filter((k) => !half || k % 2 === 0);
  const re = vector(c.fft);
  for (const k of bins)
    re[(k + c.fft) % c.fft] = (rng() < 0.5 ? 1 : -1) * Math.sqrt(plan.active.length / bins.length);
  return re;
}

function assemble(c, plan, points, transfer) {
  const { fft: n, cp, symbols, window } = c;
  const stride = cp + n;
  const modulationScale = (RMS * n) / Math.sqrt(plan.active.length);
  const tx = new Float32Array(2 * stride * (symbols + 2)),
    shaped = transfer ? new Float32Array(tx.length) : tx;
  const short = training(c, plan, true),
    long = training(c, plan, false);
  const labels = new Uint16Array(symbols * plan.carriers.length);
  const rng = random(c.seed);
  const width = Math.log2(c.modulation);
  const capacity = width * plan.carriers.length;
  const codec = c.code === 'none' ? null : c.code === 'conv' ? convolution : codeFor(c.code);
  const information = codec ? codec.informationBits(capacity) : capacity;
  const txBits = new Uint8Array(information * symbols);
  const re = vector(n),
    im = vector(n);
  function emit(real, imag, out, offset) {
    fftRadix2(real, imag, true);
    for (let i = 0; i < stride + (offset + stride < out.length / 2 ? window : 0); i++) {
      const k = (i - cp + n) % n;
      let gain = modulationScale;
      if (i < window) gain *= 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / window);
      if (i >= stride) gain *= 0.5 + 0.5 * Math.cos((Math.PI * (i - stride + 0.5)) / window);
      out[2 * (offset + i)] += gain * real[k];
      out[2 * (offset + i) + 1] += gain * imag[k];
    }
  }
  for (let s = -2; s < symbols; s++) {
    re.fill(0);
    im.fill(0);
    if (s < 0) re.set(s === -2 ? short : long);
    else {
      for (const k of plan.pilots) re[(k + n) % n] = long[(k + n) % n];
      let p = s * plan.carriers.length;
      const bits = txBits.subarray(s * information, (s + 1) * information);
      let encoded;
      if (codec) {
        for (let i = 0; i < bits.length; i++) bits[i] = Number(rng() >= 0.5);
        encoded = codec.encode(bits);
      }
      let bit = 0;
      for (const k of plan.carriers) {
        let label = 0;
        if (encoded) {
          for (let j = 0; j < width; j++) label = 2 * label + (encoded[bit++] ?? 0);
        } else {
          label = Math.floor(c.modulation * rng());
          for (let j = width - 1; j >= 0; j--) bits[bit++] = (label >> j) & 1;
        }
        labels[p++] = label;
        const bin = (k + n) % n;
        re[bin] = points[label][0];
        im[bin] = points[label][1];
      }
    }
    const offset = (s + 2) * stride;
    if (transfer) {
      // Narrowband per-subcarrier approximation. No intersymbol memory.
      const a = vector(n),
        b = vector(n);
      for (let k = 0; k < n; k++) {
        const [u, v] = transfer[k];
        a[k] = re[k] * u - im[k] * v;
        b[k] = im[k] * u + re[k] * v;
      }
      emit(a, b, shaped, offset);
    }
    emit(re, im, tx, offset);
  }
  return { tx, txBits, shaped, labels, long, modulationScale, codec };
}

function converter(bits) {
  const top = 2 ** (bits - 1);
  return (v) => Math.max(-top, Math.min(top - 1, Math.round(v * top))) / top;
}

// Flat fading via a bank of equal-amplitude scatterers, advanced as phasors.
// Complex ensemble power including the optional LOS (zero Doppler) is one.
function fading(c) {
  const rng = random(c.seed ^ 0x7458931b);
  const k = c.channel === 'rician' ? linear(c.kFactor) ** 2 : 0;
  const los = Math.sqrt(k / (1 + k)),
    count = 32;
  const re = vector(count),
    im = vector(count),
    ur = vector(count),
    ui = vector(count);
  for (let i = 0; i < count; i++) {
    const phase = TAU * rng(),
      rate = ((TAU * c.doppler) / c.sampleRate) * Math.cos((TAU * (i + rng())) / count);
    re[i] = Math.cos(phase) / Math.sqrt(count * (1 + k));
    im[i] = Math.sin(phase) / Math.sqrt(count * (1 + k));
    ur[i] = Math.cos(rate);
    ui[i] = Math.sin(rate);
  }
  const h = [0, 0];
  return () => {
    h[0] = los;
    h[1] = 0;
    for (let i = 0; i < count; i++) {
      h[0] += re[i];
      h[1] += im[i];
      const next = re[i] * ur[i] - im[i] * ui[i];
      im[i] = im[i] * ur[i] + re[i] * ui[i];
      re[i] = next;
    }
    return h;
  };
}

function propagate(c, frame) {
  const input = frame.shaped;
  const baseband = new Float32Array(input.length);
  const dac = converter(c.dacBits),
    adc = converter(c.adcBits);
  const saturation = RMS * linear(c.backoff);
  let envelope = 0;
  for (let p = 0; p < input.length; p += 2) {
    let a = input[p],
      b = input[p + 1];
    if (c.dacBits) {
      a = dac(a);
      b = dac(b);
    }
    const power = a * a + b * b;
    // Rapp smoothness p=2, followed by optional hard radial limiter.
    envelope = c.memory * envelope + (1 - c.memory) * power;
    const compression = envelope / saturation ** 2;
    const gain = c.backoff ? (1 + compression ** 2) ** -0.25 : 1;
    if (c.amPm) {
      const angle = (((TAU * c.amPm) / 360) * compression) / (1 + compression);
      const real = a * Math.cos(angle) - b * Math.sin(angle);
      b = b * Math.cos(angle) + a * Math.sin(angle);
      a = real;
    }
    const g = c.clip && power > 0 ? Math.min(gain, c.clip / Math.sqrt(power)) : gain;
    baseband[p] = a * g;
    baseband[p + 1] = b * g;
  }
  const rng = random(c.seed ^ 0xbe34fc11),
    oscillator = random(c.seed ^ 0x51de347b);
  const noise = c.channel === 'ideal' ? 0 : (frame.modulationScale * linear(-c.snr)) / Math.sqrt(2 * c.fft);
  const clock = random(c.seed ^ 0x39d3ae57);
  const rx = new Float32Array(input.length + 2 * c.timing);
  const qGain = linear(c.iqGain),
    qPhase = (c.iqPhase * TAU) / 360;
  const echo = linear(c.echo),
    next = c.channel === 'rician' || c.channel === 'rayleigh' ? fading(c) : null;
  let phase = 0;
  for (let t = 0; t < rx.length / 2; t++) {
    const index = t - c.timing;
    const jitter = c.jitter
      ? c.jitter * 1e-12 * c.sampleRate * Math.sqrt(-2 * Math.log(clock())) * Math.cos(TAU * clock())
      : 0;
    const position = index * (1 + c.sfo * 1e-6) + jitter;
    const k = Math.floor(position),
      frac = position - k;
    let a = 0,
      b = 0;
    if (k >= -1 && 2 * k < input.length) {
      a = (baseband[2 * k] ?? 0) * (1 - frac) + (baseband[2 * k + 2] ?? 0) * frac;
      b = (baseband[2 * k + 1] ?? 0) * (1 - frac) + (baseband[2 * k + 3] ?? 0) * frac;
    }
    if (c.channel === 'multipath' && k >= c.delay - 1) {
      const j = 2 * (k - c.delay);
      a += echo * ((baseband[j] ?? 0) * (1 - frac) + (baseband[j + 2] ?? 0) * frac);
      b += echo * ((baseband[j + 1] ?? 0) * (1 - frac) + (baseband[j + 3] ?? 0) * frac);
    }
    if (next) {
      const [x, y] = next(),
        real = a * x - b * y;
      b = a * y + b * x;
      a = real;
    }
    if (c.phaseNoise)
      phase +=
        (TAU / 360) * c.phaseNoise * Math.sqrt(-2 * Math.log(oscillator())) * Math.cos(TAU * oscillator());
    const theta = phase + (TAU * c.cfo * t) / c.sampleRate;
    const x = a * Math.cos(theta) - b * Math.sin(theta);
    const y = a * Math.sin(theta) + b * Math.cos(theta);
    const radius = noise * Math.sqrt(-2 * Math.log(rng())),
      angle = TAU * rng();
    const i = x + c.dc + radius * Math.cos(angle);
    const q = (y * Math.cos(qPhase) + x * Math.sin(qPhase)) * qGain + radius * Math.sin(angle);
    rx[2 * t] = c.adcBits ? adc(i) : i;
    rx[2 * t + 1] = c.adcBits ? adc(q) : q;
  }
  return rx;
}

// Schmidl–Cox coarse CFO, then resolve CP plateau and half-symbol ambiguity
// with an FFT matched filter against the second (non-periodic) training symbol.
function synchronize(c, frame, rx) {
  const n = c.fft,
    half = n / 2,
    offset = c.cp,
    stride = n + c.cp;
  const maxLag = Math.min(n, (rx.length - frame.tx.length) / 2);
  function term(t) {
    const k = 2 * (t + offset);
    const a = rx[k],
      b = rx[k + 1],
      x = rx[k + n],
      y = rx[k + n + 1];
    return [a * x + b * y, a * y - b * x, 0.5 * (a * a + b * b + x * x + y * y)];
  }
  let re = 0,
    im = 0,
    power = 0,
    best = -1,
    phase = 0;
  for (let t = 0; t < half + maxLag; t++) {
    const [a, b, r] = term(t);
    re += a;
    im += b;
    power += r;
    if (t >= half) {
      const [x, y, z] = term(t - half);
      re -= x;
      im -= y;
      power -= z;
    }
    if (t < half - 1) continue;
    const metric = (re * re + im * im) / Math.max(power * power, 1e-30);
    if (metric > best) {
      best = metric;
      phase = Math.atan2(im, re);
    }
  }
  const estimate = phase / half;
  const size = 2 * n,
    u = vector(size),
    v = vector(size),
    x = vector(size),
    y = vector(size);
  const start = stride + offset;
  for (let i = 0; i < n + maxLag; i++) {
    const p = (start + i) * 2;
    const cos = Math.cos(i * estimate),
      sin = Math.sin(i * estimate);
    u[i] = rx[p] * cos + rx[p + 1] * sin;
    v[i] = rx[p + 1] * cos - rx[p] * sin;
    if (i < n) {
      x[i] = frame.tx[p];
      y[i] = frame.tx[p + 1];
    }
  }
  fftRadix2(u, v);
  fftRadix2(x, y);
  for (let k = 0; k < size; k++) {
    const r = u[k] * x[k] + v[k] * y[k];
    v[k] = v[k] * x[k] - u[k] * y[k];
    u[k] = r;
  }
  fftRadix2(u, v, true);
  let timing = 0;
  for (let i = 1; i <= maxLag; i++) {
    if (u[i] ** 2 + v[i] ** 2 > u[timing] ** 2 + v[timing] ** 2) timing = i;
  }
  return {
    timing,
    cfo: (estimate * c.sampleRate) / TAU,
    sync: Math.min(1, best),
    step: c.correctCfo ? estimate : 0,
  };
}

function pilotsLS(c, plan, frame, re, im, h, g) {
  const { fft: n } = c;
  let previous = null;
  for (const k of plan.pilots) {
    const b = (k + n) % n;
    h[b] = re[b] / frame.long[b];
    g[b] = im[b] / frame.long[b];
    if (previous !== null) {
      const a = (previous + n) % n;
      for (let j = previous + 1; j < k; j++) {
        const f = (j - previous) / (k - previous),
          i = (j + n) % n;
        h[i] = (1 - f) * h[a] + f * h[b];
        g[i] = (1 - f) * g[a] + f * g[b];
      }
    }
    previous = k;
  }
}

function pilotPhase(plan, frame, n, re, im, h, g) {
  let x = 0,
    y = 0;
  for (const k of plan.pilots) {
    const i = (k + n) % n;
    x += (re[i] * h[i] + im[i] * g[i]) * frame.long[i];
    y += (im[i] * h[i] - re[i] * g[i]) * frame.long[i];
  }
  return Math.atan2(y, x);
}

function decode(c, plan, frame, rx, table, knownChannel = null) {
  const { fft: n, cp, symbols, modulation: m } = c;
  const { timing, cfo, sync, step } = knownChannel ? { timing: 0, cfo: 0, sync: null, step: 0 } : synchronize(c, frame, rx);
  const bitsPerSymbol = Math.log2(m);
  const txBits = frame.txBits,
    rxBits = new Uint8Array(txBits.length);
  const information = txBits.length / symbols;
  const soft = !!frame.codec && c.decoding === 'soft';
  const demap = soft ? softDemapper(c.modulation) : null;
  const coded = new (soft ? Float64Array : Uint8Array)(plan.carriers.length * bitsPerSymbol);
  const h = vector(n),
    g = vector(n),
    re = vector(n),
    im = vector(n);
  const count = plan.carriers.length;
  const errC = vector(count),
    refC = vector(count),
    evmSymbol = vector(symbols);
  const constellation = [];
  let errors = 0,
    symbolErrors = 0,
    packetErrors = 0,
    signal = 0,
    noise = 0;
  const noiseRatio = c.channel === 'ideal' ? 0 : 10 ** (-c.snr / 10);
  const invSnr = c.equalizer === 'mmse' ? noiseRatio : 0;
  for (let s = -1; s < symbols; s++) {
    const start = timing + cp + (s + 2) * (n + cp);
    for (let i = 0; i < n; i++) {
      const j = start + i,
        k = 2 * j;
      const cos = Math.cos(j * step) / frame.modulationScale,
        sin = Math.sin(j * step) / frame.modulationScale;
      re[i] = rx[k] * cos + rx[k + 1] * sin;
      im[i] = rx[k + 1] * cos - rx[k] * sin;
    }
    fftRadix2(re, im);
    if (s === -1) {
      for (const k of plan.active) {
        const b = (k + n) % n;
        h[b] = knownChannel ? knownChannel[0] : re[b] / frame.long[b];
        g[b] = knownChannel ? knownChannel[1] : im[b] / frame.long[b];
      }
      if (c.estimator === 'lmmse') estimate(plan.active, cp, noiseRatio, h, g);
      continue;
    }
    // Linear pilot interpolation, or pilot tracking of common phase on LS training.
    let phase = 0;
    if (c.estimator === 'pilots') pilotsLS(c, plan, frame, re, im, h, g);
    else if ((c.estimator === 'preamble' || c.estimator === 'lmmse') && c.equalizer !== 'none')
      phase = pilotPhase(plan, frame, n, re, im, h, g);
    const cos = Math.cos(phase),
      sin = Math.sin(phase);
    let error = 0,
      energy = 0;
    for (let j = 0; j < count; j++) {
      const k = (plan.carriers[j] + n) % n,
        p = s * count + j;
      let a = re[k] * cos + im[k] * sin,
        b = im[k] * cos - re[k] * sin;
      if (c.equalizer !== 'none' && c.estimator !== 'none') {
        const denominator = Math.max(1e-18, h[k] * h[k] + g[k] * g[k] + invSnr);
        const x = (a * h[k] + b * g[k]) / denominator;
        b = (b * h[k] - a * g[k]) / denominator;
        a = x;
      }
      const sent = frame.labels[p],
        decision = table.slice(a, b);
      const [x, y] = table.points[sent];
      const distortion = (a - x) ** 2 + (b - y) ** 2,
        power = x * x + y * y;
      error += distortion;
      errC[j] += distortion;
      energy += power;
      refC[j] += power;
      if (sent !== decision) symbolErrors++;
      if (soft) {
        const equalized = c.equalizer !== 'none' && c.estimator !== 'none';
        demap(a, b, coded, j * bitsPerSymbol, equalized ? h[k] ** 2 + g[k] ** 2 : 1, equalized ? invSnr : 0);
      } else
        for (let bit = 0; bit < bitsPerSymbol; bit++)
          coded[j * bitsPerSymbol + bit] = (decision >> (bitsPerSymbol - 1 - bit)) & 1;
      if (p % Math.ceil(frame.labels.length / 8192) === 0) constellation.push([a, b]);
    }
    evmSymbol[s] = 100 * Math.sqrt(error / energy);
    const offset = s * information;
    rxBits.set(frame.codec ? frame.codec.decode(coded, soft) : coded, offset);
    const before = errors;
    for (let i = offset; i < offset + information; i++) errors += txBits[i] ^ rxBits[i];
    if (errors !== before) packetErrors++;
    signal += energy;
    noise += error;
  }
  const evmCarrier = Array.from(errC, (x, i) => 100 * Math.sqrt(x / refC[i]));
  const response = Array.from(h, (_, k) => {
    const b = (k + n / 2) % n;
    return db(h[b] ** 2 + g[b] ** 2);
  });
  // Unobserved bins are zero-filled, so this is a band-limited estimate.
  fftRadix2(h, g, true);
  const impulse = Array.from(h, (x, i) => db(x * x + g[i] * g[i]));
  const metrics = {
    bits: txBits.length,
    errors,
    ber: errors / txBits.length,
    ser: symbolErrors / frame.labels.length,
    per: packetErrors / symbols,
    evm: 100 * Math.sqrt(noise / signal),
    timing,
    cfo,
    sync,
  };
  return {
    metrics,
    evmCarrier,
    evmSymbol: Array.from(evmSymbol),
    txBits,
    rxBits,
    constellation,
    response,
    impulse,
  };
}

function powerAnalysis(input) {
  let peak = 0,
    power = 0;
  for (let k = 0; k < input.length; k += 2) {
    const p = input[k] ** 2 + input[k + 1] ** 2;
    peak = Math.max(peak, p);
    power += p;
  }
  const mean = power / (input.length / 2);
  return { papr: mean ? db(peak / mean) : null, rmsDbfs: db(mean) };
}

// Hann-windowed block spectral power (dBFS/bin). Parseval normalization.
// Use up to 64 evenly spaced segments to keep plotting cost bounded.
function spectrum(input) {
  const length = input.length / 2,
    n = 2 ** Math.min(12, Math.floor(Math.log2(length)));
  const power = vector(n),
    re = vector(n),
    im = vector(n);
  const frames = Math.min(64, Math.floor(length / n));
  for (let i = 0; i < frames; i++) {
    const start = Math.floor((i * (length - n)) / Math.max(1, frames - 1));
    for (let k = 0; k < n; k++) {
      const w = 0.5 - 0.5 * Math.cos((TAU * k) / n);
      re[k] = input[2 * (k + start)] * w;
      im[k] = input[2 * (k + start) + 1] * w;
    }
    fftRadix2(re, im);
    for (let k = 0; k < n; k++) power[(k + n / 2) % n] += re[k] * re[k] + im[k] * im[k];
  }
  return Array.from(power, (v) => db(v / (frames * n * n * 0.375)));
}

export function simulate(config = {}, rxCapture = null, transfer = null, path = null) {
  const c = validate(config);
  if (transfer !== null) {
    if (rxCapture !== null) throw new RangeError('Choose either a receiver capture or a transfer function.');
    if (!Array.isArray(transfer) || transfer.length !== c.fft)
      throw new RangeError('Expected one complex transfer per FFT bin.');
    for (const pair of transfer) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !pair.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e10)
      )
        throw new RangeError('Invalid network transfer.');
    }
  }
  if (rxCapture !== null) {
    if (
      !(rxCapture instanceof Float32Array) ||
      rxCapture.length % 2 ||
      rxCapture.length < 2 * (c.symbols + 2) * (c.fft + c.cp) ||
      rxCapture.length > 2 * 4200000
    )
      throw new RangeError(
        'Capture must include a complete seeded frame, up to 4,200,000 complex I/Q samples.',
      );
    for (const x of rxCapture)
      if (!Number.isFinite(x) || Math.abs(x) > 1e10) throw new RangeError('Invalid I/Q amplitude.');
  }
  const table = constellationTable(c.modulation),
    plan = allocation(c);
  const frame = assemble(c, plan, table.points, transfer);
  if (path) {
    if (transfer || rxCapture) throw Error('Attach only one external path.');
    frame.shaped = path(frame.tx);
    if (!(frame.shaped instanceof Float32Array) || frame.shaped.length !== frame.tx.length)
      throw Error('Expected an aligned frame from the Lab.');
  }
  let knownChannel = null;
  if (c.estimator === 'coherent') {
    // A theory reference receiver, not an estimator for real recordings.
    if (rxCapture !== null || transfer !== null || path !== null ||
        !['ideal', 'awgn', 'rayleigh', 'rician'].includes(c.channel) ||
        c.equalizer !== 'zf' ||
        ['doppler', 'timing', 'cfo', 'sfo', 'jitter', 'phaseNoise', 'iqGain', 'iqPhase', 'dc',
         'dacBits', 'adcBits', 'backoff', 'clip', 'window'].some(key => c[key]))
      throw Error('Coherent theory receiver requires a static flat simulated channel, known timing, zero front-end impairments and ZF.');
    knownChannel = ['rayleigh', 'rician'].includes(c.channel) ? fading(c)().slice() : [1, 0];
  }
  const rx = rxCapture ?? propagate(c, frame);
  const result = decode(c, plan, frame, rx, table, knownChannel);
  const txPower = powerAnalysis(frame.tx),
    rxPower = powerAnalysis(rx);
  Object.assign(result.metrics, {
    papr: txPower.papr,
    rxPapr: rxPower.papr,
    txDbfs: txPower.rmsDbfs,
    rxDbfs: rxPower.rmsDbfs,
    snr: rxCapture !== null || c.channel === 'ideal' ? null : c.snr,
  });
  return {
    config: c,
    ...result,
    tx: frame.tx,
    rx,
    reference: table.points,
    carriers: plan.carriers,
    pilots: plan.pilots,
    spectrumTx: spectrum(frame.tx),
    spectrumRx: spectrum(rx),
  };
}

export function sweep(config, snrs, transfer = null) {
  if (!Array.isArray(snrs) || snrs.length < 1 || snrs.length > 128)
    throw new RangeError('Expected one to 128 SNR values.');
  const c = validate(config);
  if (c.channel === 'ideal') c.channel = 'awgn';
  return snrs.map((snr) => simulate({ ...c, snr }, null, transfer).metrics);
}
