#!/usr/bin/env node
import {parseProject} from '../dist/project/codec.js';
import {solveWiredWorkbench} from '../dist/bench/wired-circuit.mjs';

try {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 5_000_000) throw Error('Project exceeds the 5 MB limit.');
    chunks.push(chunk);
  }
  const state = parseProject(Buffer.concat(chunks).toString('utf8'));
  process.stdout.write(JSON.stringify(solveWiredWorkbench(state)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
