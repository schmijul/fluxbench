// IEEE 802.11 non-HT OFDM PHY. RATE strings are in transmission order.
import { range, timeSymbol, transform, phaseLag, validateIQ, ratio, integer } from './radio-dsp.mjs';
const fs = 20e6;
const modes = [
  [6, '1101', 1, 24],
  [9, '1111', 1, 36],
  [12, '0101', 2, 48],
  [18, '0111', 2, 72],
  [24, '1001', 4, 96],
  [36, '1011', 4, 144],
  [48, '0001', 6, 192],
  [54, '0011', 6, 216],
].map(([rate, code, bpsc, dbps]) => ({
  rate,
  code,
  bpsc,
  dbps,
  cbps: 48 * bpsc,
  mask: rate === 48 ? [1, 1, 1, 0] : dbps === 24 * bpsc ? [1, 1] : [1, 1, 1, 0, 0, 1],
}));
export const rates = modes.map((m) => m.rate);
const pilots = [-21, -7, 7, 21],
  active = range(53)
    .map((i) => i - 26)
    .filter((k) => k !== 0),
  data = active.filter((k) => !pilots.includes(k));
const long = [
  1, 1, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1, 1, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 0, 1, -1, -1, 1, 1,
  -1, 1, -1, 1, -1, -1, -1, -1, -1, 1, 1, -1, -1, 1, -1, 1, -1, 1, 1, 1, 1,
];
const bin = (k) => (64 + k) % 64;
const empty = () => range(64).map(() => [0, 0]);
const shortBins = empty(),
  longBins = empty();
[1, -1, 1, -1, -1, 1, -1, -1, 1, 1, 1, 1].forEach((sign, i) => {
  const v = sign * Math.sqrt(13 / 6);
  shortBins[bin(4 * (i - (i < 6 ? 6 : 5)))] = [v, v];
});
active.forEach((k) => (longBins[bin(k)] = [long[k + 26], 0]));
const shortTime = timeSymbol(shortBins),
  longTime = timeSymbol(longBins);
const training = [
  ...range(160).map((i) => shortTime[i % 16]),
  ...longTime.slice(32),
  ...longTime,
  ...longTime,
];

export function fcs(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function sequence(seed, n) {
  const bits = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const bit = ((seed >> 6) ^ (seed >> 3)) & 1;
    bits[i] = bit;
    seed = ((seed << 1) | bit) & 127;
  }
  return bits;
}
const polarity = Array.from(sequence(127, 127), (b) => 1 - 2 * b);
const parity = range(128).map((i) => (i.toString(2).split('1').length % 2 === 0 ? 1 : 0));
const outA = parity.map((_, i) => parity[i & 0x5b]),
  outB = parity.map((_, i) => parity[i & 0x79]);
