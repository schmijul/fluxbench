#!/usr/bin/env node
// Send complex samples through one or more bounded Workbench projects.
// Request on stdin:  uint32 LE header length, JSON header, float64 LE I/Q pairs.
// Response on stdout: uint32 LE header length, JSON header, then per case the
// float64 LE I/Q output and, with sc16, the int16 LE interleaved RX codes.
// Sketches and optional backend metadata are parsed as data, never executed.
import { endianness } from 'node:os';
import { IQ_LIMITS, runIqChannel } from '../dist/rf-link/iq-channel.mjs';
import { MAX_PROJECT_BYTES, parseProject } from '../dist/project/codec.js';

const MAX_HEADER_BYTES = 16_000_000;
const MAX_REQUEST_BYTES = 4 + MAX_HEADER_BYTES + IQ_LIMITS.maxSamples * 16;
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
  return Buffer.concat(chunks);
}

function project(value) {
  if (!plainObject(value)) throw new Error('Expected a project object');
  if (value.parts?.length > MAX_PARTS || value.wires?.length > MAX_WIRES) {
    throw new Error(`At most ${MAX_PARTS} parts and ${MAX_WIRES} wires allowed`);
  }
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > MAX_PROJECT_BYTES) throw new Error(`Project exceeds ${MAX_PROJECT_BYTES} bytes`);
  return parseProject(text);
}

function respond(buffer) {
  if (buffer.length < 4) throw new Error('Request is missing its header');
  const headerBytes = buffer.readUInt32LE(0);
  if (headerBytes > MAX_HEADER_BYTES || 4 + headerBytes > buffer.length) throw new Error('Invalid request header length');
  let request;
  try { request = JSON.parse(buffer.subarray(4, 4 + headerBytes).toString('utf8')); }
  catch { throw new Error('Invalid request JSON'); }
  const batch = plainObject(request) && Object.hasOwn(request, 'projects');
  const allowed = ['schemaVersion', batch ? 'projects' : 'project', 'options', 'sampleCount'];
  if (!plainObject(request) || request.schemaVersion !== 1 || Object.keys(request).some(key => !allowed.includes(key))) {
    throw new Error('Expected schemaVersion 1, a project or projects, options and sampleCount');
  }
  const count = request.sampleCount;
  if (!Number.isInteger(count) || count < 1 || count > IQ_LIMITS.maxSamples) throw new Error(`sampleCount must be 1–${IQ_LIMITS.maxSamples}`);
  if (buffer.length - 4 - headerBytes !== count * 16) throw new Error('Sample payload does not match sampleCount');
  const projects = batch ? request.projects : [request.project];
  if (!Array.isArray(projects) || projects.length < 1 || projects.length > IQ_LIMITS.maxCases) {
    throw new Error(`Expected 1–${IQ_LIMITS.maxCases} projects`);
  }
  if (projects.length * count > IQ_LIMITS.maxBatchSamples) throw new Error(`Batch exceeds ${IQ_LIMITS.maxBatchSamples} output samples`);
  // Copy: a Float64Array view needs 8-byte alignment, which the header breaks.
  const samples = new Float64Array(count * 2);
  new Uint8Array(samples.buffer).set(buffer.subarray(4 + headerBytes));
  const results = projects.map((value, index) => {
    try { return runIqChannel(project(value), samples, request.options); }
    catch (error) { throw new Error(`${batch ? `projects[${index}]: ` : ''}${error.message || error}`); }
  });
  const header = Buffer.from(JSON.stringify({ schemaVersion: 1, results: results.map(result => result.info) }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const blocks = [length, header];
  for (const result of results) {
    blocks.push(Buffer.from(result.samples.buffer));
    if (result.sc16) blocks.push(Buffer.from(result.sc16.buffer));
  }
  return blocks;
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required');
  if (endianness() !== 'LE') throw new Error('A little-endian host is required');
  for (const block of respond(await input())) process.stdout.write(block);
} catch (error) {
  process.stderr.write(JSON.stringify({ schemaVersion: 1, error: String(error.message || error) }) + '\n');
  process.exitCode = 1;
}
