// Complex numbers are [real, imaginary]. Two-port matrices are in column order
// S11, S21, S12, S22, normalized to real reference impedances.
const zero = [0, 0],
  one = [1, 0];
const add = ([a, b], [c, d]) => [a + c, b + d];
const sub = ([a, b], [c, d]) => [a - c, b - d];
const mul = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c];
const scale = ([a, b], k) => [a * k, b * k];
const div = ([a, b], [c, d]) => {
  const den = c * c + d * d;
  if (!den) throw new RangeError('Singular network. Check fixture inversion or reflections.');
  return [(a * c + b * d) / den, (b * c - a * d) / den];
};
const polar = (r, t) => [r * Math.cos(t), r * Math.sin(t)];
const mag = ([a, b]) => Math.hypot(a, b);
const det = (s) => sub(mul(s[0], s[3]), mul(s[1], s[2]));
const phase = ([a, b]) => Math.atan2(b, a);
const tau = 2 * Math.PI;
const requireValue = (ok, message) => {
  if (!ok) throw new RangeError(message);
};
export const db = (z) => 20 * Math.log10(mag(z));
export const maxFile = 600000;
export const defaults = {
  z0: 50,
  start: 1200,
  stop: 3700,
  marker: 2450,
  count: 401,
  stages: [
    { type: 'line', value: 42, ohms: 60, velocity: 0.72, loss: 0.7 },
    { type: 'L', value: 3.3 },
    { type: 'C', value: 1.28 },
    { type: 'L', value: 3.3 },
  ],
};
export function networkCenter(config = {}) {
  return (config.marker ?? defaults.marker) * 1e6;
}

