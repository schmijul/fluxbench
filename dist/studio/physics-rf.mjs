import { spectrum } from './signal-instruments.mjs';
import { defaults as modemDefaults, simulate } from './ofdm.mjs';

export const tau = 2 * Math.PI;
export function check(value, lo, hi, label) {
  if (!Number.isFinite(value) || value < lo || value > hi)
    throw Error(label + ' must be between ' + lo + ' and ' + hi + '.');
  return value;
}
const vec = (n) => new Float64Array(n);
function solve(matrix, rhs) {
  const n = rhs.length;
  for (let h = 0; h < n; h++) {
    let pivot = h;
    for (let i = h + 1; i < n; i++) if (Math.abs(matrix[i][h]) > Math.abs(matrix[pivot][h])) pivot = i;
    if (Math.abs(matrix[pivot][h]) < 1e-14) throw Error('Ill-conditioned harmonic system.');
    [matrix[h], matrix[pivot]] = [matrix[pivot], matrix[h]];
    [rhs[h], rhs[pivot]] = [rhs[pivot], rhs[h]];
    for (let i = h + 1; i < n; i++) {
      const k = matrix[i][h] / matrix[h][h];
      for (let j = h; j < n; j++) matrix[i][j] -= k * matrix[h][j];
      rhs[i] -= k * rhs[h];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) rhs[i] -= matrix[i][j] * rhs[j];
    rhs[i] /= matrix[i][i];
  }
  return rhs;
}
function stage(c) {
  const freq = check(c.freq, 0.01, 100000, 'Carrier (MHz)') * 1e6;
  const rs = check(c.rs, 1, 1e5, 'Source resistance');
  const rl = check(c.rl, 1, 1e5, 'Load resistance');
  const peak = check(c.peak, 0.0001, 100, 'Source peak voltage');
  const g3 = check(c.g3, 0, 5000, 'Cubic coefficient') * 1e-3;
  const cap = check(c.cap, 0, 1e5, 'Capacitance') * 1e-12;
  return { freq, rs, rl, peak, g3, cap, g: 1 / rs + 1 / rl, b: freq * tau * cap };
}
function basis(h, angle) {
  const row = vec(h * 2 + 1);
  row[0] = 1;
  for (let n = 1; n <= h; n++) {
    row[2 * n - 1] = Math.cos(n * angle);
    row[2 * n] = Math.sin(n * angle);
  }
  return row;
}
function dot(row, x) {
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += row[i] * x[i];
  return sum;
}

