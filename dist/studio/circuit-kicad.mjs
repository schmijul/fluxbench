import { normalize, parseValue } from './circuit-solver.mjs';
import { kinds, maxParts, modelId, modelOptions, terminals } from './circuit-models.mjs';

const fullDiodeFields = ['cjo', 'm', 'tt', 'bv', 'ibv'];
export const maxXmlBytes = 4 * 1024 * 1024;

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
  if (!components.length || components.length > maxParts)
    throw Error('Use 1–' + maxParts + ' components in the XML netlist.');
  const devices = new Map(),
    pinMaps = new Map(),
    issues = [];
  for (const component of components) {
    const { ref, value, model, order, sheet, kp, ac, emission, rs } = component;
    try {
      const k = ref[0]?.toUpperCase();
      if (!/^[RCLVIDEQMOU][a-z0-9_]{0,15}$/i.test(ref) || devices.has(ref))
        throw Error('Use valid, unique component references. Check ' + ref + '.');
      const generic = 'RCLVI'.includes(k);
      if ((!generic || model !== undefined) && !modelOptions(k).includes(model))
        throw Error('Set Fluxbench.Model to ' + modelId(k) + ' on ' + ref + '.');
      const pins = terminals(k);
      // Pin numbers are never assumed for semiconductors or ICs. The field
      // names a terminal for each numbered pin, starting at package pin 1.
      const map = order ?? (generic ? 'ab' : '');
      if (typeof map !== 'string' || [...map].sort().join('') !== pins.join(''))
        throw Error('Set Fluxbench.Pins on ' + ref + ' using ' + pins.join(', ') + ' exactly once each.');
      pinMaps.set(ref, map);
      devices.set(ref, {
        id: ref,
        model,
        sheet,
        kp, emission, rs,
        ...Object.fromEntries(fullDiodeFields.map(key => [key, component[key]])),
        ac,
        value: generic ? componentValue(k, value) : parseValue(value),
      });
    } catch (error) {
      issues.push(ref + ' · ' + error.message);
    }
  }
  if (issues.length) throw Error(issues.join(' '));
  const names = new Set();
  for (const { name, pins } of networks) {
    const raw = name
      .replace(/^\//, '')
      .toLowerCase()
      .replace(/^([a-z]\w*)\[(\d+)\]$/, '$1_$2');
    const id = raw === 'gnd' ? '0' : raw;
    if (!/^[a-z0-9_]{1,14}$/.test(id) || names.has(id))
      throw Error(
        'Use unique net labels of up to 14 letters, numbers or underscores. Use GND or 0 for ground.',
      );
    names.add(id);
    for (const { ref, pin } of pins) {
      const device = devices.get(ref);
      if (!device) throw Error('Unknown component reference ' + ref + '.');
      const map = pinMaps.get(ref);
      if (!/^[1-4]$/.test(pin) || !map[Number(pin) - 1])
        throw Error(ref + ' needs ' + (map.length === 2 ? 'pins 1 and 2' : 'pins 1 to ' + map.length) + '.');
      const key = map[Number(pin) - 1];
      if (device[key]) throw Error('Duplicate pin on ' + ref + '.');
      device[key] = id;
    }
  }
  if (!names.has('0')) throw Error('Label the reference net GND or 0.');
  const parts = [...devices.values()];
  for (const p of parts) {
    if (terminals(p.id[0].toUpperCase()).some((k) => !p[k])) throw Error('Connect all pins on ' + p.id + '.');
    if (p.a === p.b) throw Error('Connect both pins to distinct nets on ' + p.id + '.');
  }
  return normalize(parts);
}

export function importXML(xml) {
  if (new TextEncoder().encode(xml).length > maxXmlBytes || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw Error('Use plain KiCad XML up to 4 MiB without a DTD.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement?.nodeName !== 'export')
    throw Error('Expected KiCad XML netlist.');
  const components = Array.from(doc.querySelectorAll('export > components > comp'), (el) => {
    const field = (name) => {
      const fields = el.querySelectorAll(':scope > fields > field[name="Fluxbench.' + name + '"]');
      if (fields.length > 1) throw Error('Duplicate Fluxbench.' + name + ' field.');
      return fields[0]?.textContent?.trim();
    };
    return {
      ref: el.getAttribute('ref') || '',
      value: el.querySelector(':scope > value')?.textContent || '',
      model: field('Model'),
      // Imported symbols have no implicit terminal order, even for sources.
      order: field('Pins') ?? '',
      sheet: field('Sheet'),
      emission: field('N'), rs: field('RS'),
      ...Object.fromEntries(fullDiodeFields.map(key => [key, field(key.toUpperCase())])),
      kp: field('KP'),
      ac: field('AC'),
    };
  });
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
  const components = parts.map((p, i) => {
    const { id, value, sheet, model } = p;
    const pins = terminals(id[0]);
    if (!'RCLVI'.includes(id[0]) && !input[i].model)
      throw Error('Only two-pin passive or source parts can omit their model. Normalize the design first.');
    if (p.a === p.b) throw Error('Check shorted pins on ' + id + '.');
    for (const [index, pin] of pins.entries()) {
      const name = p[pin];
      if (name === 'gnd') throw Error('Use net 0 for ground before exporting to XML.');
      if (!nets.has(name)) nets.set(name, []);
      nets.get(name).push('      <node ref="' + id + '" pin="' + (index + 1) + '"/>');
    }
    const fields =
      '<fields><field name="Fluxbench.Model">' +
      model +
      '</field><field name="Fluxbench.Pins">' +
      pins.join('') +
      '</field>' +
      (sheet ? '<field name="Fluxbench.Sheet">' + sheet + '</field>' : '') +
      (p.emission !== undefined ? '<field name="Fluxbench.N">' + p.emission + '</field><field name="Fluxbench.RS">' + p.rs + '</field>' : '') +
      (p.model === 'fb-d-full-1' ? fullDiodeFields.map(key =>
        '<field name="Fluxbench.' + key.toUpperCase() + '">' + p[key] + '</field>').join('') : '') +
      (p.kp !== undefined ? '<field name="Fluxbench.KP">' + p.kp + '</field>' : '') +
      (p.ac !== undefined ? '<field name="Fluxbench.AC">' + p.ac + '</field>' : '') +
      '</fields>';
    return '    <comp ref="' + id + '"><value>' + value + '</value>' + fields + '</comp>';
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
  const xml = [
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
  if (new TextEncoder().encode(xml).length > maxXmlBytes)
    throw Error('This XML would exceed 4 MiB. Save a Studio project instead.');
  return xml;
}

export function billOfMaterials(input) {
  const groups = new Map();
  for (const p of normalize(input)) {
    const [kind, unit] = kinds[p.id[0]];
    const key = [p.model, (p.model === 'fb-q-pnp-1' ? 'PNP' : p.model === 'fb-m-pmos-1' ? 'PMOS' : kind) + (p.emission !== undefined ? ' (N=' + p.emission + ' RS=' + p.rs + ')' : '') +
      (p.model === 'fb-d-full-1' ? ' (' + fullDiodeFields.map(k => k.toUpperCase() + '=' + p[k]).join(' ') + ')' : '') +
      (p.kp !== undefined ? ' (KP=' + p.kp + ' A/V²)' : ''), p.value, p.model.startsWith('fb-d-is-') || p.model === 'fb-d-full-1' ? 'A IS' : unit].join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p.id);
  }
  return [
    'model,component,value,unit,quantity,references',
    ...[...groups].map(([key, ids]) => [key, ids.length, ids.join(' ')].join(',')),
    '',
  ].join('\n');
}
