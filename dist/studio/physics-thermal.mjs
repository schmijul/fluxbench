import { check, harmonic } from './physics-rf.mjs';

const vec = (n) => new Float64Array(n);
function dot(a, b) {
  let v = 0;
  for (let i = 0; i < a.length; i++) v += a[i] * b[i];
  return v;
}

// Cell-centred, three-layer finite volumes. Interior links contribute equal
// and opposite fluxes. The nodes store temperature rise above ambient.
export function layered(c) {
  const w = check(c.boardW, 1, 1000, 'Board width') * 1e-3;
  const h = check(c.boardH, 1, 1000, 'Board height') * 1e-3;
  const core = check(c.boardT, 0.05, 30, 'Core thickness') * 1e-3;
  const copper = check(c.copper, 1, 250, 'Copper thickness') * 1e-6;
  const patch = check(c.patch, 0.1, Math.min(c.boardW / 3, c.boardH), 'Source width') * 1e-3;
  const ambient = check(c.ambient, -100, 300, 'Ambient');
  check(c.limit, -100, 500, 'Limit');
  const conductivity = check(c.coreK, 0.05, 500, 'Core conductivity');
  const convection = check(c.convection, 0.1, 10000, 'Heat transfer');
  const capacity = check(c.capacity, 0.1, 10, 'Core volumetric heat capacity') * 1e6;
  const junction = check(c.junction, 0, 5000, 'Junction-to-board resistance');
  const time = check(c.time, 0.001, 1e7, 'Time');
  const viaCount = check(c.viaCount, 0, 400, 'Via count');
  if (!Number.isInteger(viaCount)) throw Error('Use a whole number of thermal vias.');
  const viaArea = viaCount * Math.PI * (0.175 ** 2 - 0.15 ** 2) * 1e-6;
  if (viaCount * Math.PI * 0.175 ** 2 * 1e-6 > patch ** 2 / 2)
    throw Error('The thermal vias do not fit in the source patch.');
  const alpha = check(c.tcr, -10000, 10000, 'Temperature coefficient') * 1e-6;
  let powers;
  if (c.heater === 'load') {
    const hb = harmonic(c);
    if (hb.truncation > 1) throw Error('Increase harmonic order before using load power.');
    powers = [hb.loads[0] + hb.bridgePower / 2, (hb.loads[1] ?? 0) + hb.bridgePower / 2];
  } else powers = [check(c.power, 0, 1e4, 'First power'), check(c.secondPower, 0, 1e4, 'Second power')];
  const nx = 18,
    ny = 12,
    area = (w * h) / (nx * ny),
    dx = w / nx,
    dy = h / ny,
    slab = nx * ny,
    n = slab * 3;
  const masses = vec(n),
    diag = vec(n),
    rhs = vec(n),
    sink = convection * area;
  const origins = [],
    targets = [],
    conductance = [];
  function connect(a, b, g) {
    origins.push(a);
    targets.push(b);
    conductance.push(g);
    diag[a] += g;
    diag[b] += g;
  }
  const source = powers.map((p, j) => {
    // Constant-current resistance R(T)=R_amb(1+alpha*dT_j).
    // Eliminate T_j = T_patch + junction*P to solve the feedback exactly.
    const feedback = 1 - junction * p * alpha;
    if (feedback <= 0) throw Error('Unstable junction feedback. Reduce load current or thermal resistance.');
    const p0 = p / feedback;
    const overlap = (a, b, len) =>
      Math.max(0, Math.min(a + len, b + patch / 2) - Math.max(a, b - patch / 2)) / patch;
    const weights = [];
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const wt = overlap(x * dx, (w * (1 + j)) / 3, dx) * overlap(y * dy, h / 2, dy);
        if (wt <= 1e-14) continue;
        const k = x + y * nx;
        weights.push([k, wt]);
        rhs[k] += wt * p0;
        if (viaCount && !j) connect(k, k + 2 * slab, (385 * viaArea * wt) / core);
      }
    function temperature(v) {
      let value = 0;
      for (const [k, wt] of weights) value += wt * v[k];
      return value;
    }
    return { weights, p0, temperature };
  });
  const through = area / ((0.5 * copper) / 385 + (0.5 * core) / conductivity);
  for (let layer = 0; layer < 3; layer++) {
    const t = layer === 1 ? core : copper;
    const k = layer === 1 ? conductivity : 385;
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const j = layer * slab + y * nx + x;
        masses[j] = area * t * (layer === 1 ? capacity : 3.45e6);
        if (layer !== 1) diag[j] += sink;
        if (layer !== 2) connect(j, j + slab, through);
        if (x < nx - 1) connect(j, j + 1, (k * t * dy) / dx);
        if (y < ny - 1) connect(j, j + nx, (k * t * dx) / dy);
      }
  }
  const base = vec(n),
    direction = vec(n),
    res = vec(n),
    ap = vec(n);
  let iterations = 0,
    residual = 0;
  function product(x, out) {
    for (let i = 0; i < n; i++) out[i] = base[i] * x[i];
    for (let k = 0; k < origins.length; k++) {
      const a = origins[k],
        b = targets[k],
        g = conductance[k];
      out[a] -= g * x[b];
      out[b] -= g * x[a];
    }
    if (alpha)
      for (const { weights, p0, temperature } of source) {
        const load = p0 * alpha * temperature(x);
        for (const [k, wt] of weights) out[k] -= wt * load;
      }
  }
  // Jacobi-preconditioned conjugate gradients. The resistance feedback must
  // leave a positive definite operator or steady heat dissipation is unstable.
  function advance(previous, inverseDt) {
    const state = previous.slice();
    for (let i = 0; i < n; i++) base[i] = diag[i] + inverseDt * masses[i];
    product(state, ap);
    for (let i = 0; i < n; i++) {
      res[i] = rhs[i] + inverseDt * masses[i] * previous[i] - ap[i];
      direction[i] = res[i] / base[i];
    }
    let energy = dot(res, direction);
    const target = 1e-9 * Math.max(1, powers[0] + powers[1]);
    for (let it = 0; it < 500; it++) {
      const norm = Math.sqrt(dot(res, res));
      if (norm < target) {
        residual = Math.max(residual, norm);
        iterations += it;
        return state;
      }
      product(direction, ap);
      const d = dot(direction, ap);
      if (!(d > 0)) throw Error('Thermal runaway. Reduce source power or increase cooling.');
      const step = energy / d;
      let next = 0;
      for (let i = 0; i < n; i++) {
        state[i] += step * direction[i];
        res[i] -= step * ap[i];
        next += (res[i] * res[i]) / base[i];
      }
      for (let i = 0; i < n; i++) direction[i] = res[i] / base[i] + (next / energy) * direction[i];
      energy = next;
    }
    throw Error('Multilayer heat flow did not converge.');
  }
  function inspect(state) {
    const loads = source.map(({ p0, temperature }) => {
      const rise = temperature(state);
      const watts = p0 * (1 + alpha * rise);
      if (!Number.isFinite(watts) || watts < 0 || rise > 2500)
        throw Error('Outside the resistance model. Check thermal feedback.');
      return { watts, board: ambient + rise, junction: ambient + rise + watts * junction };
    });
    let extracted = 0;
    for (let i = 0; i < slab; i++) extracted += sink * (state[i] + state[i + slab * 2]);
    return {
      loads,
      extracted,
      power: loads[0].watts + loads[1].watts,
      peak: Math.max(...loads.map((p) => p.junction)),
    };
  }
  let state = vec(n);
  const steadyState = advance(state, 0);
  const equilibrium = inspect(steadyState);
  const balanceError = Math.abs(equilibrium.power - equilibrium.extracted);
  if (balanceError > 1e-6 * Math.max(1, equilibrium.power)) throw Error('Steady heat balance failed.');
  const warmup = [];
  let previousTime = 0,
    netEnergy = 0;
  for (let i = 0; i <= 72; i++) {
    const t = time * (i / 72) ** 3,
      dt = t - previousTime;
    if (dt) state = advance(state, 1 / dt);
    const result = inspect(state);
    netEnergy += (result.power - result.extracted) * dt;
    warmup.push([t, ...result.loads.map((p) => p.junction)]);
    previousTime = t;
  }
  const end = inspect(state);
  const map = state.slice(0, slab).map((v) => ambient + v);
  return {
    nx,
    ny,
    map,
    warmup,
    steady: equilibrium.peak,
    temperature: end.peak,
    loads: end.loads,
    steadyLoads: equilibrium.loads,
    steadyLayers: [0, 1, 2].map(
      (layer) =>
        ambient + steadyState.subarray(layer * slab, (layer + 1) * slab).reduce((a, b) => a + b, 0) / slab,
    ),
    boardPeak: Math.max(...map),
    power: end.power,
    steadyPower: equilibrium.power,
    balanceError,
    iterations,
    residual,
    energyError: Math.abs(netEnergy - dot(state, masses)),
  };
}
