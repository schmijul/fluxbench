import { stimulus } from './circuit-drive.mjs';
import { expandSubcircuits } from './circuit-hierarchy.mjs';
import { compileSketch, DEFAULT_SKETCH } from '../runtime.js';

// Named nets, SI units, conventional currents from a to b. Node 0 is reference.
// Voltage sources and inductors have branch variables in modified nodal analysis.
import {
  kinds,
  maxParts,
  previewParts,
  maxNetlistBytes,
  collapseModels,
  modelBlock,
  modelId,
  modelOptions,
  modelSign,
} from './circuit-models.mjs';
import { studies, study } from './circuit-study.mjs';
export { kinds };
const scales = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, u: 1e-6, µ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
export function parseValue(text) {
  if (!['string', 'number'].includes(typeof text)) throw Error('Expected a numeric component value.');
  const match = String(text)
    .trim()
    .match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(meg|[tgkmuµnpf])?$/i);
  const value = match ? Number(match[1]) * (scales[match[2]?.toLowerCase()] ?? 1) : NaN;
  if (!Number.isFinite(value)) throw Error('Enter a number or a SPICE value such as 4.7k, 220n or 1meg.');
  return value;
}
// ngspice treats GND as global ground. Keep this alias consistent in both engines.
const netName = (s) => (s.toLowerCase() === 'gnd' ? '0' : s.toLowerCase());
export function normalize(parts) {
  if (!Array.isArray(parts) || parts.length > maxParts) throw Error('Use up to ' + maxParts + ' components.');
  const names = new Set();
  return parts.map(({ id, a, b, c, d, value, x, y, vertical, model, sheet, kp, ac, emission, rs, cjo, m, tt, bv, ibv }) => {
    if (typeof id !== 'string' || !/^[RVILCDEQMOU][a-z0-9_]{0,15}$/i.test(id) || names.has(id.toUpperCase()))
      throw Error('Use unique R, C, L, V, I, D, Q, M, O, U or E names.');
    id = id.toUpperCase();
    names.add(id);
    if (model !== undefined && !modelOptions(id[0]).includes(model))
      throw Error('Unsupported model revision for ' + id + '.');
    if (sheet !== undefined && (typeof sheet !== 'string' || !/^X\w{0,15}(\/X\w{0,15}){0,7}$/i.test(sheet)))
      throw Error('Invalid sheet path for ' + id + '.');
    const extra = 'OE'.includes(id[0]) ? { c, d } : 'QMU'.includes(id[0]) ? { c } : {};
    if ([a, b, ...Object.values(extra)].some((n) => typeof n !== 'string' || !/^[a-z0-9_]{1,14}$/i.test(n)))
      throw Error('Use a net name with 1–14 letters, numbers or underscores. Ground is 0.');
    const k = id[0];
    model ??= modelId(k);
    if ('VI'.includes(k)) {
      ac = parseValue(ac ?? 0);
      if (Math.abs(ac) > 1e6) throw Error('Use an AC source amplitude between −1meg and 1meg.');
    } else if (ac !== undefined) throw Error('AC amplitude is only supported on independent sources.');
    const full = model === 'fb-d-full-1';
    if (full) {
      Object.assign(extra, { cjo: parseValue(cjo), m: parseValue(m), tt: parseValue(tt),
        bv: parseValue(bv), ibv: parseValue(ibv) });
      if (extra.cjo < 0 || extra.cjo > 1 || extra.m < 0 || extra.m >= 1 ||
          extra.tt < 0 || extra.tt > 1 || extra.bv <= 0 || extra.bv > 1e6 ||
          extra.ibv <= 0 || extra.ibv > 1e6 || emission == null || rs == null)
        throw Error('Invalid full diode model. Check N, RS, CJO, M, TT, BV and IBV.');
    } else if ([cjo, m, tt, bv, ibv].some(x => x !== undefined)) {
      throw Error('Use the full diode model for CJO, M, TT, BV and IBV.');
    }
    if (full || model === 'fb-d-is-custom-1') {
      extra.emission = parseValue(emission ?? 1);
      extra.rs = parseValue(rs ?? 0);
      if (extra.emission < 1 || extra.emission > 4 || extra.rs < 0 || extra.rs > 1e6)
        throw Error('Use diode N from 1 to 4 and RS from 0 to 1 megohm.');
    }
    if (kp !== undefined) {
      if (k !== 'M') throw Error('KP is only supported for MOSFET models.');
      kp = parseValue(kp);
      if (kp < 1e-9 || kp > 10) throw Error('Use a MOSFET KP between 1n and 10 A/V².');
    }
    for (const key of Object.keys(extra)) if (typeof extra[key] === "string") extra[key] = netName(extra[key]);
    value = parseValue(value);
    if ('EQMO'.includes(k) && (value <= 0 || value > 1e9))
      throw Error('Use a positive gain or threshold up to 1e9.');
    if (
      ('RCL'.includes(k) && (value < 1e-15 || value > 1e12)) ||
      ('VI'.includes(k) && Math.abs(value) > 1e6) ||
      (k === 'U' && (value <= 0 || value > 1e3)) ||
      (k === 'D' && (model === 'fb-d-1' ? value < 0.1 || value > 4 : value < 1e-30 || value > 0.001))
    )
      throw Error(
        'Check ' + id + '. Passives must be 1f–1T, sources ±1meg, regulators >0–1k V; diode Vf 0.1–4 V or IS 1e-30–1m A.',
      );
    const [left, top] = position(id, names.size - 1);
    return {
      ...extra,
      ...(sheet ? { sheet: sheet.toUpperCase() } : {}),
      model,
      ...('VI'.includes(k) ? { ac } : {}),
      ...(kp !== undefined && kp !== 0.01 ? { kp } : {}),
      id,
      a: netName(a),
      b: netName(b),
      value,
      x: Number.isFinite(x) ? Math.max(60, Math.min(x, 1500)) : left,
      y: Number.isFinite(y) ? Math.max(60, Math.min(y, 1500)) : top,
      vertical: typeof vertical === 'boolean' ? vertical : 'VICDEQMOU'.includes(k),
    };
  });
}
export function migrateCircuitSources(parts) {
  const sources = parts.filter(p => /^[VI]/i.test(p.id));
  const legacy = sources.length > 0 && sources.every(p => p.ac === undefined);
  const items = legacy && sources.length === 1
    ? parts.map(p => p === sources[0] ? { ...p, ac: p.value } : p)
    : parts;
  return normalize(items);
}
export function requireAC(parts) {
  if (!parts.some(p => 'VI'.includes(p.id[0]) && p.ac !== 0))
    throw Error('Select an AC source and set a nonzero signed AC amplitude.');
}
export function hasLC(parts) {
  return parts.some(p => p.id[0] === 'L') && parts.some(p => p.id[0] === 'C');
}
export function position(id, i) {
  return [80 + 160 * (i % 4), 120 + 180 * Math.floor((i % previewParts) / 4)];
}
export function nets(parts) {
  return [...new Set(parts.flatMap((p) => [p.a, p.b, p.c, p.d].filter(Boolean)))].filter((n) => n !== '0');
}
const thermal = 8.617333262e-5 * 300.15 * 2;
const sat = (vf) => 0.01 / Math.expm1(vf / thermal);
export function deck(parts) {
  parts = normalize(parts);
  const lines = [
    'FluxBench circuit',
    '* DC bias and independent signed AC source amplitudes (AC source format v2).',
  ];
  for (const p of parts) {
    const k = p.id[0];
    const v =
      k === 'D'
        ? (p.model === 'fb-d-1' ? 'led_' : 'diode_') + p.id
        : 'VI'.includes(k)
          ? 'DC ' + p.value + ' AC ' + Math.abs(p.ac) + ' ' + (p.ac < 0 ? 180 : 0)
          : p.value;
    if ('OU'.includes(k)) lines.push(modelBlock(p));
    else if (k === 'Q') {
      lines.push(
        [p.id, p.a, p.c, p.b, 'npn_' + p.id].join(' '),
        '.model npn_' + p.id + ' ' + (modelSign(p.model) < 0 ? 'PNP' : 'NPN') + '(IS=1e-14 BF=' + v + ' BR=1)',
      );
    } else if (k === 'M') {
      lines.push(
        [p.id, p.a, p.c, p.b, p.b, 'mos_' + p.id, 'W=1u L=1u'].join(' '),
        '.model mos_' + p.id + ' ' + (modelSign(p.model) < 0 ? 'PMOS' : 'NMOS') + '(LEVEL=1 KP=' + (p.kp ?? 0.01) + ' VTO=' + modelSign(p.model) * v + ')',
      );
    } else if (k === 'E') lines.push([p.id, p.a, p.b, p.c, p.d, v].join(' '));
    else lines.push([p.id, p.a, p.b, v].join(' '));
    if (k === 'D') {
      const current = p.model === 'fb-d-1' ? sat(p.value) : p.value;
      const n = p.emission ?? (p.model === 'fb-d-is-n1-1' ? 1 : 2);
      const params = p.model === 'fb-d-full-1'
        ? ` RS=${p.rs} CJO=${p.cjo} M=${p.m} TT=${p.tt} BV=${p.bv} IBV=${p.ibv}`
        : p.rs ? ' RS=' + p.rs : '';
      lines.push(`.model ${v} D(IS=${current} N=${n}${params})`);
    }
  }
  return [...lines, '.op', '.end', ''].join('\n');
}
// Deliberately parse only supported cards. Never evaluate pasted SPICE commands.
export function parseDeck(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > maxNetlistBytes)
    throw Error('Use a SPICE netlist up to 2 MiB.');
  const sheets = new Map();
  if (text.split('\n').length > 32768) throw Error('Use up to 32768 SPICE lines.');
  text = collapseModels(text);
  // Identify unsupported devices and directives together, including those
  // inside subcircuits. Never silently omit unrecognised statements.
  const unknown = [];
  for (const [i, row] of text.split(/\r?\n/).entries()) {
    const line = row.trim();
    if (!line || line.startsWith('*') || line === 'FluxBench circuit') continue;
    if (line.length > 4096) throw Error('Shorten SPICE line ' + (i + 1) + ' to 4096 characters.');
    const id = line.match(/^\S+/)[0];
    if (!/^(?:[RVILCDEQMXOU]\w{0,15}|\.(?:subckt|ends|op|end|model))$/i.test(id))
      unknown.push(id.slice(0, 20) + ' (line ' + (i + 1) + ')');
  }
  if (unknown.length) throw Error('Unsupported SPICE elements · ' + unknown.join(', ') + '.');
  text = expandSubcircuits(text, parseValue, sheets);
  const parts = [],
    models = new Map();
  for (const [i, s] of text.trim().split(/\r?\n/).entries()) {
    const line = s.trim();
    if (!line || line.startsWith('*') || /^\.(op|end)$/i.test(line) || line === 'FluxBench circuit') continue;
    if (/^\.model\b/i.test(line)) {
      const match = /^\.model\s+(\w{1,32})\s+(D|NPN|PNP|NMOS|PMOS)\s*\(([^()]*)\)$/i.exec(line);
      if (!match) throw Error('Unsupported numeric semiconductor model.');
      const [, rawKey, rawType, rawParams] = match;
      const key = rawKey.toLowerCase(), type = rawType.toUpperCase(), params = new Map();
      if (models.has(key)) throw Error('Duplicate model ' + key + '.');
      for (const field of rawParams.trim().split(/\s+/)) {
        const pair = /^([a-z]+)=(\S+)$/i.exec(field);
        if (!pair || params.has(pair[1].toUpperCase())) throw Error('Invalid or duplicate model parameter.');
        params.set(pair[1].toUpperCase(), parseValue(pair[2]));
      }
      const exact = (...keys) => params.size === keys.length && keys.every(k => params.has(k));
      const v = k => params.get(k);
      if (type === 'D' && exact('IS','N','RS','CJO','M','TT','BV','IBV')) {
        models.set(key, { kind: 'D', model: 'fb-d-full-1', value: v('IS'), emission: v('N'),
          rs: v('RS'), cjo: v('CJO'), m: v('M'), tt: v('TT'), bv: v('BV'), ibv: v('IBV') });
        continue;
      }
      if (type === 'D' && !params.has('N')) params.set('N', 1);
      if (type === 'D' && (exact('IS', 'N') || exact('IS', 'N', 'RS')) && v('IS') > 0) {
        const custom = ![1,2].includes(v('N')) || !!v('RS');
        const legacy = !custom && key.startsWith('led_') && v('N') === 2;
        if (!legacy && (v('IS') < 1e-30 || v('IS') > 0.001)) throw Error('Use diode IS between 1e-30 and 1m A.');
        if (custom) models.set(key, { kind: 'D', model: 'fb-d-is-custom-1', emission: v('N'), rs: v('RS') ?? 0, value: v('IS') });
        else models.set(key, { kind: 'D', model: legacy ? 'fb-d-1' : 'fb-d-is-n' + v('N') + '-1', value: legacy ? thermal * Math.log1p(0.01 / v('IS')) : v('IS') });
      } else if (['NPN','PNP'].includes(type) && exact('IS','BF','BR') && v('IS') === 1e-14 && v('BR') === 1 && v('BF') > 0 && v('BF') <= 1e9) {
        models.set(key, { kind: 'Q', model: type === 'PNP' ? 'fb-q-pnp-1' : 'fb-q-1', value: v('BF') });
      } else if (['NMOS','PMOS'].includes(type) && exact('LEVEL','KP','VTO') && v('LEVEL') === 1 && v('KP') >= 1e-9 && v('KP') <= 10 && Math.abs(v('VTO')) <= 1e9 && (type === 'PMOS' ? v('VTO') < 0 : v('VTO') > 0)) {
        models.set(key, { kind: 'M', model: type === 'PMOS' ? 'fb-m-pmos-1' : 'fb-m-1', value: Math.abs(v('VTO')), kp: v('KP') });
      } else throw Error('Unsupported semiconductor model parameters.');
      continue;
    }
    const [id, a, b, ...fields] = line.split(/\s+/);
    if (parts.length >= maxParts) throw Error('Use up to ' + maxParts + ' parts.');
    if (/^[VI]/i.test(id) && /^DC$/i.test(fields[0])) fields.shift();
    if (/^[VI]/i.test(id)) {
      if (/^AC$/i.test(fields[0])) fields.unshift('0');
      if ([3,4].includes(fields.length) && /^AC$/i.test(fields[1])) {
        const magnitude = parseValue(fields[2]), phase = fields.length === 4 ? parseValue(fields[3]) : 0;
        if (magnitude < 0 || ![0,180].includes(phase)) throw Error('Unsupported AC source phase or magnitude; use nonnegative magnitude and 0 or 180 degrees.');
        parts.push({ id, a, b, value: fields[0], ac: phase === 180 ? -magnitude : magnitude });
        continue;
      }
    }
    if (/^U/i.test(id) && fields.length === 2) {
      parts.push({ id, a, b, c: fields[0], value: fields[1] });
      continue;
    }
    if (/^[OE]/i.test(id) && fields.length === 3) {
      parts.push({ id, a, b, c: fields[0], d: fields[1], value: fields[2] });
      continue;
    }
    if (/^Q/i.test(id) && fields.length === 2) {
      parts.push({ id, a, c: b, b: fields[0], value: fields[1] });
      continue;
    }
    if (
      /^M/i.test(id) &&
      fields.length === 5 &&
      fields[0].toLowerCase() === fields[1].toLowerCase() &&
      fields[3] === 'W=1u' &&
      fields[4] === 'L=1u'
    ) {
      parts.push({ id, a, c: b, b: fields[0], value: fields[2] });
      continue;
    }
    if (fields.length !== 1 || !/^[RVICLD]/i.test(id))
      throw Error(
        'Unsupported line ' + (i + 1) + ' · ' + id + '. Check the device, pin order, model and value.',
      );
    parts.push({ id, a, b, value: fields[0] });
  }
  for (const p of parts)
    if (/^[DMQ]/i.test(p.id)) {
      const m = models.get(p.value.toLowerCase());
      if (!m || m.kind !== p.id[0].toUpperCase()) throw Error('Only supported matching semiconductor models are allowed.');
      const { kind, ...fields } = m;
      Object.assign(p, fields);
    }
  for (const p of parts) if (sheets.has(p.id.toUpperCase())) p.sheet = sheets.get(p.id.toUpperCase());
  return normalize(parts);
}