// Touchstone v1 and v2 full S-parameters. Reject ambiguous blocks, truncated
// rows and noise data rather than misidentifying them as network parameters.
export function parseTouchstone(name, data) {
  requireValue(
    typeof name === 'string' && name.length <= 512,
    'Choose a Touchstone filename under 512 characters.',
  );
  const n = Number(/\.s(\d+)p$/i.exec(name)?.[1]);
  requireValue(n >= 1 && n <= 32, 'Choose a .s1p through .s32p file.');
  requireValue(typeof data === 'string' && data.length <= maxFile, 'Touchstone limit is 600 kB per file.');
  let unit = 1e9,
    format = 'MA',
    z0 = 50,
    options = false;
  let version2 = false,
    portCount = false,
    frequencyCount = null,
    order = null,
    network = false,
    end = false;
  const tokens = [],
    units = { HZ: 1, KHZ: 1e3, MHZ: 1e6, GHZ: 1e9 };
  for (const raw of data.split(/[\r\n]/)) {
    const line = raw.split('!')[0].trim().toUpperCase();
    if (!line) continue;
    requireValue(!end, 'Unexpected data after [End].');
    if (line.startsWith('[')) {
      const match = /^\[([^\]]+)\]\s*(.*)$/.exec(line);
      requireValue(match, 'Malformed Touchstone keyword.');
      const [, word, arg] = match;
      if (word === 'VERSION') {
        requireValue(
          !version2 && !tokens.length && !options && ['2.0', '2.1'].includes(arg),
          'Expected Touchstone 2.0 or 2.1.',
        );
        version2 = true;
        continue;
      }
      requireValue(version2 && options, 'Expected a Touchstone version and options line.');
      if (word === 'END') {
        end = true;
        continue;
      }
      requireValue(!network, 'Only full S network data are supported. Remove other sections.');
      switch (word) {
        case 'NUMBER OF PORTS':
          requireValue(Number(arg) === n, 'Port count differs from the filename.');
          portCount = true;
          break;
        case 'NUMBER OF FREQUENCIES':
          frequencyCount = Number(arg);
          break;
        case 'NUMBER OF NOISE FREQUENCIES':
          requireValue(Number(arg) === 0, 'Noise data are unsupported.');
          break;
        case 'TWO-PORT DATA ORDER':
          requireValue(n === 2 && ['21_12', '12_21'].includes(arg), 'Invalid two-port order.');
          order = arg;
          break;
        case 'REFERENCE': {
          const values = arg.split(/\s+/).map(Number);
          requireValue(
            values.length === n && values.every((x) => Number.isFinite(x) && x > 0 && x === values[0]),
            'Use one real reference impedance across all ports on one line.',
          );
          z0 = values[0];
          break;
        }
        case 'MATRIX FORMAT':
          requireValue(arg === 'FULL', 'Only full S matrices are supported.');
          break;
        case 'NETWORK DATA':
          network = true;
          break;
        default:
          throw new Error('Unsupported Touchstone keyword.');
      }
    } else if (line.startsWith('#')) {
      requireValue(!options && !tokens.length, 'Duplicate or misplaced options line.');
      options = true;
      const match = /^#\s*(?:(HZ|KHZ|MHZ|GHZ)\s*)?(?:S\s*)?(?:(MA|DB|RI)\s*)?(?:R\s+([0-9.E+-]+))?$/.exec(
        line,
      );
      requireValue(match, 'Use Touchstone full S data, RI, MA or DB and a single real reference.');
      unit = units[match[1]] ?? unit;
      format = match[2] ?? format;
      z0 = Number(match[3] ?? z0);
      requireValue(Number.isFinite(z0) && z0 > 0, 'Reference impedance must be positive.');
    } else {
      requireValue(!version2 || network, 'Expected [Network Data] before samples.');
      for (const x of line.split(/\s+/)) {
        const v = Number(x.replace('D', 'E'));
        requireValue(Number.isFinite(v) && /^[0-9.+ED-]+$/.test(x), 'Expected numeric Touchstone data.');
        tokens.push(v);
      }
    }
  }
  const stride = 1 + 2 * n * n;
  requireValue(
    tokens.length > 0 && tokens.length % stride === 0,
    'Incomplete network data or unsupported noise block.',
  );
  if (version2)
    requireValue(
      portCount && frequencyCount === tokens.length / stride && (n !== 2 || order) && network && end,
      'Check port count, frequency count, two-port data order and [End].',
    );
  const rows = [];
  for (let k = 0; k < tokens.length; k += stride) {
    const hz = tokens[k] * unit;
    requireValue(
      hz >= 0 && hz > (rows.at(-1)?.hz ?? -1) && Number.isFinite(hz),
      'Frequencies must be finite and strictly increasing.',
    );
    const s = [];
    for (let i = 1; i < stride; i += 2) {
      const a = tokens[k + i],
        b = tokens[k + i + 1];
      requireValue(format !== 'MA' || a >= 0, 'Negative magnitude in MA data.');
      const z = format === 'RI' ? [a, b] : polar(format === 'DB' ? 10 ** (a / 20) : a, (b * Math.PI) / 180);
      requireValue(z.every(Number.isFinite), 'S-parameter out of range.');
      s.push(z);
    }
    if (order === '12_21') [s[1], s[2]] = [s[2], s[1]];
    rows.push({ hz, s });
  }
  return { n, z0, rows };
}

function sampled(stage) {
  const { n, rows, z0 } = parseTouchstone(stage.name, stage.data);
  const a = stage.input ?? 1,
    b = stage.output ?? 2;
  const valid = (k) => Number.isInteger(k) && k >= 1 && k <= n;
  requireValue(valid(a) && (n === 1 || (valid(b) && a !== b)), 'Select distinct input and output ports.');
  const indices =
    n < 3
      ? n === 1
        ? [0]
        : a === 1
          ? [0, 1, 2, 3]
          : [3, 2, 1, 0]
      : [a - 1, b - 1].flatMap((col) => [a - 1, b - 1].map((row) => n * row + col));
  return {
    z0,
    at(hz) {
      const tol = 1e-12 * Math.max(hz, 1);
      requireValue(
        hz >= rows[0].hz - tol && hz <= rows.at(-1).hz + tol,
        'Frequency outside Touchstone data. Narrow the span or use the shared range.',
      );
      let lo = 0,
        hi = rows.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (rows[mid].hz <= hz) lo = mid;
        else hi = mid;
      }
      const l = rows[lo],
        r = rows[hi];
      const t = lo === hi ? 0 : Math.min(1, Math.max(0, (hz - l.hz) / (r.hz - l.hz)));
      return indices.map((i) => add(scale(l.s[i], 1 - t), scale(r.s[i], t)));
    },
  };
}

