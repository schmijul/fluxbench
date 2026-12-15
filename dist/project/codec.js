import { sensorTypes, validateSensorProps } from '../bench/sensors.js';
import { MAX_PAIRS, MAX_TYPED_PAIRS, MAX_TONES } from '../rf-link/iq-source.mjs';
import { catalog } from '../data.js';
import { normalizeComponentName } from '../component-names.js';

export const MAX_PROJECT_BYTES = 5_000_000;
const MAX_HDL_BYTES = 256 * 1024;
const DEFAULT_SCENARIO = { durationMs: 2000, inputs: [], checks: [] };
const encoder = new TextEncoder();
const forbiddenKey = key => Object.hasOwn(Object.prototype, key) || key === 'prototype';

function problem(path, detail) {
  throw new Error(`${path}: ${detail}`);
}

function object(value, path) {
  if (value === null || typeof value !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    problem(path, 'expected a plain object');
  }
  return value;
}

function array(value, path, max) {
  if (!Array.isArray(value) || value.length > max) {
    problem(path, `expected an array with at most ${max} entries`);
  }
  return value;
}

function string(value, path, max = 256, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > max ||
      (!allowEmpty && !value.trim()) || value.includes('\0')) {
    problem(path, `expected ${allowEmpty ? 'a' : 'nonempty'} text value of at most ${max} characters`);
  }
  return value;
}

function id(value, path) {
  string(value, path, 128);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(value) || forbiddenKey(value)) {
    problem(path, 'invalid ID');
  }
  return value;
}

function number(value, path, min = -Infinity, max = Infinity, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    problem(path, Number.isFinite(min) && Number.isFinite(max)
      ? `expected a finite ${integer ? 'integer' : 'number'} between ${min} and ${max}`
      : 'expected a finite number');
  }
  return Object.is(value, -0) ? 0 : value;
}

// Keep optional backend metadata as inert JSON. Sorting object keys gives
// stable file diffs while preserving order where it affects the circuit.
function jsonValue(value, path, depth = 0) {
  if (depth > 16) problem(path, 'metadata is nested too deeply');
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return number(value, path);
  if (typeof value === 'string') return string(value, path, MAX_PROJECT_BYTES, true);
  if (Array.isArray(value)) {
    return array(value, path, 20_000).map((entry, index) => jsonValue(entry, `${path}[${index}]`, depth + 1));
  }
  const record = object(value, path);
  return Object.fromEntries(Object.keys(record).sort().map(key => {
    string(key, `${path} key`, 256);
    if (forbiddenKey(key)) problem(`${path}.${key}`, 'reserved key');
    return [key, jsonValue(record[key], `${path}.${key}`, depth + 1)];
  }));
}

function unique(value, ids, path) {
  const key = id(value, path);
  if (ids.has(key)) problem(path, `duplicate ID "${key}"`);
  ids.add(key);
  return key;
}