function preview(parts) {
  if (parts?.length > previewParts)
    throw Error('The browser preview supports up to 32 parts. Run this design with local ngspice.');
  const devices = normalize(parts);
  if (devices.some(p => p.model === 'fb-d-full-1'))
    throw Error('Use local ngspice for full diode models.');
  return devices;
}

function linear(A, b) {
  const n = A.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(A[i][col]) > Math.abs(A[pivot][col])) pivot = i;
    if (!A[pivot][col])
      throw Error('Singular circuit. Check floating nets, DC paths to 0 and parallel ideal voltage sources.');
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];
    for (let i = col + 1; i < n; i++) {
      if (!A[i][col]) continue;
      const f = A[i][col] / A[col][col];
      for (let j = col + 1; j < n; j++) A[i][j] -= f * A[col][j];
      b[i] -= f * b[col];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++) b[i] -= b[j] * A[i][j];
    b[i] /= A[i][i];
    if (!Number.isFinite(b[i])) throw Error('Numerical overflow. Check component values.');
  }
  return b;
}

export function solve(input, { frequency = 0, dt = 0, previous, noiseAt, bias } = {}) {
  const parts = preview(input),
    nodes = nets(parts);
  if (!parts.some((p) => [p.a, p.b].includes('0')) || !nodes.length)
    throw Error('Connect a signal net and reference net 0.');
  const ac = frequency > 0,
    omega = 2 * Math.PI * frequency;
  if (ac && !noiseAt) requireAC(parts);
  if (dt && hasLC(parts)) throw Error('Unsupported browser LC transient analysis; use local ngspice.');
  const diodes = parts.filter((p) => 'DQMOU'.includes(p.id[0]));
  if (ac && diodes.length && !bias) bias = solve(parts);
  let n = nodes.length;
  for (const p of parts) {
    p.k = p.id[0];
    p.u = nodes.indexOf(p.a);
    p.v = nodes.indexOf(p.b);
    if (p.c !== undefined) {
      p.gate = nodes.indexOf(p.c);
      p.ref = nodes.indexOf(p.d);
      const volts = (bias || previous)?.voltages || {};
      p.vgs = (volts[p.c] || 0) - (volts[p.d ?? p.b] || 0);
      p.vds = (volts[p.a] || 0) - (volts[p.b] || 0);
    }
    if ('VLEOU'.includes(p.k)) p.branch = n++;
    if (p.k === 'D') p.vd = (bias || previous)?.drops[p.id] || 0;
    if (p.a === p.b) throw Error(p.id + ' has both ends on ' + p.a + '. Choose two distinct nets.');
  }
  const size = ac ? 2 * n : n;
  for (let it = 0; it < 100; it++) {
    const A = Array.from({ length: size }, () => new Float64Array(size));
    const b = new Float64Array(size);
    function add(i, j, g, h = 0) {
      if (i < 0 || j < 0) return;
      if (noiseAt) [i, j] = [j, i]; // Complex transpose for adjoint noise analysis
      A[i][j] += g;
      if (ac) {
        A[i + n][j + n] += g;
        A[i + n][j] += h;
        A[i][j + n] -= h;
      }
    }
    function rhs(i, q) {
      if (i >= 0) b[i] += q;
    }
    for (const p of parts) {
      const { id, k, u, v, branch: r, value: x } = p;
      if (r !== undefined) {
        add(u, r, 1);
        add(v, r, -1);
        add(r, u, 1);
        add(r, v, -1);
        if (k === 'E') {
          add(r, p.gate, -x);
          add(r, p.ref, x);
        } else if ('OU'.includes(k)) {
          // A finite-gain differential amplifier with soft 10 V rails or
          // an ideal series regulator with 300 mV dropout. Stamp each
          // tangent at the current DC estimate for small-signal analyses.
          const u = p.vgs;
          const clip = Math.tanh((x * u) / 10);
          const f = k === 'O' ? 10 * clip : Math.min(x, Math.max(0, u - 0.3));
          const gain = k === 'O' ? x * (1 - clip * clip) : Number(u > 0.3 && u < x + 0.3);
          add(r, p.gate, -gain);
          add(r, k === 'O' ? p.ref : p.v, gain);
          if (!ac) rhs(r, f - gain * u);
          if (k === 'U') {
            // The input supplies the output current. The regulator consumes
            // the voltage drop times load current and has no quiescent load.
            add(p.gate, r, -1);
            add(p.v, r, 1);
          }
        } else if (k === 'V') rhs(r, ac ? p.ac : x);
        else if (dt) {
          add(r, r, -x / dt);
          rhs(r, (-x / dt) * (previous?.currents[id] || 0));
        } else if (ac) add(r, r, 0, -omega * x);
        continue;
      }
      if (k === 'Q' || k === 'M') {
        // Three-terminal Newton companion. Output and input currents
        // linearized in Vgs/Vds (or Vbe/Vce for the bipolar junction).
        const { gate } = p;
        const polarity = modelSign(p.model);
        const vgs = polarity * p.vgs, vds = polarity * p.vds;
        let gm = 0,
          go = 0,
          current = 0,
          gb = 0,
          gr = 0,
          base = 0;
        if (k === 'Q') {
          const forward = 1e-14 * Math.exp((2 * vgs) / thermal);
          const reverse = 1e-14 * Math.exp((2 * (vgs - vds)) / thermal);
          current = forward - 1e-14 - 2 * (reverse - 1e-14);
          base = (forward - 1e-14) / x + reverse - 1e-14;
          gm = (2 * (forward - 2 * reverse)) / thermal;
          go = (4 * reverse) / thermal;
          gb = (2 * (forward / x + reverse)) / thermal;
          gr = (-2 * reverse) / thermal;
        } else {
          const over = vgs - x;
          if (over > 0) {
            const region = Math.min(over, Math.max(0, vds));
            const kp = p.kp ?? 0.01;
            current = kp * (over - region / 2) * region;
            gm = kp * region;
            go = kp * (over - region);
          }
        }
        function inject(node, control, output, dc) {
          add(node, gate, control);
          add(node, u, output);
          add(node, v, -control - output);
          add(v, gate, -control);
          add(v, u, -output);
          add(v, v, control + output);
          if (!ac) {
            rhs(node, -dc);
            rhs(v, dc);
          }
        }
        inject(u, gm, go, polarity * (current - gm * vgs - go * vds));
        inject(gate, gb, gr, polarity * (base - gb * vgs - gr * vds));
        p.g = 0;
        p.j = polarity * current;
        p.base = polarity * base;
        continue;
      }
      let g = 0,
        h = 0,
        j = 0;
      if (k === 'R') g = 1 / x;
      if (k === 'I') j = ac ? p.ac : x;
      if (k === 'C') {
        if (ac) h = omega * x;
        else if (dt) {
          g = x / dt;
          j = -g * (previous?.drops[id] || 0);
        }
      }
      if (k === 'D') {
        const nvt = thermal / 2 * (p.emission ?? (p.model === 'fb-d-is-n1-1' ? 1 : 2));
        const is = p.model === 'fb-d-1' ? sat(x) : x;
        // Solve Vj + RS * I(Vj) = Vterminal on its monotone branch.
        let junction = p.vd;
        if (p.rs) {
          let lo = Math.min(0, p.vd), hi = Math.max(0, p.vd);
          for (let i = 0; i < 56; i++) {
            junction = (lo + hi) / 2;
            if (junction + p.rs * is * Math.expm1(junction / nvt) > p.vd) hi = junction;
            else lo = junction;
          }
        }
        const current = is * Math.exp(junction / nvt);
        g = current / (nvt + (p.rs ?? 0) * current);
        if (!ac) j = current - is - g * p.vd;
      }
      p.g = g;
      p.j = j;
      add(u, u, g, h);
      add(v, v, g, h);
      add(u, v, -g, -h);
      add(v, u, -g, -h);
      rhs(u, -j);
      rhs(v, j);
    }
    if (noiseAt) {
      // Solve A^T z = e_out once for all resistor noise sources.
      b.fill(0);
      b[nodes.indexOf(noiseAt)] = 1;
    }
    const z = linear(A, b);
    const real = (i) => (i < 0 ? 0 : z[i]);
    const imag = (i) => (!ac || i < 0 ? 0 : z[i + n]);
    const voltages = Object.fromEntries(nodes.map((name, i) => [name, real(i)]));
    const quadrature = Object.fromEntries(nodes.map((name, i) => [name, imag(i)]));
    const drops = {},
      currents = {},
      baseCurrents = {};
    let converged = true,
      noise = 0;
    for (const p of parts) {
      const v = (drops[p.id] = real(p.u) - real(p.v));
      if (!ac) {
        currents[p.id] = p.branch === undefined ? p.g * v + p.j : z[p.branch];
        if ('OU'.includes(p.k)) {
          const u = real(p.gate) - real(p.k === 'O' ? p.ref : p.v);
          if (Math.abs(u - p.vgs) > 1e-10) converged = false;
          p.vgs = u;
          if (p.k === 'U') baseCurrents[p.id] = -currents[p.id];
        }
        if ('QM'.includes(p.k)) {
          const gs = real(p.gate) - real(p.v);
          const dgs = gs - p.vgs,
            dds = v - p.vds;
          if (Math.max(Math.abs(dgs), Math.abs(dds)) > 1e-9) converged = false;
          const factor = p.k === 'Q' ? Math.min(1, 0.08 / Math.max(1e-15, modelSign(p.model) * dgs, modelSign(p.model) * (dgs - dds))) : 1;
          p.vgs += factor * dgs;
          p.vds += factor * dds;
          if (p.k === 'Q') baseCurrents[p.id] = p.base;
          if (p.k === 'M' && modelSign(p.model) * v < -1e-8 && Math.abs(dds) < 1e-9)
            throw Error(p.id + ' requires channel-oriented drain-source voltage. Reverse conduction is not modeled.');
        }
        if (p.k === 'D') {
          const delta = v - p.vd;
          if (Math.abs(delta) > 1e-9) converged = false;
          p.vd += Math.min(0.12, delta);
        }
      }
      if (noiseAt && p.k === 'R')
        noise += ((4 * 1.380649e-23 * 300.15) / p.value) * (v * v + (imag(p.u) - imag(p.v)) ** 2);
    }
    if (ac || converged)
      return { voltages, quadrature, drops, currents, baseCurrents, noise: Math.sqrt(noise) };
  }
  throw Error('Semiconductor iteration did not converge. Add series resistance or reduce the voltage.');
}