// Redheffer star product avoids divisions by S21 in stopbands and allows
// an arbitrary final one-port load. Higher ports terminate in their native Z0.
export function cascade(a, b) {
  requireValue(a.length === 4, 'A one-port load must be last in the chain.');
  const factor = div(one, sub(one, mul(a[3], b[0])));
  const s11 = add(a[0], mul(mul(a[2], a[1]), mul(b[0], factor)));
  if (b.length === 1) return [s11];
  return [
    s11,
    mul(mul(a[1], b[1]), factor),
    mul(mul(a[2], b[2]), factor),
    add(b[3], mul(mul(b[1], b[2]), mul(a[3], factor))),
  ];
}
function adapter(from, to) {
  const r = (to - from) / (from + to),
    t = [(2 * Math.sqrt(from * to)) / (from + to), 0];
  return [[r, 0], t, t, [-r, 0]];
}
function inverse(s) {
  requireValue(
    s.length === 4 && mag(s[1]) > 1e-12 && mag(s[2]) > 1e-12 && mag(det(s)) > 1e-12,
    'Cannot de-embed a load or singular fixture.',
  );
  return [s[0], scale(s[2], -1), scale(s[1], -1), s[3]].map((z) => div(z, det(s)));
}

function compile(stage, z0) {
  requireValue(
    stage &&
      typeof stage === 'object' &&
      typeof (stage.shunt ?? false) === 'boolean' &&
      typeof (stage.inverse ?? false) === 'boolean',
    'Invalid network stage.',
  );
  const { type, value: v, ohms, velocity, loss } = stage;
  const positive = (x) => Number.isFinite(x) && x > 0;
  let compute;
  if (type === 'file') {
    const file = sampled(stage);
    compute = (hz) => {
      const s = file.at(hz);
      if (z0 === file.z0) return s;
      const a = cascade(adapter(z0, file.z0), s);
      return a.length === 1 ? a : cascade(a, adapter(file.z0, z0));
    };
  } else if (type === 'line') {
    requireValue(
      positive(v) &&
        positive(ohms) &&
        positive(velocity) &&
        velocity <= 1 &&
        Number.isFinite(loss) &&
        loss >= 0,
      'Line needs positive length, impedance, velocity factor ≤ 1 and nonnegative loss.',
    );
    compute = (hz) => {
      const t = polar(10 ** ((-loss * v) / 20000), (-tau * hz * v) / 1000 / 299792458 / velocity);
      return cascade(cascade(adapter(z0, ohms), [zero, t, t, zero]), adapter(ohms, z0));
    };
  } else if (type === 'pad') {
    requireValue(v >= 0 && Number.isFinite(v), 'Enter a nonnegative attenuation.');
    const t = [10 ** (-v / 20), 0];
    compute = () => [zero, t, t, zero];
  } else {
    requireValue(['R', 'C', 'L'].includes(type) && positive(v), 'Use positive component values.');
    const shunt = stage.shunt ?? type === 'C';
    compute = (hz) => {
      let p;
      if (type === 'R') p = [shunt ? z0 / v : v / z0, 0];
      if (type === 'L') {
        const x = (tau * hz * v * 1e-9) / z0;
        p = [0, shunt ? -1 / x : x];
      }
      if (type === 'C') {
        const b = tau * hz * v * 1e-12 * z0;
        p = [0, shunt ? b : -1 / b];
      }
      if (!p.every(Number.isFinite)) {
        const r = [shunt ? -1 : 1, 0];
        return [r, zero, zero, r];
      }
      const d = add([2, 0], p),
        t = div([2, 0], d),
        r = scale(div(p, d), shunt ? -1 : 1);
      return [r, t, t, r];
    };
  }
  return stage.inverse ? (hz) => inverse(compute(hz)) : compute;
}

export function networkAt({ stages = defaults.stages, z0 = 50 } = {}) {
  requireValue(Number.isFinite(z0) && z0 > 0, 'Reference impedance must be positive.');
  requireValue(Array.isArray(stages) && stages.length <= 24, 'Use up to 24 stages.');
  requireValue(
    stages.reduce((n, s) => n + (s?.type === 'file' ? s.data?.length : 0), 0) <= 1200000,
    'Combined Touchstone limit is 1.2 MB.',
  );
  const chain = stages.map((stage) => compile(stage, z0));
  return (hz) => {
    requireValue(Number.isFinite(hz) && hz >= 0, 'Frequency must be nonnegative.');
    const s = chain.reduce((s, f) => cascade(s, f(hz)), [zero, one, one, zero]);
    requireValue(
      s.every((z) => z.every(Number.isFinite)),
      'Response overflow. Check component or fixture values.',
    );
    return s;
  };
}

