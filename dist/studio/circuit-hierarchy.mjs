import { maxParts } from './circuit-models.mjs';
// Flatten into the same, separately validated primitive parser as a flat deck.
// No evaluation of SPICE expressions. Parameters are numeric literals or {names}.
export function expandSubcircuits(text, parseValue, sheets = new Map()) {
  if (!/^\s*\.subckt\b/im.test(text)) return text;
  const definitions = new Map(),
    top = [],
    result = [];
  const valid = (value) => /^[a-z0-9_]{1,14}$/i.test(value);
  let current;
  const parameters = (fields) => {
    const params = new Map();
    for (const field of fields) {
      if (/^params:$/i.test(field)) continue;
      const pair = field.split('=');
      const key = pair[0].toLowerCase();
      if (pair.length !== 2 || !valid(key) || params.has(key))
        throw Error('Use distinct name=value parameters.');
      params.set(key, parseValue(pair[1]));
    }
    return params;
  };
  for (const raw of text.trim().split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('*') || line === 'FluxBench circuit') continue;
    const tokens = line.split(/\s+/);
    const command = tokens[0].toLowerCase();
    const name = tokens[1]?.toLowerCase();
    if (command === '.subckt') {
      if (current || !name || !valid(name) || definitions.has(name))
        throw Error('Use distinct top-level subcircuit definitions.');
      const head = tokens.slice(2);
      const i = head.findIndex((s) => /^params:$/i.test(s) || s.includes('='));
      const pins = (i < 0 ? head : head.slice(0, i)).map((s) => s.toLowerCase());
      if (
        !pins.length ||
        pins.length > 32 ||
        pins.includes('0') ||
        !pins.every(valid) ||
        new Set(pins).size !== pins.length
      )
        throw Error('Use 1–32 distinct subcircuit pins. Net 0 is global.');
      current = { name, pins, params: parameters(i < 0 ? [] : head.slice(i)), lines: [] };
      definitions.set(name, current);
    } else if (command === '.ends') {
      if (!current || (name && name !== current.name) || tokens.length > 2 || !current.lines.length)
        throw Error('Missing or mismatched .subckt.');
      current = undefined;
    } else if (line.startsWith('.')) {
      if (current || !['.op', '.end', '.model'].includes(command))
        throw Error('Use top-level FluxBench models and .op only.');
      result.push(line);
    } else {
      if (!/^[RVILCDEQMXOU][a-z0-9_]{0,15}$/i.test(command))
        throw Error('Unsupported device in subcircuit deck.');
      (current?.lines ?? top).push(tokens);
    }
  }
  if (current) throw Error('Missing .ends.');
  // Reserve all original names so private nets cannot short to external ones.
  const used = new Set(top.flat().map((s) => s.toLowerCase()));
  function allocate(prefix, suffix, size) {
    for (let i = 0; ; i++) {
      const end = i ? '_' + i : '';
      const name = (prefix + suffix).slice(0, size - end.length) + end;
      if (!used.has(name.toLowerCase())) {
        used.add(name.toLowerCase());
        return name;
      }
    }
  }
  let leaves = 0,
    instances = 0;
  function expand(lines, pins = new Map(), values = new Map(), stack = [], index = 0, path = '') {
    const ids = new Set();
    function net(token) {
      if (!token || !valid(token)) throw Error('Invalid subcircuit net.');
      const key = token.toLowerCase();
      if (!index || key === '0') return key;
      if (!pins.has(key)) pins.set(key, allocate('x' + index + '_', key, 14));
      return pins.get(key);
    }
    for (const [id, ...fields] of lines) {
      if (ids.has(id.toLowerCase())) throw Error('Duplicate instance in subcircuit deck.');
      ids.add(id.toLowerCase());
      const type = id[0].toUpperCase();
      fields.forEach((value, i) => {
        fields[i] = value.replace(/\{(\w+)\}/g, (_, s) => {
          const key = s.toLowerCase();
          if (!values.has(key)) throw Error('Unknown subcircuit parameter.');
          return String(values.get(key));
        });
      });
      if (type === 'X') {
        const i = fields.findIndex((s) => /^params:$/i.test(s) || s.includes('='));
        const args = i < 0 ? [] : fields.splice(i);
        const key = fields.pop()?.toLowerCase();
        const sub = definitions.get(key);
        if (!sub || fields.length !== sub.pins.length)
          throw Error('Check ' + id + ' subcircuit name and pin count.');
        if (stack.length >= 8 || stack.includes(key) || ++instances > maxParts)
          throw Error('Subcircuit recursion or expansion limit reached.');
        const actual = new Map(sub.params);
        for (const [k, v] of parameters(args)) {
          if (!actual.has(k)) throw Error('Undeclared subcircuit parameter.');
          actual.set(k, v);
        }
        expand(
          sub.lines,
          new Map(sub.pins.map((pin, j) => [pin, net(fields[j])])),
          actual,
          [...stack, key],
          instances,
          path + (path ? '/' : '') + id.toUpperCase(),
        );
      } else {
        if (++leaves > maxParts) throw Error('Use up to ' + maxParts + ' parts after expansion.');
        const count = 'EMO'.includes(type) ? 4 : 'QU'.includes(type) ? 3 : 2;
        for (let i = 0; i < count; i++) fields[i] = net(fields[i]);
        const label = index ? allocate(type + 'X' + index + '_', id.slice(1), 16) : id;
        if (path) sheets.set(label.toUpperCase(), path);
        result.push([label, ...fields].join(' '));
      }
    }
  }
  expand(top);
  return result.join('\n');
}