export const modes = {
  op: 'Operating point',
  ac: 'AC response',
  step: 'Step response',
  transient: 'Sine or pulse',
  gpio: 'Lab GPIO drive',
  dc: 'DC sweep',
  noise: 'Resistor noise',
  mc: 'Tolerance trials',
  sensitivity: 'Sensitivity',
  size: 'Size a component',
  temp: 'Temperature sweep',
};
export function analyze({
  parts,
  mode,
  probe,
  start = 10,
  stop = 1e6,
  duration = 0.001,
  waveform,
  frequency,
  source,
  low = 0,
  high = 5,
  tolerance = 5,
  tune,
  target,
  hz = 1000,
  ppm = 100,
  sketch,
  pin = 7,
  feedback = 0,
  lowThreshold = 1.5,
  highThreshold = 3,
  lab,
}) {
  parts = preview(parts);
  if (!Object.hasOwn(modes, mode) || !nets(parts).includes(probe)) throw Error('Select a measurement net.');
  const points = [];
  const mag = (p, f) => {
    const a = solve(p, { frequency: f });
    return Math.hypot(a.voltages[probe], a.quadrature[probe]);
  };
  let axis = 'Hz',
    unit = 'V',
    note = '',
    previous;
  if (mode === 'op') return { op: solve(parts) };
  if (mode === 'ac' || mode === 'noise') {
    if (!(start > 0 && stop > start)) throw Error('Use a positive start frequency below the stop frequency.');
    const bias = parts.some((p) => 'DQMOU'.includes(p.id[0])) ? solve(parts) : undefined;
    for (let i = 0; i <= 180; i++) {
      const f = start * (stop / start) ** (i / 180);
      const a = solve(parts, { frequency: f, noiseAt: mode === 'noise' ? probe : null, bias });
      const r = a.voltages[probe],
        q = a.quadrature[probe];
      points.push(
        mode === 'noise' ? [f, a.noise] : [f, Math.hypot(r, q), (Math.atan2(q, r) * 180) / Math.PI],
      );
    }
    if (mode === 'noise') {
      unit = 'V/√Hz';
      note = 'Resistor thermal noise at 27 °C, uncorrelated. Other parts noiseless.';
    } else note = 'Small signal at DC bias. DC bias and independent signed AC source amplitudes.';
  } else if (mode === 'gpio') {
    const board = lab?.parts?.find((p) => p.type === 'arduino');
    if (sketch === undefined && board) sketch = lab.scripts?.[board.id] ?? (lab.code || DEFAULT_SKETCH);
    if (typeof sketch !== 'string' || !sketch.trim())
      throw Error('Open an Arduino project in the Lab first.');
    if (!parts.some((p) => p.id === source && p.id[0] === 'V'))
      throw Error('Select the voltage source driven by the Lab sketch.');
    if (!(duration > 0 && duration <= 60)) throw Error('Use a positive simulation time up to 60 s.');
    const machine = compileSketch(sketch);
    if (feedback && (!Number.isInteger(feedback) || feedback < 2 || feedback > 13 || feedback === pin))
      throw Error('Choose a separate input pin between D2 and D13.');
    if (
      feedback &&
      !(Number.isFinite(lowThreshold) && Number.isFinite(highThreshold) && lowThreshold < highThreshold)
    )
      throw Error('Use a rising threshold above the falling threshold.');
    let sensed = 0;
    const readInput = feedback ? (input) => (input === feedback ? sensed : 0) : undefined;
    axis = 's';
    note =
      'Lab sketch ' +
      (board ? board.id + ' ' : '') +
      'D' +
      pin +
      ' drives ' +
      source +
      ' between 0 and its nominal value. ' +
      (feedback
        ? 'Probe ' +
          probe +
          ' feeds D' +
          feedback +
          ' after one sample. Starts LOW, rising at ' +
          highThreshold +
          ' V and falling at ' +
          lowThreshold +
          ' V. Other inputs LOW.'
        : 'Inputs default LOW.') +
      ' Sample interval ' +
      Number(((duration * 1000) / 512).toPrecision(4)) +
      ' ms.';
    for (let i = 1; i <= 512; i++) {
      const gpio = machine.advance(i === 1 ? 0 : (duration * 1000) / 512, readInput);
      if (feedback && Object.hasOwn(gpio, feedback))
        throw Error('D' + feedback + ' is an OUTPUT. Choose an input for feedback.');
      if (!Object.hasOwn(gpio, pin))
        throw Error('Sketch must drive D' + pin + ' as an OUTPUT at every step.');
      previous = solve(
        parts.map((p) => (p.id === source ? { ...p, value: gpio[pin] * p.value } : p)),
        { dt: duration / 512, previous },
      );
      const voltage = previous.voltages[probe];
      if (feedback) {
        if (voltage >= highThreshold) sensed = 1;
        if (voltage <= lowThreshold) sensed = 0;
      }
      points.push([(duration * i) / 512, voltage]);
    }
  } else if (mode === 'step' || mode === 'transient') {
    const input = mode === 'transient' ? stimulus({ parts, source, frequency, duration, waveform }) : null;
    if (!(duration > 0)) throw Error('Use a positive step duration.');
    axis = 's';
    note =
      (input ? input.note : 'All sources step from zero.') +
      ' Zero initial storage, 512 backward Euler steps.';
    for (let i = 1; i <= 512; i++) {
      const driven = input
        ? parts.map((p) => (p.id === source ? { ...p, value: input.valueAt((duration * i) / 512) } : p))
        : parts;
      previous = solve(driven, { dt: duration / 512, previous });
      points.push([(duration * i) / 512, previous.voltages[probe]]);
    }
  } else if (studies.includes(mode)) {
    const steps = study({ parts, mode, tune, target, hz, tolerance });
    let step = steps.next();
    while (!step.done) step = steps.next(mag(step.value, hz));
    return step.value;
  } else {
    const temp = mode === 'temp';
    if (!temp && !parts.some((p) => p.id === source && 'VI'.includes(p.id[0])))
      throw Error('Choose a voltage or current source to sweep.');
    if (!temp && high <= low) throw Error('Use an increasing sweep range.');
    axis = temp ? '°C' : source[0] === 'V' ? 'V' : 'A';
    note = temp
      ? 'DC, linear resistor drift relative to 27 °C. All other components fixed.'
      : 'DC, all other sources fixed.';
    for (let i = 0; i <= 100; i++) {
      const x = temp ? -40 + 1.65 * i : low + ((high - low) * i) / 100;
      const p = parts.map((p) =>
        temp
          ? p.id[0] === 'R'
            ? { ...p, value: p.value * (1 + ppm * (x - 27) * 1e-6) }
            : p
          : p.id === source
            ? { ...p, value: x }
            : p,
      );
      points.push([x, solve(p).voltages[probe]]);
    }
  }
  if (!points.every((row) => row.every(Number.isFinite))) throw Error('Invalid simulation range.');
  return { axis, unit, note, points };
}
