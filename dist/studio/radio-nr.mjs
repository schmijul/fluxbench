// FR1 SS/PBCH, TS 38.211 §§7.3.3, 7.4 and TS 38.212 §§5,7.1.
// Case A at 15 kHz, Lmax = 8. The four symbols have short normal CP.
import { integer, range, timeSymbol, transform, validateIQ, ratio } from './radio-dsp.mjs';
const fs = 3840000,
  fft = 256,
  cp = 18,
  stride = fft + cp;
const bin = (k) => (k - 120 + fft) % fft;
const map = [
  16, 23, 18, 17, 8, 30, 10, 6, 24, 7, 0, 5, 3, 2, 1, 4, 9, 11, 12, 13, 14, 15, 19, 20, 21, 22, 25, 26, 27,
  28, 29, 31,
];
// 38.212 Tables 5.3.1.1-1, 5.3.1.2-1 and 5.4.1.1-1 specialized to K=56, N=512.
const inputs = [
  0,
  2,
  3,
  5,
  7,
  10,
  11,
  12,
  14,
  15,
  18,
  19,
  21,
  24,
  26,
  30,
  31,
  32,
  1,
  4,
  6,
  8,
  13,
  16,
  20,
  22,
  25,
  27,
  33,
  9,
  17,
  23,
  28,
  34,
  29,
  35,
  ...range(20).map((i) => i + 36),
];
const info = [
  247,
  253,
  254,
  255,
  367,
  375,
  379,
  381,
  382,
  383,
  415,
  431,
  439,
  441,
  443,
  444,
  445,
  446,
  447,
  463,
  469,
  470,
  471,
  473,
  474,
  475,
  476,
  477,
  478,
  479,
  483,
  485,
  486,
  487,
  489,
  490,
  491,
  492,
  493,
  494,
  495,
  ...range(15).map((i) => i + 497),
];
const perm = [
  0, 1, 2, 4, 3, 5, 6, 7, 8, 16, 9, 17, 10, 18, 11, 19, 12, 20, 13, 21, 14, 22, 15, 23, 24, 25, 26, 28, 27,
  29, 30, 31,
];
const address = range(864).map((i) => 16 * perm[(i >> 4) % 32] + (i % 16));
const bitsOf = (n, width) => range(width).map((i) => (n >> (width - i - 1)) & 1);
const toNumber = (bits) => bits.reduce((n, x) => 2 * n + x, 0);
export function gold(seed, n, skip = 0) {
  let x = 1,
    y = seed;
  const bits = new Uint8Array(n);
  for (let i = -1600 - skip; i < n; i++) {
    if (i >= 0) bits[i] = (x ^ y) & 1;
    const a = (x ^ (x >> 3)) & 1,
      b = (y ^ (y >> 1) ^ (y >> 2) ^ (y >> 3)) & 1;
    x = (x >> 1) | (a << 30);
    y = (y >> 1) | (b << 30);
  }
  return bits;
}
function crc(bits) {
  let r = 0;
  for (const bit of bits) r = ((r << 1) & 0xffffff) ^ (bit ^ (r >> 23) ? 0xb2b117 : 0);
  return bitsOf(r, 24);
}
function scramblePayload(data, pci) {
  const v = 2 * data[map[7]] + data[map[8]],
    sequence = gold(pci, 29, 29 * v);
  let p = 0;
  return data.map((bit, i) => ([map[7], map[8], map[10]].includes(i) ? bit : bit ^ sequence[p++]));
}
export function bch(pci, sfn, secondHalf = false) {
  integer(pci, 0, 1007, 'PCI');
  integer(sfn, 0, 1023, 'System frame number');
  const data = new Uint8Array(32);
  // Other MIB fields, k_SSB and reserved bits are zero.
  bitsOf(sfn, 10).forEach((b, i) => (data[map[i]] = b));
  data[map[10]] = Number(Boolean(secondHalf));
  const scrambled = scramblePayload(data, pci);
  const payload = [...scrambled, ...crc(scrambled)];
  const polar = new Uint8Array(512);
  info.forEach((v, i) => (polar[v] = payload[inputs[i]]));
  for (let n = 1; n < 512; n *= 2)
    for (let i = 0; i < 512; i += 2 * n) for (let j = i; j < i + n; j++) polar[j] ^= polar[j + n];
  return Uint8Array.from(address, (a) => polar[a]);
}
// Min-sum successive cancellation. Each child returns re-encoded partial sums.
function decodeBch(llrs, pci) {
  const weights = new Float64Array(512),
    decoded = new Uint8Array(56);
  llrs.forEach((v, i) => (weights[address[i]] += v));
  function visit(w, offset) {
    if (w.length === 1) {
      const idx = info.indexOf(offset);
      if (idx === -1) return [0];
      return [(decoded[inputs[idx]] = Number(w[0] < 0))];
    }
    const n = w.length / 2,
      child = new Float64Array(n);
    for (let j = 0; j < n; j++)
      child[j] = Math.sign(w[j] * w[n + j]) * Math.min(Math.abs(w[j]), Math.abs(w[n + j]));
    const left = visit(child, offset);
    for (let j = 0; j < n; j++) child[j] = w[n + j] + (1 - 2 * left[j]) * w[j];
    const right = visit(child, offset + n);
    return [...left.map((b, j) => b ^ right[j]), ...right];
  }
  visit(weights, 0);
  const scrambled = decoded.slice(0, 32),
    valid = crc(scrambled).every((b, i) => b === decoded[32 + i]);
  const word = scramblePayload(scrambled, pci);
  const sfn = toNumber(map.slice(0, 10).map((i) => word[i])),
    secondHalf = !!word[map[10]];
  const mib = toNumber([word[map[14]], ...bitsOf(sfn >> 4, 6), ...map.slice(15).map((k) => word[k])]);
  return { valid, sfn, secondHalf, mib };
}
function sequence(bits, tap) {
  for (let i = 0; i < 120; i++) bits.push(bits[i] ^ bits[i + tap]);
  return bits.map((b) => 1 - 2 * b);
}
const p = sequence([0, 1, 1, 0, 1, 1, 1], 4),
  x = sequence([1, 0, 0, 0, 0, 0, 0], 4),
  y = sequence([1, 0, 0, 0, 0, 0, 0], 1);
