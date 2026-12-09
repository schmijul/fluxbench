#!/usr/bin/env node
// Read a bounded workbench project and run the same scalar RF solver as the GUI.
// Sketches and optional backend metadata are parsed as data, never executed.
import { solve } from '../dist/data.js';
import { MAX_PROJECT_BYTES, parseProject } from '../dist/project/codec.js';

const MAX_REQUEST_BYTES = MAX_PROJECT_BYTES + 200;
const MAX_PARTS = 32;
const MAX_WIRES = 128;
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

async function input() {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_REQUEST_BYTES) throw new Error(`Request exceeds ${MAX_REQUEST_BYTES} bytes`);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('Invalid request JSON'); }
}

function run(request) {
  if (!plainObject(request) || request.schemaVersion !== 1 || !plainObject(request.project) ||
      Object.keys(request).some(key => key !== 'schemaVersion' && key !== 'project')) {
    throw new Error('Expected schemaVersion 1 and a project object');
  }
  if (request.project.parts?.length > MAX_PARTS || request.project.wires?.length > MAX_WIRES) {
    throw new Error(`At most ${MAX_PARTS} parts and ${MAX_WIRES} wires allowed`);
  }
  const state = parseProject(JSON.stringify(request.project));
  const { received, filterInputs, rfAirPaths = {}, rfWireSignals, warnings } = solve(state);
  return {
    schemaVersion: 1,
    received,
    filterInputs,
    rfAirPaths,
    rfWireSignals: Object.fromEntries([...rfWireSignals].map(([wire, reading]) => [wire.id, reading])),
    warnings,
  };
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required');
  process.stdout.write(JSON.stringify(run(await input())) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({schemaVersion: 1, error: String(error.message || error)}) + '\n');
  process.exitCode = 1;
}
