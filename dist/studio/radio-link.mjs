// Single-layer NR shared-channel grants. TS 38.211 §§6.3.1, 6.4.1,
// 7.3.1 and 7.4.1. No transform precoding, UCI, PTRS or hopping.
// At port 0 with one codeword and nSCID=0, PDSCH and PUSCH use the
// same scrambling, QAM and type-1 DM-RS equations for a given allocation.
import { integer, range, timeSymbol, transform, ratio, channel, validateIQ } from './radio-dsp.mjs';
import { gold } from './radio-nr.mjs';
import { codeword, recover, transport } from './radio-nr-ldpc.mjs';

export const linkDefaults = { bandwidth: 5, mcs: 4, slot: 0, rnti: 0x1234, rv: 0, blocks: 1, data: '' };
export const isLink = (mode) => mode === 'nr-pdsch' || mode === 'nr-pusch';
const pilots = [2, 11];
function profile(cfg) {
  const { pci, slot, rnti, mcs, rv, bandwidth, mode } = cfg;
  integer(pci, 0, 1007, 'PCI');
  integer(slot, 0, 9, 'Slot');
  integer(rnti, 1, 65519, 'C-RNTI');
  if (!isLink(mode) || ![5, 20].includes(bandwidth))
    throw Error('Choose a shared channel and a 5 or 20 MHz carrier.');
  const fft = bandwidth === 5 ? 512 : 2048;
  const prbs = bandwidth === 5 ? 25 : 106,
    width = prbs * 12;
  const cp = range(14).map((i) => (fft * (i % 7 === 0 ? 10 : 9)) / 128);
  const t = transport(mcs, 12 * width, rv);
  const reference = pilots.map((l) => {
    const seed = (2 ** 17 * (14 * slot + l + 1) * (2 * pci + 1) + 2 * pci) % 2 ** 31;
    const bits = gold(seed, width);
    // Two CDM groups without data. Pilot EPRE is twice the data EPRE.
    return range(width / 2).map((i) => [1 - 2 * bits[2 * i], 1 - 2 * bits[2 * i + 1]]);
  });
  return {
    fft,
    cp,
    prbs,
    width,
    sampleRate: fft * 15000,
    t,
    reference,
    scramble: gold(rnti * 2 ** 15 + pci, t.G),
    tones: range(width).map((i) => (fft + i - width / 2) % fft),
  };
}

// Gray QAM decomposes into two interleaved Gray PAM bit lanes.
function amplitudes(qm) {
  const n = qm / 2;
  return range(1 << n).map((label) => {
    let a = 1;
    for (let b = n - 1; b > 0; b--) a = (1 << (n - b)) - (1 - 2 * ((label >> b) & 1)) * a;
    return ((1 - 2 * (label & 1)) * a) / Math.sqrt({ 2: 2, 4: 10, 6: 42 }[qm]);
  });
}
function symbols(bits, { scramble, t }) {
  const { qm } = t,
    values = amplitudes(qm);
  return range(t.G / qm).map((i) => {
    let x = 0,
      y = 0;
    for (let b = 0; b < qm; b += 2) {
      const k = i * qm + b;
      x |= (bits[k] ^ scramble[k]) << (b / 2);
      y |= (bits[k + 1] ^ scramble[k + 1]) << (b / 2);
    }
    return [values[x], values[y]];
  });
}
function makePayload(cfg, t, trial) {
  const payload = new Uint8Array(t.A / 8);
  if (cfg.data) {
    if (typeof cfg.data !== 'string') throw Error('Expected UTF-8 test data.');
    const bytes = new TextEncoder().encode(cfg.data);
    if (bytes.length > payload.length)
      throw Error('Use up to ' + payload.length + ' UTF-8 bytes for this grant.');
    payload.set(bytes);
  } else {
    let v = integer(cfg.seed, 1, 0xffffffff, 'Seed') ^ Math.imul(trial, 0x9e3779b9);
    for (let i = 0; i < payload.length; i++) {
      v ^= v << 13;
      v ^= v >>> 17;
      v ^= v << 5;
      payload[i] = v >>> 24;
    }
  }
  return payload;
}
function modulate(p, payload) {
  const { fft, cp, tones, reference, t } = p;
  if (!(payload instanceof Uint8Array) || payload.length * 8 !== t.A)
    throw Error('Wrong transport block size.');
  const bits = Uint8Array.from({ length: t.A }, (_, i) => (payload[i >> 3] >>> (7 - (i % 8))) & 1);
  const mapped = symbols(codeword(bits, t), p);
  const samples = new Float32Array(2 * fft * 15);
  let sample = 0,
    point = 0;
  for (let l = 0; l < 14; l++) {
    const bins = Array(fft).fill([0, 0]),
      rs = reference[pilots.indexOf(l)];
    if (rs) for (let k = 0; k < rs.length; k++) bins[tones[2 * k]] = rs[k];
    else for (const k of tones) bins[k] = mapped[point++];
    for (const [x, y] of timeSymbol(bins, cp[l])) {
      samples[sample++] = x;
      samples[sample++] = y;
    }
  }
  return { samples, sampleRate: p.sampleRate, bits };
}
export function nrSharedTx(config, payload) {
  const cfg = { ...linkDefaults, pci: 321, seed: 42, ...config },
    p = profile(cfg);
  return modulate(p, payload ?? makePayload(cfg, p.t, 0));
}