export function networkResponse(config, frequenciesHz) {
  const at = networkAt(config);
  return Array.from(frequenciesHz, (hz) => {
    const s = at(hz);
    requireValue(s.length === 4, 'Choose a two-port chain to obtain S21.');
    return s[1];
  });
}

export function measure(s, z0 = 50) {
  const gamma = mag(s[0]);
  const z = mag(sub(one, s[0])) === 0 ? null : scale(div(add(one, s[0]), sub(one, s[0])), z0);
  const out = {
    z,
    vswr: gamma > 1 + 1e-12 ? null : gamma >= 1 - 1e-12 ? Infinity : (1 + gamma) / (1 - gamma),
    rl: -db(s[0]),
  };
  if (s.length === 4) {
    out.il = -db(s[1]);
    out.delta = mag(det(s));
    const denominator = 2 * mag(s[1]) * mag(s[2]);
    out.k = denominator ? (1 - gamma ** 2 - mag(s[3]) ** 2 + out.delta ** 2) / denominator : null;
  }
  return out;
}

// Adjacent phase steps must be smaller than π for unambiguous group delay.
export function sweepNetwork(config = {}) {
  const { start, stop, count, marker } = { ...defaults, ...config };
  requireValue(Number.isFinite(marker), 'Marker must be numeric.');
  requireValue(
    Number.isFinite(start) && Number.isFinite(stop) && start >= 0 && stop >= start,
    'Use 0 ≤ start ≤ stop in MHz.',
  );
  requireValue(Number.isInteger(count) && count >= 2 && count <= 4001, 'Use 2–4001 points.');
  const at = networkAt(config),
    size = start === stop ? 1 : count;
  const rows = Array.from({ length: size }, (_, i) => {
    const hz = (start + ((stop - start) * i) / Math.max(1, size - 1)) * 1e6;
    const s = at(hz);
    return { hz, s, ...measure(s, config.z0) };
  });
  const slope = (a, b) => {
    if (!a || !b || !a.s[1] || !mag(a.s[1]) || !mag(b.s[1])) return null;
    return (-phase(div(b.s[1], a.s[1])) / tau / (b.hz - a.hz)) * 1e9;
  };
  return rows.map((row, i) => {
    const before = slope(rows[i - 1], row),
      after = slope(row, rows[i + 1]);
    return { ...row, delay: before == null || after == null ? (before ?? after) : (before + after) / 2 };
  });
}

export function exportTouchstone(rows, z0 = 50) {
  return ['# Hz S RI R ' + z0, ...rows.map(({ hz, s }) => [hz, ...s.flat()].join(' '))].join('\n') + '\n';
}

// Synthesize a lossless L-section at one frequency. Work in the impedance
// plane below Z0 and the admittance plane above it. Assumes matched output.
export function matchInput({ z, hz }, z0 = 50) {
  requireValue(
    z && z[0] > 0 && hz > 0,
    'Choose a positive frequency and a passive input with finite resistance.',
  );
  const [r, x] = z,
    w = tau * hz;
  const series = (X) =>
    X > 0
      ? { type: 'L', value: (X / w) * 1e9, shunt: false }
      : { type: 'C', value: (-1 / (X * w)) * 1e12, shunt: false };
  const shunt = (B) =>
    B > 0
      ? { type: 'C', value: (B / w) * 1e12, shunt: true }
      : { type: 'L', value: (-1 / (B * w)) * 1e9, shunt: true };
  if (Math.abs(r - z0) < 1e-10 * z0) return Math.abs(x) < 1e-10 * z0 ? [] : [series(-x)];
  if (r < z0) {
    const target = Math.sign(x || 1) * Math.sqrt(r * (z0 - r));
    const result = [shunt(target / (r * z0))];
    if (Math.abs(target - x) > 1e-10 * z0) result.push(series(target - x));
    return result;
  }
  const g = r / (r * r + x * x),
    b = -x / (r * r + x * x);
  const target = Math.sign(b || 1) * Math.sqrt(g / z0 - g * g);
  return [series((target * z0) / g), shunt(target - b)];
}