// Project the instantaneous nonlinear KCL and its Jacobian onto a real Fourier
// basis. More than 4H points integrates the cubic times each test basis exactly.
export function harmonic(c) {
  const first = stage(c),
    { freq, rs, peak } = first;
  const nodes = [{ ...first, g2: check(c.g2, -500, 500, 'Quadratic coefficient') * 1e-3 }];
  const bridge = c.topology === 'pair' ? 1 / check(c.bridge, 1, 1e5, 'Coupling resistance') : 0;
  if (bridge)
    nodes.push({
      ...stage({ ...c, rl: c.rl2, g3: c.cubic2, cap: c.cap2 }),
      g2: check(c.quadratic2, -500, 500, 'Second quadratic coefficient') * 1e-3,
    });
  for (const { g2, g3, rl } of nodes)
    if (g2 * g2 > (3 * g3) / rl)
      throw Error('Use a smaller quadratic term to keep the load conductance nonnegative.');
  const h = check(c.order, 1, 15, 'Harmonic order');
  if (!Number.isInteger(h)) throw Error('Choose a whole number of harmonics.');
  const block = 2 * h + 1,
    n = nodes.length * block,
    m = 4 * h + 4;
  const basisRows = Array.from({ length: m }, (_, i) => basis(h, (tau * i) / m));
  function kcl(x, jacobian = false) {
    const f = vec(n),
      jac = jacobian ? Array.from({ length: n }, () => vec(n)) : null;
    f[1] = -peak / rs;
    // Each shunt has its own harmonics. The coupling resistor contributes
    // equal and opposite currents at every frequency, including DC.
    for (const [index, { g2, g3, rl, b }] of nodes.entries()) {
      const offset = index * block,
        vectors = x.subarray(offset, offset + block);
      for (let i = 1; i <= h; i++) {
        const a = offset + 2 * i - 1;
        f[a] += i * b * x[a + 1];
        f[a + 1] -= i * b * x[a];
        if (jac) {
          jac[a][a + 1] = i * b;
          jac[a + 1][a] = -i * b;
        }
      }
      const g = 1 / rl + (index === 0 ? 1 / rs : 0);
      for (const row of basisRows) {
        const v = dot(row, vectors),
          current = v * (g + v * (g2 + g3 * v)),
          derivative = g + v * (2 * g2 + 3 * g3 * v);
        for (let i = 0; i < block; i++) {
          const weight = (row[i] * (i === 0 ? 1 : 2)) / m;
          f[offset + i] += weight * current;
          if (jac)
            for (let j = 0; j < block; j++) jac[offset + i][offset + j] += weight * derivative * row[j];
        }
      }
      if (bridge)
        for (let i = 0; i < block; i++) {
          const a = offset + i,
            b = block - offset + i;
          f[a] += bridge * (x[a] - x[b]);
          if (jac) {
            jac[a][a] += bridge;
            jac[a][b] -= bridge;
          }
        }
    }
    return { f, jac, norm: Math.hypot(...f) };
  }
  let x = vec(n),
    iterations = 0,
    residual = Infinity;
  for (; iterations <= 38; iterations++) {
    const { f, jac, norm } = kcl(x, true);
    residual = norm;
    if (norm < (1e-10 * peak) / rs) break;
    const dx = solve(jac, f);
    let accepted = false;
    for (let step = 1; step > 1e-10; step *= 0.5) {
      const next = x.map((v, i) => v - step * dx[i]);
      if (kcl(next).norm < norm) {
        x = next;
        accepted = true;
        break;
      }
    }
    if (!accepted) break;
  }
  if (!(residual < (1e-10 * peak) / rs))
    throw Error('Harmonic balance did not converge. Reduce drive or nonlinearity.');
  const out = x.subarray(n - block);
  const fundamental = Math.hypot(out[1], out[2]);
  const harmonics = Array.from({ length: h + 1 }, (_, i) => {
    const a = i ? out[2 * i - 1] : out[0],
      q = i ? -out[2 * i] : 0,
      amp = Math.hypot(a, q);
    return {
      hz: i * freq,
      peak: amp,
      angle: i ? (Math.atan2(q, a) * 360) / tau : 0,
      relative: amp > 0 ? 20 * Math.log10(amp / fundamental) : null,
    };
  });
  // Unprojected KCL and source power are independent checks of truncation.
  const wave = [],
    firstNode = [],
    loads = nodes.map(() => 0);
  let mismatch = 0,
    bridgePower = 0,
    sourceLoss = 0;
  for (let i = 0; i < 256; i++) {
    const t = (tau * i) / 256,
      vs = peak * Math.cos(t),
      row = basis(h, t);
    const v1 = dot(row, x),
      v2 = dot(row, out);
    const input = (vs - v1) / rs,
      branch = (v1 - v2) * bridge;
    bridgePower += ((v1 - v2) * branch) / 256;
    sourceLoss += (input * input * rs) / 256;
    for (const [k, { rl, g2, g3, b }] of nodes.entries()) {
      const v = k ? v2 : v1,
        offset = k * block;
      let derivative = 0;
      for (let j = 1; j <= h; j++)
        derivative += j * (x[offset + 2 * j] * Math.cos(t * j) - x[offset + 2 * j - 1] * Math.sin(t * j));
      const load = v * (1 / rl + v * (g2 + v * g3));
      const error = (k ? branch : input - branch) - load - b * derivative;
      mismatch += error * error;
      loads[k] += (v * load) / 256;
    }
    firstNode.push(v1);
    wave.push([(1e9 * i) / (256 * freq), vs, v2]);
  }
  const dissipation = loads.reduce((s, v) => s + v, bridgePower);
  const sourcePower = (peak * (peak - x[1])) / (2 * rs);
  const balanceError = Math.abs(sourcePower - sourceLoss - dissipation);
  if (!Number.isFinite(balanceError) || balanceError > 1e-8 * Math.max(1e-8, sourcePower))
    throw Error('Harmonic solution failed the energy check.');
  return {
    harmonics,
    wave,
    firstNode,
    iterations,
    residual,
    dissipation,
    loads,
    bridgePower,
    sourceLoss,
    balanceError,
    dc: out[0],
    fundamental,
    truncation: (100 * Math.sqrt(mismatch / 128) * rs) / peak,
    thd: (100 * Math.hypot(...harmonics.slice(2).map((h) => h.peak))) / fundamental,
    p1: fundamental ** 2 / (2 * nodes.at(-1).rl),
    sourcePower,
  };
}