export const pss = (pci) => range(127).map((i) => p[(i + 43 * (pci % 3)) % 127]);
export function sss(pci) {
  const id = Math.floor(pci / 3);
  return range(127).map(
    (i) => x[(i + 15 * Math.floor(id / 112) + 5 * (pci % 3)) % 127] * y[(i + (id % 112)) % 127],
  );
}
function qpsk(bits) {
  return range(bits.length / 2).map((i) => [
    (1 - 2 * bits[2 * i]) * Math.SQRT1_2,
    (1 - 2 * bits[2 * i + 1]) * Math.SQRT1_2,
  ]);
}
export function dmrs(pci, index) {
  return qpsk(gold((index + 1) * (2048 * (1 + Math.floor(pci / 4)) + 64) + (pci % 4), 288));
}
export function pbch(pci, index, sfn, secondHalf) {
  const seq = gold(pci, 864, index * 864);
  return qpsk(bch(pci, sfn, secondHalf).map((b, i) => b ^ seq[i]));
}
function syncBins(signs) {
  const bins = range(fft).map(() => [0, 0]);
  signs.forEach((v, i) => (bins[bin(i + 56)] = [v, 0]));
  return bins;
}
const groups = [
  [1, 0, 240],
  [2, 0, 48],
  [2, 192, 240],
  [3, 0, 240],
];
export function nrTx({ pci = 321, index = 2, sfn = 427, secondHalf = false } = {}) {
  integer(index, 0, 7, 'SSB index');
  const data = pbch(pci, index, sfn, secondHalf),
    pilots = dmrs(pci, index);
  const grid = [syncBins(pss(pci)), syncBins([]), syncBins(sss(pci)), syncBins([])];
  let j = 0,
    k = 0;
  for (const [s, start, end] of groups)
    for (let i = start; i < end; i++) grid[s][bin(i)] = i % 4 === pci % 4 ? pilots[j++] : data[k++];
  const samples = Float32Array.from(grid.flatMap((bins) => timeSymbol(bins, cp).flat()));
  return { samples, sampleRate: fs };
}
const templates = range(3).map((n) => timeSymbol(syncBins(pss(n))));
function acquire(iq) {
  let score = 0,
    start = -1,
    id2;
  const last = Math.min(2048, iq.length / 2 - 4 * stride);
  for (let t = 0; t <= last; t++) {
    let power = 0;
    for (let i = 0; i < fft; i++) {
      const a = 2 * (t + i + cp);
      power += iq[a] ** 2 + iq[a + 1] ** 2;
    }
    if (!power) continue;
    for (let id = 0; id < 3; id++) {
      const template = templates[id];
      let re = 0,
        im = 0;
      for (let i = 0; i < fft; i++) {
        const a = 2 * (t + i + cp),
          r = iq[a],
          q = iq[a + 1],
          x = template[i][0],
          y = template[i][1];
        re += r * x + q * y;
        im += q * x - r * y;
      }
      const rho = (re * re + im * im) / ((power * 127) / fft);
      if (rho > score) {
        score = rho;
        start = t;
        id2 = id;
      }
    }
  }
  if (score < 0.2) throw Error('No NR primary synchronization signal found within 2048 samples.');
  let re = 0,
    im = 0;
  for (let s = 0; s < 4; s++)
    for (let i = 5; i < cp; i++) {
      const a = 2 * (start + stride * s + i),
        b = a + 2 * fft;
      re += iq[a] * iq[b] + iq[a + 1] * iq[b + 1];
      im += iq[a] * iq[b + 1] - iq[a + 1] * iq[b];
    }
  const cfo = Math.atan2(im, re) / fft;
  return { start, id2, cfo, score };
}
export function nrRx(iq) {
  validateIQ(iq, 4 * stride);
  const { start, id2, cfo, score } = acquire(iq);
  const grid = range(4).map((s) => transform(iq, start + cp + stride * s, fft, cfo));
  const products = pss(id2).map((sign, i) => {
    const [x, y] = grid[0][bin(i + 56)],
      [a, b] = grid[2][bin(i + 56)];
    return [sign * (a * x + b * y), sign * (b * x - a * y)];
  });
  let pci = 0,
    best = -1;
  for (let cell = id2; cell < 1008; cell += 3) {
    let re = 0,
      im = 0;
    sss(cell).forEach((sign, i) => {
      re += sign * products[i][0];
      im += sign * products[i][1];
    });
    const power = re * re + im * im;
    if (power > best) {
      best = power;
      pci = cell;
    }
  }
  const energy = (s) =>
    pss(id2).reduce((acc, _, i) => {
      const [x, y] = grid[s][bin(i + 56)];
      return acc + x * x + y * y;
    }, 0);
  if (!(best > 0.12 * energy(0) * energy(2))) throw Error('NR secondary synchronization failed.');
  const pilots = [];
  for (const [s, a, b] of groups) for (let j = a + (pci % 4); j < b; j += 4) pilots.push(grid[s][bin(j)]);
  // Search all eight DM-RS hypotheses. Measure coherence in local groups
  // of twelve pilots so a frequency-selective channel can still be resolved.
  let index = 0,
    channel,
    bestPilot = -1;
  for (let i = 0; i < 8; i++) {
    const h = dmrs(pci, i).map((z, j) => ratio(pilots[j], z));
    let power = 0;
    for (let n = 0; n < 144; n += 12) {
      let re = 0,
        im = 0;
      for (let j = n; j < n + 12; j++) {
        re += h[j][0];
        im += h[j][1];
      }
      power += re * re + im * im;
    }
    if (power > bestPilot) {
      bestPilot = power;
      channel = h;
      index = i;
    }
  }
  const pilotEnergy = pilots.reduce((a, [x, y]) => a + x * x + y * y, 0);
  if (!(bestPilot > 0.16 * 12 * pilotEnergy))
    throw Error('PBCH reference signals are missing or inconsistent.');
  const constellation = [],
    llrs = [],
    seq = gold(pci, 864, index * 864);
  let first = 0,
    error = 0,
    energyData = 0;
  for (const [s, a, b] of groups) {
    const count = (b - a) / 4;
    for (let j = a; j < b; j++) {
      if (j % 4 === pci % 4) continue;
      const loc = Math.max(0, Math.min(count - 1, (j - a - (pci % 4)) / 4)),
        w = loc % 1;
      const low = channel[first + Math.floor(loc)],
        high = channel[first + Math.ceil(loc)];
      const h = low.map((v, k) => (1 - w) * v + w * high[k]);
      const sample = grid[s][bin(j)];
      energyData += sample[0] ** 2 + sample[1] ** 2;
      const z = ratio(sample, h),
        power = h[0] * h[0] + h[1] * h[1];
      for (const v of z) {
        error += (Math.abs(v) - Math.SQRT1_2) ** 2;
        llrs.push(v * power * (1 - 2 * seq[llrs.length]));
      }
      constellation.push(z);
    }
    first += count;
  }
  // The all-zero hard decision also has an all-zero CRC. Reject an absent
  // data region before treating any decoding result as a valid broadcast.
  if (!(energyData > 0.01 * 3 * pilotEnergy)) throw Error('No PBCH data detected.');
  return {
    start,
    score,
    pci,
    index,
    offset: (cfo * fs) / (2 * Math.PI),
    constellation,
    evm: 100 * Math.sqrt(error / 432),
    ...decodeBch(llrs, pci),
  };
}