export function convolution(bits, mask = [1, 1]) {
  let state = 0,
    j = 0;
  const encoded = [];
  for (const bit of bits) {
    state = ((state << 1) | bit) & 127;
    if (mask[j++ % mask.length]) encoded.push(outA[state]);
    if (mask[j++ % mask.length]) encoded.push(outB[state]);
  }
  return encoded;
}
// Positive LLR means 1. Punctures contribute no path metric.
function viterbi(llrs, n, mask, terminated) {
  let scores = new Float64Array(64).fill(-Infinity),
    next = new Float64Array(64),
    j = 0,
    p = 0;
  scores[0] = 0;
  const path = new Uint8Array(n * 64);
  for (let i = 0; i < n; i++) {
    const a = mask[p++ % mask.length] ? llrs[j++] : 0,
      b = mask[p++ % mask.length] ? llrs[j++] : 0;
    next.fill(-Infinity);
    for (let r = 0; r < 128; r++) {
      const metric = scores[r >> 1] + a * outA[r] + b * outB[r],
        state = r & 63;
      if (metric > next[state]) {
        next[state] = metric;
        path[64 * i + state] = r >> 1;
      }
    }
    [scores, next] = [next, scores];
  }
  let state = terminated ? 0 : scores.indexOf(Math.max(...scores));
  const bits = new Uint8Array(n);
  for (let i = n - 1; i >= 0; i--) {
    bits[i] = state & 1;
    state = path[64 * i + state];
  }
  return bits;
}
function permutation({ bpsc, cbps }) {
  const s = Math.max(bpsc / 2, 1);
  return range(cbps).map((k) => {
    const i = (cbps / 16) * (k % 16) + Math.floor(k / 16);
    return s * Math.floor(i / s) + ((i + cbps - Math.floor((16 * i) / cbps)) % s);
  });
}
function alphabet(width) {
  const levels = [
    [-1, 1],
    [-1, 1],
    [-3, -1, 3, 1],
    [-7, -5, -1, -3, 7, 5, 1, 3],
  ][Math.ceil(width / 2)];
  const scale = Math.sqrt({ 1: 1, 2: 2, 4: 10, 6: 42 }[width]);
  return range(1 << width).map((index) => {
    const bits = range(width).map((b) => (index >> (width - b - 1)) & 1);
    return {
      bits,
      z: [levels[index >> (width >> 1)] / scale, width === 1 ? 0 : levels[index % levels.length] / scale],
    };
  });
}
const constellations = Object.fromEntries([1, 2, 4, 6].map((b) => [b, alphabet(b)]));
function ofdm(coded, mode, sym) {
  const bins = empty(),
    bpsc = mode.bpsc,
    bits = [];
  permutation(mode).forEach((j, k) => (bits[j] = coded[k]));
  pilots.forEach((k, i) => (bins[bin(k)] = [(i === 3 ? -1 : 1) * polarity[sym % 127], 0]));
  data.forEach((k, i) => {
    let idx = 0;
    for (let j = 0; j < bpsc; j++) idx = 2 * idx + bits[i * bpsc + j];
    bins[bin(k)] = constellations[bpsc][idx].z;
  });
  return timeSymbol(bins, 16);
}
export function signalBits(rate, length) {
  const mode = modes.find((m) => m.rate === rate);
  if (!mode) throw Error('Unsupported WLAN rate.');
  integer(length, 1, 4095, 'PSDU length');
  const bits = [...mode.code.split('').map(Number), 0, ...range(12).map((i) => (length >> i) & 1)];
  return [...bits, bits.reduce((a, b) => a ^ b), 0, 0, 0, 0, 0, 0];
}
export function wlanTx({ payload, rate = 24, seed = 93 }) {
  if (!(payload instanceof Uint8Array)) throw Error('Expected payload bytes.');
  integer(seed, 1, 127, 'Scrambler seed');
  const length = payload.length + 4,
    signal = signalBits(rate, length),
    mode = modes.find((m) => m.rate === rate);
  const psdu = new Uint8Array(length);
  psdu.set(payload);
  new DataView(psdu.buffer).setUint32(payload.length, fcs(payload), true);
  const tail = 16 + 8 * length,
    symbols = Math.ceil((tail + 6) / mode.dbps),
    bits = sequence(seed, symbols * mode.dbps);
  for (let i = 0; i < 8 * length; i++) bits[i + 16] ^= (psdu[i >> 3] >> i % 8) & 1;
  bits.fill(0, tail, tail + 6);
  const coded = convolution(bits, mode.mask);
  const samples = new Float32Array(2 * (400 + 80 * symbols));
  samples.set(training.flat());
  samples.set(ofdm(convolution(signal), modes[0], 0).flat(), 640);
  for (let i = 0; i < symbols; i++) {
    samples.set(
      ofdm(coded.slice(i * mode.cbps, (i + 1) * mode.cbps), mode, i + 1).flat(),
      2 * (400 + 80 * i),
    );
  }
  return { samples, sampleRate: fs, rate, symbols, length };
}
// Look for a known long training symbol after a repeated short training field.
// The 16-sample estimate resolves the 64-sample estimate's phase ambiguity.
function locate(iq) {
  let start = -1,
    coarse = 0,
    score = 0;
  for (let t = 0; t <= Math.min(2048, iq.length / 2 - 400); t++) {
    const w = phaseLag(iq, t + 12, 132, 16);
    let re = 0,
      im = 0,
      energy = 0,
      re2 = 0,
      im2 = 0;
    for (let j = 0; j < 64; j++) {
      const k = 2 * (t + 192 + j),
        a = iq[k],
        b = iq[k + 1],
        [x, y] = longTime[j],
        c = Math.cos(w * j),
        s = Math.sin(w * j);
      re += (a * x + b * y) * c + (b * x - a * y) * s;
      im += (b * x - a * y) * c - (a * x + b * y) * s;
      const aa = iq[k + 128],
        bb = iq[k + 129];
      re2 += (aa * x + bb * y) * c + (bb * x - aa * y) * s;
      im2 += (bb * x - aa * y) * c - (aa * x + bb * y) * s;
      energy += a * a + b * b + aa * aa + bb * bb;
    }
    const r = (re * re + im * im + re2 * re2 + im2 * im2) / ((energy * 52) / 64 || 1);
    if (r > score) {
      score = r;
      start = t;
      coarse = w;
    }
  }
  if (score < 0.24) throw Error('No legacy WLAN training sequence found within the first 2048 samples.');
  const fine = phaseLag(iq, start + 192, 64, 64),
    step = (2 * Math.PI) / 64;
  return { start, cfo: fine + Math.round((coarse - fine) / step) * step, score };
}
export function wlanRx(iq) {
  validateIQ(iq, 400);
  const { start, cfo, score } = locate(iq);
  const l1 = transform(iq, start + 192, 64, cfo),
    l2 = transform(iq, start + 256, 64, cfo);
  const h = empty();
  active.forEach((k) => {
    const i = bin(k);
    h[i] = l1[i].map((x, j) => (long[k + 26] * (x + l2[i][j])) / 2);
  });
  const constellation = [],
    symbolEvm = [];
  let power = 0,
    errors = 0;
  function decodeSymbol(sym, mode) {
    const bins = transform(iq, start + 336 + sym * 80, 64, cfo);
    const equalize = (k) => ratio(bins[bin(k)], h[bin(k)]);
    let a = 0,
      b = 0;
    pilots.forEach((k, i) => {
      const [x, y] = equalize(k),
        p = (i === 3 ? -1 : 1) * polarity[sym % 127];
      a += x * p;
      b += y * p;
    });
    const theta = Math.atan2(b, a),
      llrs = [];
    let err = 0,
      total = 0;
    for (const k of data) {
      const [x, y] = ratio(equalize(k), [Math.cos(theta), Math.sin(theta)]),
        w = h[bin(k)][0] ** 2 + h[bin(k)][1] ** 2;
      const one = Array(mode.bpsc).fill(Infinity),
        zero = one.slice();
      let best = Infinity,
        reference = 0;
      for (const {
        bits,
        z: [u, v],
      } of constellations[mode.bpsc]) {
        const distance = (x - u) ** 2 + (y - v) ** 2;
        if (distance < best) {
          best = distance;
          reference = u * u + v * v;
        }
        for (let i = 0; i < mode.bpsc; i++) {
          const metrics = bits[i] ? one : zero;
          if (distance < metrics[i]) metrics[i] = distance;
        }
      }
      for (let i = 0; i < mode.bpsc; i++) llrs.push((zero[i] - one[i]) * w);
      if (sym && constellation.length < 4096) constellation.push([x, y]);
      total += reference;
      err += best;
    }
    if (sym) {
      errors += err;
      power += total;
      symbolEvm.push(100 * Math.sqrt(err / total));
    }
    return permutation(mode).map((j) => llrs[j]);
  }
  const signal = viterbi(decodeSymbol(0, modes[0]), 24, modes[0].mask, true);
  const mode = modes.find((m) => m.code === signal.slice(0, 4).join(''));
  const length = signal.slice(5, 17).reduce((a, b, i) => a + (b << i), 0);
  if (!mode || length < 4 || signal[4] || signal.reduce((a, b) => a ^ b))
    throw Error('L-SIG rate, length or parity is invalid.');
  const symbols = Math.ceil((22 + 8 * length) / mode.dbps),
    llrs = [];
  if (iq.length / 2 < start + 400 + 80 * symbols)
    throw Error('Incomplete WLAN data. L-SIG indicates ' + symbols + ' data symbols.');
  for (let i = 1; i <= symbols; i++) llrs.push(...decodeSymbol(i, mode));
  // Stop traceback at the six tail bits, before the scrambled padding.
  const bits = viterbi(llrs, 22 + 8 * length, mode.mask, true);
  const seed = range(127)
    .map((i) => i + 1)
    .find((n) => sequence(n, 7).every((b, i) => b === bits[i]));
  if (!seed) throw Error('Invalid SERVICE field. No scrambler seed recovered.');
  const seq = sequence(seed, bits.length),
    psdu = new Uint8Array(length);
  for (let i = 0; i < length * 8; i++) psdu[i >> 3] |= (bits[i + 16] ^ seq[i + 16]) << i % 8;
  const payload = psdu.slice(0, -4),
    receivedFcs = new DataView(psdu.buffer).getUint32(length - 4, true);
  return {
    start,
    score,
    seed,
    offset: (cfo * fs) / (2 * Math.PI),
    payload,
    length,
    valid: receivedFcs === fcs(payload),
    receivedFcs,
    symbols,
    rate: mode.rate,
    constellation,
    evm: 100 * Math.sqrt(errors / power),
    symbolEvm,
  };
}
export function wlanReference(rate) {
  const mode = modes.find((m) => m.rate === rate);
  if (!mode) throw Error('Unsupported WLAN rate.');
  return constellations[mode.bpsc].map(({ z }) => [...z]);
}