// Search the whole CP train. Prefix sums keep cost linear in the capture
// length and search window rather than multiplying them by the FFT size.
function acquire(iq, { fft, cp }) {
  const count = 15 * fft;
  validateIQ(iq, count);
  const end = Math.min(iq.length / 2 - count, 2048);
  const length = end + count - fft + 1;
  const r = new Float64Array(length),
    q = new Float64Array(length),
    e = new Float64Array(length);
  for (let i = 0; i < length - 1; i++) {
    const a = iq[2 * i],
      b = iq[2 * i + 1],
      c = iq[2 * (i + fft)],
      d = iq[2 * (i + fft) + 1];
    r[i + 1] = r[i] + a * c + b * d;
    q[i + 1] = q[i] + a * d - b * c;
    e[i + 1] = e[i] + (a * a + b * b + c * c + d * d) / 2;
  }
  let best = 0,
    start = 0,
    cfo = 0;
  for (let s = 0; s <= end; s++) {
    let x = 0,
      y = 0,
      n = 0,
      k = s;
    for (const m of cp) {
      x += r[k + m] - r[k];
      y += q[k + m] - q[k];
      n += e[k + m] - e[k];
      k += m + fft;
    }
    const score = n > 0 ? Math.hypot(x, y) / n : 0;
    if (score > best) {
      best = score;
      start = s;
      cfo = Math.atan2(y, x) / fft;
    }
  }
  if (best < 0.12) throw Error('The receiver could not synchronize to the slot prefixes.');
  return { start, cfo };
}
function equalize(iq, p) {
  const { fft, cp, tones, reference, sampleRate } = p;
  const { start, cfo } = acquire(iq, p);
  let pos = start;
  const centers = [];
  const grid = cp.map((size) => {
    centers.push(pos + size + fft / 2);
    const row = transform(iq, pos + size, fft, cfo);
    pos += size + fft;
    return tones.map((k) => row[k]);
  });
  const h = pilots.map((l, i) => reference[i].map((s, k) => ratio(grid[l][2 * k], s)));
  let x = 0,
    y = 0,
    a = 0,
    b = 0;
  for (let k = 0; k < h[0].length; k++) {
    const [u, v] = h[0][k],
      [w, t] = h[1][k];
    x += u * w + v * t;
    y += u * t - v * w;
    a += u * u + v * v;
    b += w * w + t * t;
  }
  if (!(Math.hypot(x, y) > 0.2 * Math.sqrt(a * b))) throw Error('DM-RS failed. Check cell ID and slot.');
  const drift = Math.atan2(y, x) / (centers[pilots[1]] - centers[pilots[0]]);
  const response = tones.map((_, k) => {
    const i = k >> 1,
      j = Math.min(i + (k % 2), h[0].length - 1);
    let r = 0,
      s = 0;
    for (let t = 0; t < 2; t++) {
      const angle = drift * (centers[pilots[t]] - centers[pilots[0]]);
      const c = Math.cos(angle),
        d = Math.sin(angle);
      for (const index of [i, j]) {
        const [u, v] = h[t][index];
        r += u * c + v * d;
        s += v * c - u * d;
      }
    }
    return [r / 4, s / 4];
  });
  const points = [];
  let energy = 0;
  for (let l = 0; l < 14; l++) {
    if (pilots.includes(l)) continue;
    const theta = drift * (centers[l] - centers[pilots[0]]);
    const c = Math.cos(theta),
      s = Math.sin(theta);
    for (let k = 0; k < tones.length; k++) {
      const [u, v] = ratio(grid[l][k], response[k]);
      points.push([u * c + v * s, v * c - u * s]);
      energy += u * u + v * v;
    }
  }
  if (!(energy > points.length * 1e-8 && Number.isFinite(energy)))
    throw Error('No usable data in this grant.');
  return { start, offset: ((cfo + drift) * sampleRate) / (2 * Math.PI), points, response };
}

