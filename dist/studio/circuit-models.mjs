// Device identities are persisted with the model revision, never an expression
// or simulator command. The only behavioural sources are generated below.
export const maxParts = 4096;
export const previewParts = 32;
export const maxNetlistBytes = 2 * 1024 * 1024;
export const kinds = {
  V: ['Voltage source', 'V', 5],
  I: ['Current source', 'A', 0.001],
  R: ['Resistor', 'Ω', 1000],
  C: ['Capacitor', 'F', 1e-7],
  L: ['Inductor', 'H', 0.001],
  E: ['Differential gain', 'V/V', 1e5],
  Q: ['NPN', 'β', 100],
  M: ['NMOS', 'V threshold', 1],
  D: ['Diode / LED', 'V at 10 mA', 2],
  O: ['Op-amp', 'V/V', 1e4],
  U: ['Linear regulator', 'V setpoint', 3.3],
};
export const modelId = (kind) => 'fb-' + kind.toLowerCase() + '-1';
export const modelOptions = (kind) => ({
  Q: ['fb-q-1', 'fb-q-pnp-1'],
  M: ['fb-m-1', 'fb-m-pmos-1'],
  D: ['fb-d-1', 'fb-d-is-n1-1', 'fb-d-is-n2-1', 'fb-d-is-custom-1', 'fb-d-full-1'],
}[kind] ?? [modelId(kind)]);
export const modelSign = (model) => ['fb-q-pnp-1', 'fb-m-pmos-1'].includes(model) ? -1 : 1;
export const terminals = (kind) =>
  'OE'.includes(kind) ? ['a', 'b', 'c', 'd'] : 'QMU'.includes(kind) ? ['a', 'b', 'c'] : ['a', 'b'];

export function modelBlock({ id, a, b, c, d, value }) {
  const name = 'fb_' + id;
  const op = id[0] === 'O';
  const fields = [id, a, b, c, ...(op ? [d] : []), value];
  const devices = op
    ? ['.subckt ' + name + ' o c plus minus', 'Bdrive o c V=10*tanh(' + value + '*v(plus,minus)/10)']
    : [
        '.subckt ' + name + ' o c i',
        'Breg tmp c V=max(0,min(' + value + ',v(i,c)-0.3))',
        'Vsense tmp o 0',
        'Fload i c Vsense 1',
      ];
  return [
    '* Fluxbench macro v1 ' + fields.join(' '),
    'X' + fields.slice(0, -1).join(' ') + ' ' + name,
    ...devices,
    '.ends ' + name,
  ].join('\n');
}

// Only fold our exact generated block back to a symbol. Re-validate the
// resulting card in parseDeck. User-defined behavioural sources remain invalid.
export function collapseModels(text) {
  const lines = text.split(/\r?\n/),
    out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.startsWith('* Fluxbench macro ')) {
      out.push(line);
      continue;
    }
    const match = /^\* Fluxbench macro v1 ([OU]\w{0,15}) (\w+) (\w+) (\w+) (?:(\w+) )?(\S+)$/.exec(line);
    if (!match) throw Error('Unsupported or invalid Fluxbench macro.');
    const [, id, a, b, c, d, value] = match;
    const block = modelBlock({ id, a, b, c, d, value }).split('\n');
    if (block.some((s, j) => s !== lines[i + j]))
      throw Error('Changed Fluxbench macro. Use the original model or the trusted CLI.');
    i += block.length - 1;
    out.push(match.slice(1).filter(Boolean).join(' '));
  }
  return out.join('\n');
}

// Connectivity diagnostics apply to the complete design, even when the editor
// is showing one sheet. Isolated controls are flagged without inventing a load.
export function inspect(parts, mode = 'op') {
  const dc = !['transient', 'step', 'gpio'].includes(mode);
  const errors = [],
    warnings = [],
    linked = new Map(),
    counts = new Map(),
    voltage = new Map();
  for (const p of parts) {
    const type = p.id[0];
    const pins = terminals(type).map((k) => p[k]);
    for (const n of pins) {
      counts.set(n, (counts.get(n) ?? 0) + 1);
      if (!linked.has(n)) linked.set(n, []);
    }
    if (p.a === p.b) errors.push(p.id + ' has both ends on ' + p.a + '.');
    if ('OEU'.includes(type) && p.c === (p.d ?? p.b)) warnings.push(p.id + ' has a shorted control input.');
    if ('VEOU'.includes(type) || (type === 'L' && dc)) {
      const pair = [p.a, p.b].sort().join('/');
      if (voltage.has(pair))
        errors.push(p.id + ' and ' + voltage.get(pair) + ' impose parallel ideal voltages.');
      else voltage.set(pair, p.id);
    }
    if (type !== 'I' && (type !== 'C' || !dc)) {
      linked.get(p.a).push(p.b);
      linked.get(p.b).push(p.a);
    }
  }
  if (!counts.has('0')) errors.push('Connect a reference net named 0.');
  const reached = new Set(['0']);
  for (const n of reached) for (const to of linked.get(n) ?? []) reached.add(to);
  for (const [net, count] of counts) {
    if (net === '0') continue;
    if (count === 1) warnings.push('Open net ' + net + ' has one pin.');
    else if (!reached.has(net))
      warnings.push('Check the ' + (dc ? 'DC ' : '') + 'path from ' + net + ' to ground.');
  }
  return { errors, warnings };
}

// A bus is an ordered set of individually named nets. No hidden connectivity:
// every solver sees the same explicit terminal names as in the exported deck.
export function wireBus(parts, list, key, spec) {
  const match = /^([a-z]\w*)\[(\d{1,4}):(\d{1,4})\]$/i.exec(spec.trim());
  if (!match) throw Error('Use a range such as data[0:7].');
  const [, prefix, first, last] = match;
  const ids = list.trim().toUpperCase().split(/[ ,]+/);
  const count = Math.abs(Number(last) - Number(first)) + 1;
  if (count > maxParts || ids.length !== count || new Set(ids).size !== count)
    throw Error('Select exactly one distinct part per bus member, in order.');
  const map = new Map(parts.map((p) => [p.id, p]));
  const names = new Map();
  for (const [i, id] of ids.entries()) {
    if (!map.has(id) || !terminals(id[0]).includes(key))
      throw Error('Unknown part or terminal on ' + id + '.');
    const net = prefix.toLowerCase() + '_' + (Number(first) + i * (+first <= +last ? 1 : -1));
    if (net.length > 14) throw Error('Use a shorter bus name.');
    names.set(id, net);
  }
  return parts.map((p) => (names.has(p.id) ? { ...p, [key]: names.get(p.id) } : p));
}

export function referenceLadder() {
  const stages = Array.from(
    { length: 500 },
    (_, i) => 'X' + (i + 1) + ' n' + 2 * i + ' ' + (i === 499 ? '0' : 'n' + (2 * i + 2)) + ' stage',
  );
  return ['.subckt stage a b', 'R1 a mid 1k', 'R2 mid b 1k', '.ends stage', 'V1 n0 0 1', ...stages].join(
    '\n',
  );
}