function normalPart(value, index, ids) {
  const path = `parts[${index}]`;
  const part = object(value, path);
  const key = unique(part.id, ids, `${path}.id`);
  const type = string(part.type, `${path}.type`);
  if (!Object.hasOwn(catalog, type)) problem(`${path}.type`, `unknown component "${type}"`);
  const props = jsonValue(object(part.props ?? {}, `${path}.props`), `${path}.props`);
  if (Object.hasOwn(sensorTypes, type)) {
    try { validateSensorProps(type, props); }
    catch (error) { problem(`${path}.props`, error.message); }
  }
  const result = {
    id: key,
    type,
    x: number(part.x, `${path}.x`, -1_000_000, 1_000_000),
    y: number(part.y, `${path}.y`, -1_000_000, 1_000_000),
    props,
  };
  if (Object.hasOwn(part, 'name')) {
    try {
      const name = normalizeComponentName(part.name);
      if (name) result.name = name;
    } catch (error) {
      problem(`${path}.name`, error.message);
    }
  }
  if (Object.hasOwn(part, 'label')) result.label = string(part.label, `${path}.label`);
  if (type === 'fpga') {
    const source = Object.hasOwn(part, 'source') ? part.source : props.source;
    if (source !== undefined) {
      result.source = string(source, `${path}.source`, MAX_HDL_BYTES, true);
      if (encoder.encode(result.source).length > MAX_HDL_BYTES) problem(`${path}.source`, 'HDL exceeds 256 KiB');
    }
    for (const field of ['top', 'reference']) {
      const setting = Object.hasOwn(part, field) ? part[field] : props[field];
      if (setting !== undefined) result[field] = string(setting, `${path}.${field}`, 256, field === 'top');
    }
    for (const field of ['source', 'top', 'reference']) delete props[field];
    for (const [field, min, max] of [
      ['clockHz', 1000, 200_000_000], ['resetCycles', 1, 64], ['tailCycles', 0, 256], ['gpioMask', 0, 255],
    ]) {
      const setting = Object.hasOwn(props, field) ? props[field] : part[field];
      if (setting !== undefined) props[field] = number(setting, `${path}.props.${field}`, min, max, true);
    }
    result.props = jsonValue(props, `${path}.props`);
  }
  if (type === 'iqSource') {
    const samples = Object.hasOwn(part, 'samples') ? part.samples : props.samples;
    if (samples !== undefined) {
      result.samples = array(samples, `${path}.samples`, 8192).map((pair, sample) => {
        const label = `${path}.samples[${sample}]`;
        if (!Array.isArray(pair) || pair.length !== 2) problem(label, 'expected an I/Q pair');
        return pair.map((lane, axis) => number(lane, `${label}[${axis}]`, -32768, 32767, true));
      });
    }
    delete props.samples;
  }
  return result;
}

function endpoint(value, parts, path) {
  if (!Array.isArray(value) || value.length !== 2) problem(path, 'expected [partId, pin]');
  const part = parts.get(id(value[0], `${path}[0]`));
  if (!part) problem(path, `unknown part "${value[0]}"`);
  if (!catalog[part.type].pins.includes(value[1])) problem(path, `unknown pin "${value[1]}" on "${part.id}"`);
  return [...value];
}

function normalWires(value, parts) {
  const wires = array(value, 'wires', 8_000);
  const ids = new Set();
  wires.forEach((wire, index) => {
    object(wire, `wires[${index}]`);
    if (Object.hasOwn(wire, 'id')) unique(wire.id, ids, `wires[${index}].id`);
  });
  let next = 1;
  return wires.map((wire, index) => {
    const path = `wires[${index}]`;
    let key = wire.id;
    if (key === undefined) {
      while (ids.has(`wire-${next}`)) next += 1;
      key = `wire-${next++}`;
      ids.add(key);
    }
    const from = endpoint(wire.from, parts, `${path}.from`);
    const to = endpoint(wire.to, parts, `${path}.to`);
    const color = wire.color ?? '#80728e';
    if (typeof color !== 'string' || !/^#(?:[a-fA-F0-9]{3,4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(color)) {
      problem(`${path}.color`, 'expected a hex color');
    }
    const result = { id: key, from, to, color };
    for (const field of ['lengthM', 'lossPerM']) {
      if (Object.hasOwn(wire, field)) result[field] = number(wire[field], `${path}.${field}`, 0);
    }
    return result;
  });
}