// One complex carrier. Cubic current contributes (3/4)g3 |V|² V at f0.
// Backward Euler with an implicit, monotone scalar amplitude equation per step.
export function envelope(c, signal = {}) {
  const { freq, rs, rl, peak, g3, g, b, cap } = stage(c);
  let fs, source, gain, reference, bandwidth, fft;
  if (c.excitation === 'ofdm') {
    const config = { ...modemDefaults, ...signal };
    if ((config.fft + config.cp) * (config.symbols + 2) > 65536)
      throw Error('Reduce the OFDM frame to at most 65,536 pairs.');
    const result = simulate(config);
    fs = result.config.sampleRate;
    fft = result.config.fft;
    bandwidth =
      ((2 * Math.max(...result.pilots.map(Math.abs), ...result.carriers.map(Math.abs)) + 1) * fs) / fft;
    reference = result.metrics;
    let rms = 0;
    for (const v of result.tx) rms += v * v;
    gain = peak / Math.sqrt((2 * rms) / result.tx.length);
    source = Float64Array.from(result.tx, (x) => x * gain);
  } else {
    const rate = check(c.beat, 0.00001, 1e4, 'Modulation (MHz)') * 1e6;
    const depth = check(c.depth, 0, 100, 'Depth (%)') / 100;
    fs = rate * 128;
    source = vec(2 * 512);
    for (let i = 0; i < 512; i++) source[2 * i] = peak * (1 + depth * Math.sin((tau * i) / 128));
  }
  if (fs > freq * 0.5)
    throw Error('Carrier must be at least twice the envelope sample rate. Reduce modulation or OFDM rate.');
  let prevI = 0,
    prevQ = 0,
    outEnergy = 0,
    gainR = 0,
    gainQ = 0,
    inEnergy = 0;
  const samples = [],
    k = cap * fs,
    u = 0.75 * g3;
  for (let n = 0; n < source.length; n += 2) {
    const a = source[n],
      z = source[n + 1];
    const m = n ? k : 0; // initial condition is the steady phasor of the first sample
    const i = a / rs + m * prevI,
      q = z / rs + m * prevQ;
    const p = i * i + q * q,
      d = g + m;
    let low = 0,
      high = p / (d * d + b * b);
    if (u > 0) {
      for (let j = 0; j < 52; j++) {
        const mid = 0.5 * (low + high);
        if (mid * ((d + u * mid) ** 2 + b * b) > p) high = mid;
        else low = mid;
      }
    }
    const real = d + u * high,
      den = real * real + b * b;
    prevI = (i * real + q * b) / den;
    prevQ = (q * real - i * b) / den;
    outEnergy += prevI ** 2 + prevQ ** 2;
    gainR += a * prevI + z * prevQ;
    gainQ += a * prevQ - z * prevI;
    inEnergy += a * a + z * z;
    samples.push([(n * 0.5e6) / fs, Math.hypot(a, z), Math.hypot(prevI, prevQ), prevI, prevQ]);
  }
  const real = gainR / inEnergy,
    imag = gainQ / inEnergy;
  const fitPower = inEnergy * (real * real + imag * imag);
  let residual = 0;
  for (let n = 0; n < samples.length; n++) {
    const a = source[2 * n],
      q = source[2 * n + 1];
    residual += (samples[n][3] - a * real + q * imag) ** 2 + (samples[n][4] - a * imag - q * real) ** 2;
  }
  // Preserve insertion loss by converting the output with the source scale.
  // The same noise sequence, SNR reference, payload and receiver are reused.
  let received = null,
    adjacent = null;
  if (reference) {
    const converted = new Float32Array(source.length);
    for (let n = 0; n < samples.length; n++) {
      converted[2 * n] = samples[n][3] / gain;
      converted[2 * n + 1] = samples[n][4] / gain;
    }
    received = simulate(signal, null, null, () => converted).metrics;
    // Do not report regrowth when either adjacent channel aliases.
    if (3 * bandwidth < fs && fft <= 4096) {
      const leakage = (iq) => {
        const bins = spectrum(iq, fft);
        let occupied = 0,
          neighbours = 0;
        for (let i = 0; i < fft; i++) {
          const offset = (Math.abs(i - fft / 2) * fs) / fft,
            p = 10 ** (bins[i] / 10);
          if (offset < bandwidth / 2) occupied += p;
          else if (offset < 1.5 * bandwidth) neighbours += p;
        }
        return 10 * Math.log10(neighbours / occupied);
      };
      adjacent = { bandwidth, input: leakage(source), output: leakage(converted) };
    }
  }
  return {
    samples,
    fs,
    real,
    imag,
    reference,
    received,
    adjacent,
    p1: outEnergy / (2 * rl * samples.length),
    gain: 20 * Math.log10(Math.hypot(real, imag)),
    distortion: 100 * Math.sqrt(residual / fitPower),
  };
}
