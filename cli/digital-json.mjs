#!/usr/bin/env node
// Local, bounded workbench logic runner. No network or arbitrary code evaluation.
import { parseProject } from '../dist/project/codec.js';
import { compileSketch, DEFAULT_SKETCH } from '../dist/runtime.js';
import { readInput, solve } from '../dist/data.js';
import { sensorTypes, validateSensorProps } from '../dist/bench/sensors.js';

const MAX_BYTES = 5_200_000;
const MAX_STEPS = 128;
const MAX_PARTS = 32;
const MAX_WIRES = 128;
const MAX_ADVANCE = 60_000;
const MAX_TOTAL = 600_000;
const SUPPORTED_PARTS = new Set(['arduino', 'esp32', 'button', 'led', 'buzzer', ...Object.keys(sensorTypes)]);
const DEFAULT_ESP = 'void setup() {\n  pinMode(2, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(2, HIGH);\n  delay(500);\n  digitalWrite(2, LOW);\n  delay(500);\n}';
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const onlyKeys = (obj, keys) => Object.keys(obj).every(k => keys.includes(k));

async function input() {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_BYTES) throw new Error(`Request exceeds ${MAX_BYTES} bytes`);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Invalid request JSON'); }
}

function run(request) {
  if (!plainObject(request) || request.schemaVersion !== 1 ||
      !plainObject(request.project) || !Array.isArray(request.steps) ||
      !onlyKeys(request, ['schemaVersion', 'project', 'steps']))
    throw new Error('Expected schemaVersion 1, a project object, and steps array');
  if (request.steps.length > MAX_STEPS) throw new Error(`At most ${MAX_STEPS} steps allowed`);
  const state = parseProject(JSON.stringify(request.project));
  if (state.parts.length > MAX_PARTS || state.wires.length > MAX_WIRES)
    throw new Error(`At most ${MAX_PARTS} parts and ${MAX_WIRES} wires allowed`);
  if (state.parts.some(p => !SUPPORTED_PARTS.has(p.type)))
    throw new Error('Digital runner supports Arduino, ESP32, buttons, LEDs, buzzers, and supported sensors');
  const boards = state.parts.filter(p => p.type === 'arduino' || p.type === 'esp32');
  const buttonIds = new Set(state.parts.filter(p => p.type === 'button').map(p => p.id));
  const sensorParts = new Map(state.parts.filter(p => Object.hasOwn(sensorTypes, p.type)).map(p => [p.id, p]));
  const sensorSettings = new Map();
  const machines = new Map(boards.map(board => {
    const source = state.scripts[board.id] ?? (board.type === 'arduino'
      ? (state.code || DEFAULT_SKETCH) : DEFAULT_ESP);
    return [board.id, compileSketch(source)];
  }));
  const inputs = Object.create(null);
  const states = [];
  let elapsed = 0;
  for (const [index, step] of request.steps.entries()) {
    if (!plainObject(step) || !onlyKeys(step, ['advanceMs', 'buttons', 'sensors']) ||
        !Number.isInteger(step.advanceMs) || step.advanceMs < 0 || step.advanceMs > MAX_ADVANCE)
      throw new Error(`Step ${index}: advanceMs must be an integer from 0 to ${MAX_ADVANCE}`);
    const buttons = step.buttons ?? {};
    if (!plainObject(buttons)) throw new Error(`Step ${index}: buttons must be an object`);
    for (const [id, value] of Object.entries(buttons)) {
      if (!buttonIds.has(id) || typeof value !== 'boolean')
        throw new Error(`Step ${index}: unknown button or non-boolean value for "${id}"`);
      inputs[id] = value ? 1 : 0;
    }
    const sensors = step.sensors === undefined ? {} : step.sensors;
    if (!plainObject(sensors)) throw new Error(`Step ${index}: sensors must be an object`);
    for (const [id, props] of Object.entries(sensors)) {
      const part = sensorParts.get(id);
      if (!part) throw new Error(`Step ${index}: unknown sensor "${id}"`);
      if (!plainObject(props)) throw new Error(`Step ${index}: sensor "${id}" properties must be an object`);
      try {
        validateSensorProps(part.type, props);
      } catch (error) {
        throw new Error(`Step ${index}: sensor "${id}": ${error.message}`);
      }
      sensorSettings.set(id, {...(sensorSettings.get(id) ?? part.props), ...props});
    }
    elapsed += step.advanceMs;
    if (elapsed > MAX_TOTAL) throw new Error(`Total simulated duration exceeds ${MAX_TOTAL} ms`);
    const parts = state.parts.map(part => sensorSettings.has(part.id)
      ? {...part, props: sensorSettings.get(part.id)} : part);
    const current = {...state, parts, inputs};
    const outputs = Object.fromEntries(boards.map(board =>
      [board.id, machines.get(board.id).advance(step.advanceMs, (pin, time, kind) => readInput(current, board.id, pin, kind))]));
    const result = solve(current, outputs);
    const serial = Object.fromEntries(boards.map(board =>
      [board.id, machines.get(board.id).serialLines()]));
    states.push({
      timeMs: elapsed, outputs, active: result.active, warnings: result.warnings,
      sensors: result.sensors, serial,
    });
  }
  return {schemaVersion: 1, states};
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required');
  process.stdout.write(JSON.stringify(run(await input())) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({schemaVersion: 1, error: String(error.message || error)}) + '\n');
  process.exitCode = 1;
}
