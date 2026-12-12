import { check, tau, harmonic } from './physics-rf.mjs';

const vec = (n) => new Float64Array(n);
const speed = 299792458;
const mu0 = 4 * Math.PI * 1e-7;
const eps0 = 1 / (mu0 * speed ** 2);

// Solve div(epsilon grad V) = 0 on the right half of the cross-section.
// Face conductances integrate each dielectric separately across the interface.
// Outer truncation and the symmetry plane have zero normal displacement.
function field(x, y, edge, surface, er) {
  const nx = x.length,
    ny = y.length,
    n = nx * ny;
  const right = vec(n),
    up = vec(n),
    v = vec(n);
  for (let j = 0; j < ny; j++) {
    const below = j ? y[j] - y[j - 1] : 0,
      above = j < ny - 1 ? y[j + 1] - y[j] : 0;
    for (let i = 0; i < nx; i++) {
      const k = i + j * nx;
      if (j === surface && i <= edge) v[k] = 1;
      const left = i ? x[i] - x[i - 1] : 0,
        next = i < nx - 1 ? x[i + 1] - x[i] : 0;
      if (next) right[k] = (0.5 * (below * (j <= surface ? er : 1) + above * (j < surface ? er : 1))) / next;
      if (above) up[k] = (0.5 * (left + next) * (j < surface ? er : 1)) / above;
    }
  }
  const omega = 1.95;
  let delta = 1;
  for (let iter = 0; iter < 3600 && delta > 2e-8; iter++) {
    delta = 0;
    for (let j = 1; j < ny; j++) {
      for (let i = j === surface ? edge + 1 : 0; i < nx; i++) {
        const k = j * nx + i,
          r = right[k],
          l = i ? right[k - 1] : 0,
          u = up[k],
          d = up[k - nx];
        const average =
          ((r ? r * v[k + 1] : 0) + l * v[k - 1] + (u ? u * v[k + nx] : 0) + d * v[k - nx]) / (r + l + u + d);
        const diff = average - v[k];
        delta = Math.max(delta, Math.abs(diff));
        v[k] += omega * diff;
      }
    }
  }
  if (!(delta <= 2e-8)) throw Error('The field solution did not converge. Check the stack-up geometry.');
  let energy = 0;
  for (let k = 0; k < n; k++) {
    if (right[k]) energy += right[k] * (v[k] - v[k + 1]) ** 2;
    if (up[k]) energy += up[k] * (v[k] - v[k + nx]) ** 2;
  }
  return { cap: 2 * eps0 * energy, v };
}

export function microstrip(c) {
  const freq = check(c.freq, 0.01, 1e5, 'Frequency (MHz)') * 1e6;
  const width = check(c.width, 0.005, 100, 'Width (mm)') * 0.001;
  const height = check(c.height, 0.005, 20, 'Dielectric height (mm)') * 0.001;
  const length = check(c.length, 0.001, 10000, 'Length (mm)') * 0.001;
  const er = check(c.er, 1, 25, 'Permittivity');
  const tangent = check(c.tangent, 0, 0.2, 'Loss tangent');
  const copper = check(c.copper, 1, 250, 'Thickness (µm)') * 1e-6;
  const half = check(width / height, 0.1, 10, 'Width / height') / 2;
  const edge = Math.max(3, Math.ceil(Math.sqrt(half) * 9), Math.ceil(half * 9));
  const surface = 14;
  // Refine near both sides of the metal edge. Coordinates in substrate heights.
  const x = Array.from({ length: edge + 1 }, (_, i) => half * (1 - (1 - i / edge) ** 1.35));
  const y = Array.from({ length: surface + 1 }, (_, i) => 1 - (1 - i / surface) ** 1.4);
  for (let i = 1; i <= 38; i++) {
    const t = i / 38;
    x.push(half + 10 * t * t);
    y.push(1 + 10 * t * t);
  }
  const { cap, v } = field(x, y, edge, surface, er);
  const empty = er === 1 ? cap : field(x, y, edge, surface, 1).cap;
  const ind = 1 / (empty * speed ** 2),
    eff = cap / empty;
  const impedance = Math.sqrt(ind / cap),
    delay = length * Math.sqrt(ind * cap);
  const resistivity = 1.724e-8;
  const fraction = er === 1 ? 1 : ((er / eff) * (eff - 1)) / (er - 1);
  const dc = (resistivity * length) / (width * copper);
  const skin = Math.sqrt(resistivity / (Math.PI * mu0 * freq));
  const loss = (f) => {
    const skinDepth = skin * Math.sqrt(freq / f);
    const rac = (dc * copper) / (-skinDepth * Math.expm1(-copper / skinDepth));
    const beta = tau * f * delay;
    return { attenuation: rac / (2 * impedance) + (beta * tangent * fraction) / 2, rac, beta };
  };
  const { attenuation, rac, beta } = loss(freq);
  // Analytic symmetric line S matrix referred to 50 ohms. Use exp(-gamma l)
  // so very long lossy lines cannot overflow hyperbolic functions.
  const rho = (impedance - 50) / (impedance + 50);
  const sweep = Array.from({ length: 101 }, (_, i) => {
    const f = freq * (0.5 + i * 0.01);
    const { attenuation: a, beta: b } = loss(f);
    const tr = Math.exp(-a) * Math.cos(b),
      ti = -Math.exp(-a) * Math.sin(b);
    const re = tr * tr - ti * ti,
      im = 2 * tr * ti;
    const dr = 1 - rho * rho * re,
      di = -rho * rho * im,
      den = dr * dr + di * di;
    const div = (p, q) => [(p * dr + q * di) / den, (q * dr - p * di) / den];
    const r = div(rho * (1 - re), -rho * im),
      t = div((1 - rho * rho) * tr, (1 - rho * rho) * ti);
    return [f, ...r, ...t, ...t, ...r];
  });
  return {
    x,
    y,
    v,
    surface,
    edge,
    impedance,
    eff,
    delay,
    ind: ind * length,
    cap: cap * length,
    dc,
    rac,
    skin,
    degrees: (360 * beta) / tau,
    loss: (20 * attenuation) / Math.LN10,
    sweep,
  };
}

