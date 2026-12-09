#!/usr/bin/env node
// A bounded, local stdin/stdout bridge to the same RF model as the browser.
import { runRfLink } from '../dist/rf-link/model.mjs';

async function input() {
  let size = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 65536) throw new Error('Request exceeds 65536 bytes');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required');
  const request = await input();
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
      request.schemaVersion !== 1 || !request.options || typeof request.options !== 'object' ||
      Array.isArray(request.options) || Object.keys(request).some(k => k !== 'schemaVersion' && k !== 'options')) {
    throw new Error('Expected schemaVersion 1 and an options object');
  }
  process.stdout.write(JSON.stringify(runRfLink(request.options)) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({schemaVersion: 1, error: String(error.message || error)}) + '\n');
  process.exitCode = 1;
}