function normalRfReplay(value, parts) {
  const replay = object(value, 'rfReplay');
  const txId = id(replay.txId, 'rfReplay.txId');
  // Keep the intended transmitter if it was removed. The UI will require
  // an explicit new selection instead of switching to another radio.
  if (parts.has(txId) && parts.get(txId).type !== 'usrp') {
    problem('rfReplay.txId', 'expected a virtual USRP');
  }
  const result = {
    source: replay.source,
    txId,
    sampleRate: number(replay.sampleRate, 'rfReplay.sampleRate', 2001, 100000000, true),
  };
  if (replay.source === 'external-sc16') {
    if (typeof replay.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(replay.sha256)) {
      problem('rfReplay.sha256', 'expected a lowercase SHA-256 digest');
    }
    result.sha256 = replay.sha256;
  } else if (replay.source === 'pairs') {
    result.pairs = array(replay.pairs, 'rfReplay.pairs', MAX_TYPED_PAIRS).map((pair, i) => {
      const path = 'rfReplay.pairs[' + i + ']';
      if (array(pair, path, 2).length !== 2) problem(path, 'expected an I,Q pair');
      return pair.map(value => number(value, path));
    });
    if (!result.pairs.length) problem('rfReplay.pairs', 'expected at least one pair');
  } else if (replay.source === 'tones') {
    result.length = number(replay.length, 'rfReplay.length', 1, MAX_PAIRS, true);
    result.tones = array(replay.tones, 'rfReplay.tones', MAX_TONES).map((item, i) => {
      const path = 'rfReplay.tones[' + i + ']';
      const tone = object(item, path);
      return {
        frequencyHz: number(tone.frequencyHz, path + '.frequencyHz'),
        amplitudeDbfs: number(tone.amplitudeDbfs, path + '.amplitudeDbfs'),
        phaseDeg: number(tone.phaseDeg, path + '.phaseDeg'),
      };
    });
    if (!result.tones.length) problem('rfReplay.tones', 'expected at least one tone');
  } else if (replay.source !== 'bundled') {
    problem('rfReplay.source', 'expected external-sc16, bundled, pairs or tones');
  }
  return result;
}

/** Normalize the current workbench state or a previous browser save. */
export function migrateProject(value) {
  const project = object(value, 'project');
  if (Object.hasOwn(project, 'format') || Object.hasOwn(project, 'version')) {
    if (project.format !== 'fluxbench') problem('format', 'expected "fluxbench"');
    if (project.version !== 1) problem('version', 'unsupported project version. Expected version 1');
  }
  const ids = new Set();
  const parts = array(project.parts, 'parts', 2000).map((part, index) => normalPart(part, index, ids));
  const byId = new Map(parts.map(part => [part.id, part]));
  const scripts = object(project.scripts ?? {}, 'scripts');
  const sortedScripts = Object.keys(scripts).sort().map(key => {
    const path = `scripts.${key}`;
    const board = byId.get(id(key, path));
    if (!board || !['arduino', 'esp32'].includes(board.type)) {
      problem(path, 'expected an Arduino or ESP32 present in this project');
    }
    return [key, string(scripts[key], path, MAX_PROJECT_BYTES, true)];
  });
  const result = {
    format: 'fluxbench',
    version: 1,
    name: string(project.name ?? 'RF Control', 'name'),
    parts,
    wires: normalWires(project.wires, byId),
    scripts: Object.fromEntries(sortedScripts),
  };
  if (Object.hasOwn(project, 'code')) result.code = string(project.code, 'code', MAX_PROJECT_BYTES, true);
  result.scenario = jsonValue(object(project.scenario ?? DEFAULT_SCENARIO, 'scenario'), 'scenario');
  for (const field of ['profiles', 'backends']) {
    if (Object.hasOwn(project, field)) result[field] = jsonValue(object(project[field], field), field);
  }
  if (Object.hasOwn(project, 'rfReplay')) result.rfReplay = normalRfReplay(project.rfReplay, byId);
  return result;
}

function validateSize(text) {
  if (text.length > MAX_PROJECT_BYTES || encoder.encode(text).length > MAX_PROJECT_BYTES) {
    problem('project', 'file exceeds the 5 MB limit');
  }
}

export function parseProject(text) {
  if (typeof text !== 'string') problem('project', 'expected JSON text');
  validateSize(text);
  let project;
  try {
    project = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    problem('project', 'invalid JSON');
  }
  object(project, 'project');
  if (project.format !== 'fluxbench' || !Object.hasOwn(project, 'version')) {
    problem('format', 'expected a versioned Fluxbench project');
  }
  return migrateProject(project);
}

export function serializeProject(state) {
  const text = `${JSON.stringify(migrateProject(state), null, 2)}\n`;
  validateSize(text);
  return text;
}
