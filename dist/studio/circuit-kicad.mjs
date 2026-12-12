import { normalize, parseValue } from './circuit-solver.mjs';

// KiCad's display values use SI notation, unlike SPICE where M means milli.
export function componentValue(type, text) {
  let s = text.trim().replace(/μ/g, 'µ');
  const units = { R: /Ω$|ohms?$/i, C: /F$/, L: /H$/, V: /V$/, I: /A$/ };
  if (!Object.hasOwn(units, type)) throw Error('Use two-pin R, C, L, V and I components.');
  s = s.replace(units[type], '').trim();
  if (type === 'R') s = s.replace(/^(\d*)[rR](\d*)$/, '$1.$2');
  s = s.replace(/^(\d*)([pnuµmkKMG])(\d+)$/, '$1.$3$2').replace(/M$/, 'meg');
  return parseValue(s);
}

export function connections(components, networks) {
  if (!components.length || components.length > 32) throw Error('Use 1–32 components in the XML netlist.');
  const devices = new Map();
  for (const { ref, value } of components) {
    if (!/^[RCLVI][a-z0-9_]{0,15}$/i.test(ref) || devices.has(ref))
      throw Error('Use unique R, C, L, V and I references.');
    devices.set(ref, { id: ref, value: componentValue(ref[0].toUpperCase(), value) });
  }
  const names = new Set();
  for (const { name, pins } of networks) {
    const raw = name.replace(/^\//, '').toLowerCase();
    const id = raw === 'gnd' ? '0' : raw;
    if (!/^[a-z0-9_]{1,14}$/.test(id) || names.has(id))
      throw Error(
        'Use unique net labels of up to 14 letters, numbers or underscores. Use GND or 0 for ground.',
      );
    names.add(id);
    for (const { ref, pin } of pins) {
      const device = devices.get(ref);
      if (!device || (pin !== '1' && pin !== '2')) throw Error('Each XML component needs pins 1 and 2.');
      const key = pin === '1' ? 'a' : 'b';
      if (device[key]) throw Error('Duplicate pin on ' + ref + '.');
      device[key] = id;
    }
  }
  if (!names.has('0')) throw Error('Label the reference net GND or 0.');
  const parts = [...devices.values()];
  if (parts.some((p) => !p.a || !p.b || p.a === p.b)) throw Error('Connect both pins to distinct nets.');
  return normalize(parts);
}

export function importXML(xml) {
  if (xml.length > 262144 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw Error('Use plain KiCad XML up to 256 KiB without a DTD.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement?.nodeName !== 'export')
    throw Error('Expected KiCad XML netlist.');
  const components = Array.from(doc.querySelectorAll('export > components > comp'), (el) => ({
    ref: el.getAttribute('ref') || '',
    value: el.querySelector(':scope > value')?.textContent || '',
  }));
  const nets = Array.from(doc.querySelectorAll('export > nets > net'), (el) => ({
    name: el.getAttribute('name') || '',
    pins: Array.from(el.querySelectorAll(':scope > node'), (pin) => ({
      ref: pin.getAttribute('ref'),
      pin: pin.getAttribute('pin'),
    })),
  }));
  return connections(components, nets);
}

// Emit a connectivity netlist, not a layout or a symbol library. The normalizer
// restricts all identifiers to alphanumerics and underscores before serialization.
export function exportXML(input) {
  const parts = normalize(input);
  const nets = new Map();
  const components = parts.map(({ id, value, a, b }) => {
    if (!'RCLVI'.includes(id[0]) || a === b)
      throw Error('XML exchange supports two-pin R, C, L, V and I parts on distinct nets.');
    for (const [index, name] of [a, b].entries()) {
      if (name === 'gnd') throw Error('Use net 0 for ground before exporting to XML.');
      if (!nets.has(name)) nets.set(name, []);
      nets.get(name).push('      <node ref="' + id + '" pin="' + (index + 1) + '"/>');
    }
    return '    <comp ref="' + id + '"><value>' + value + '</value></comp>';
  });
  if (!nets.has('0')) throw Error('Connect net 0 before exporting to XML.');
  const lines = Array.from(
    nets,
    ([name, nodes], i) =>
      '    <net code="' +
      (i + 1) +
      '" name="' +
      (name === '0' ? 'GND' : name) +
      '">\n' +
      nodes.join('\n') +
      '\n    </net>',
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<export version="D">',
    '  <design><tool>Fluxbench</tool></design>',
    '  <components>',
    ...components,
    '  </components>',
    '  <nets>',
    ...lines,
    '  </nets>',
    '</export>',
    '',
  ].join('\n');
}