function demodulate(iq, p) {
  const { start, offset, points, response } = equalize(iq, p);
  const { t, scramble, prbs } = p;
  const values = amplitudes(t.qm);
  const llr = new Float32Array(t.G);
  let squared = 0,
    power = 0;
  // Max-log bit metrics. Scale reliability by the estimated channel power.
  const norm = response.reduce((sum, [x, y]) => sum + x * x + y * y, 0) / response.length;
  for (let i = 0; i < points.length; i++) {
    const [h, g] = response[i % response.length],
      weight = (h * h + g * g) / norm;
    for (let lane = 0; lane < 2; lane++) {
      const received = points[i][lane];
      for (let b = 0; b < t.qm / 2; b++) {
        let zero = Infinity,
          one = Infinity;
        for (let l = 0; l < values.length; l++) {
          const dist = (received - values[l]) ** 2;
          if ((l >> b) & 1) one = Math.min(one, dist);
          else zero = Math.min(zero, dist);
        }
        const idx = i * t.qm + 2 * b + lane;
        llr[idx] = (scramble[idx] ? -1 : 1) * weight * (one - zero);
      }
      let ideal = values[0];
      for (const v of values) if (Math.abs(received - v) < Math.abs(received - ideal)) ideal = v;
      squared += (ideal - received) ** 2;
      power += ideal ** 2;
    }
  }
  const { valid, bits, iterations, converged } = recover(llr, t);
  const payload = new Uint8Array(t.A / 8);
  for (let i = 0; i < bits.length; i++) payload[i >> 3] |= bits[i] << (7 - (i % 8));
  return {
    valid,
    bits,
    iterations,
    converged,
    start,
    offset,
    evm: 100 * Math.sqrt(squared / power),
    constellation: points.slice(0, 4096),
    payload: valid ? payload : null,
    prbs,
    modulation: 2 ** t.qm,
    baseGraph: t.bg,
    lifting: t.z,
    segments: t.C,
    tbs: t.A,
  };
}

export function runLink(settings, capture) {
  const cfg = { ...linkDefaults, ...settings },
    p = profile(cfg);
  const sampleRate = p.sampleRate;
  if (capture?.sampleRate != null && capture.sampleRate !== sampleRate)
    throw Error('Capture rate differs. Expected ' + sampleRate / 1e6 + ' MS/s.');
  const blocks = capture ? 1 : integer(cfg.blocks, 1, 16, 'Transport blocks');
  let first,
    blockErrors = 0,
    bitErrors = 0,
    compared = 0;
  for (let i = 0; i < blocks; i++) {
    const wave = capture ? null : modulate(p, makePayload(cfg, p.t, i));
    const rx = capture
      ? capture.samples
      : channel(wave, { ...cfg, seed: ((cfg.seed - 1 + i) % 0xffffffff) + 1 });
    let measurement, failure;
    try {
      measurement = demodulate(rx, p);
      if (wave) {
        for (let k = 0; k < p.t.A; k++) bitErrors += wave.bits[k] ^ measurement.bits[k];
        compared += p.t.A;
      }
      delete measurement.bits;
    } catch (e) {
      failure = e.message;
    }
    if (!measurement?.valid) blockErrors++;
    first ??= { tx: wave?.samples ?? null, rx, sampleRate, measurement, failure };
  }
  first.statistics = {
    blocks,
    blockErrors,
    bler: blockErrors / blocks,
    bits: compared,
    bitErrors: compared ? bitErrors : null,
    ber: compared ? bitErrors / compared : null,
  };
  return first;
}