export function touchstone(result) {
  return (
    '! Microstrip sections, quasi-TEM, frequency-independent real Zc, estimated conductor and dielectric loss\n# Hz S RI R 50\n' +
    result.sweep.map((row) => row.join(' ')).join('\n') +
    '\n'
  );
}

// Insulated edges, uniform heat transfer from both faces. Cell-centered
// finite volumes diagonalized by the orthonormal discrete cosine transform.
// The input patch is centered and fractional area weights capture small parts.
function modes(n, span, patch) {
  const d = span / n;
  const weights = Array.from({ length: n }, (_, i) => {
    const center = (i + 0.5 - n / 2) * d;
    return Math.max(0, Math.min(center + d / 2, patch / 2) - Math.max(center - d / 2, -patch / 2)) / patch;
  });
  return Array.from({ length: n }, (_, k) => {
    const vector = weights.map(
      (_, i) => Math.sqrt((k ? 2 : 1) / n) * Math.cos((Math.PI * k * (i + 0.5)) / n),
    );
    const amplitude = weights.reduce((sum, w, i) => sum + w * vector[i], 0);
    return { vector, amplitude, lambda: 4 * Math.sin((0.5 * Math.PI * k) / n) ** 2 };
  });
}
export function thermal(c) {
  const w = check(c.boardW, 1, 1000, 'Board width (mm)') * 0.001;
  const h = check(c.boardH, 1, 1000, 'Board height (mm)') * 0.001;
  const t = check(c.boardT, 0.05, 30, 'Board thickness (mm)') * 0.001;
  const patch = check(c.patch, 0.1, Math.min(c.boardW, c.boardH), 'Source side (mm)') * 0.001;
  const ambient = check(c.ambient, -100, 300, 'Ambient (°C)');
  const limit = check(c.limit, -100, 500, 'Limit (°C)');
  const k = check(c.conductivity, 0.05, 500, 'Conductivity');
  const convection = check(c.convection, 0.1, 10000, 'Heat transfer');
  const capacity = check(c.capacity, 0.1, 10, 'Volumetric heat capacity') * 1e6;
  const junction = check(c.junction, 0, 5000, 'Junction-to-board resistance');
  const time = check(c.time, 0.001, 1e7, 'Time (s)');
  const power = c.heater === 'load' ? harmonic(c).dissipation : check(c.power, 0, 1e4, 'Power (W)');
  const nx = 52,
    ny = 36,
    dx = w / nx,
    dy = h / ny,
    cellMass = capacity * dx * dy * t;
  const mx = modes(nx, w, patch),
    my = modes(ny, h, patch);
  const map = vec(nx * ny).fill(ambient);
  const warmup = Array.from({ length: 121 }, (_, i) => [
    time * (i / 120) ** 2,
    ambient,
    ambient + junction * power,
  ]);
  let resistance = junction;
  for (const a of mx) {
    for (const b of my) {
      const conductance = 2 * convection * dx * dy + k * t * ((a.lambda * dy) / dx + (b.lambda * dx) / dy);
      const tau = cellMass / conductance;
      const source = a.amplitude * b.amplitude;
      resistance += (source * source) / conductance;
      const gain = (power * source) / conductance;
      for (const point of warmup) {
        const rise = -gain * source * Math.expm1(-point[0] / tau);
        point[1] += rise;
        point[2] += rise;
      }
      const end = -gain * Math.expm1(-time / tau);
      for (let j = 0; j < ny; j++) {
        const factor = end * b.vector[j];
        for (let i = 0; i < nx; i++) map[j * nx + i] += factor * a.vector[i];
      }
    }
  }
  return {
    map,
    nx,
    ny,
    warmup,
    power,
    resistance,
    steady: ambient + power * resistance,
    maxPower: Math.max(0, (limit - ambient) / resistance),
    boardPeak: Math.max(...map),
    temperature: warmup.at(-1)[2],
  };
}

// Bracket the target over the solver's valid aspect ratios. Stop at a
// numerical tolerance well below the field discretization error.
export function matchWidth(c, target = 50) {
  check(target, 1, 1e3, 'Target impedance');
  const h = check(c.height, 0.005, 20, 'Dielectric height (mm)');
  let a = Math.max(0.005, 0.100001 * h),
    b = Math.min(100, 9.99999 * h);
  let best;
  for (let k = 0; k < 15; k++) {
    const width = +Math.sqrt(a * b).toPrecision(6);
    const result = microstrip({ ...c, width });
    const error = result.impedance - target;
    if (!best || Math.abs(error) < Math.abs(best.result.impedance - target)) best = { width, result };
    if (Math.abs(error) < 0.01) return best;
    if (error > 0) a = width;
    else b = width;
  }
  if (Math.abs(best.result.impedance - target) > 0.1)
    throw Error('Target outside the supported geometry. Check substrate height and permittivity.');
  return best;
}
