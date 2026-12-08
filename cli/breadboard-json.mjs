#!/usr/bin/env node
// Local-only, bounded JSON bridge; no network listener.
import { createBreadboardSession } from '../dist/breadboard/experiment.mjs';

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

function run(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)
      || request.version !== 1 || !Array.isArray(request.actions))
    throw new Error('Expected version 1 and an actions array');
  if (request.actions.length > 256) throw new Error('At most 256 actions allowed');
  const board = createBreadboardSession();
  const states = [];
  for (const [index, item] of request.actions.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Action ' + index + ': expected an object');
    let state;
    if (item.action === 'press' && typeof item.pressed === 'boolean' &&
        Object.keys(item).every(k => k === 'action' || k === 'pressed')) state = board.press(item.pressed);
    else if (item.action === 'move_ground' && typeof item.hole === 'string' && /^GND(?:[1-9]|1[0-4])$/.test(item.hole) &&
             Object.keys(item).every(k => k === 'action' || k === 'hole')) state = board.moveGround(item.hole);
    else if (item.action === 'read' && Object.keys(item).length === 1) state = board.read();
    else throw new Error('Action ' + index + ': invalid action or arguments');
    states.push(state);
  }
  return {version: 1, states};
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or later is required');
  process.stdout.write(JSON.stringify(run(await input())) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({version: 1, error: String(error.message || error)}) + '\n');
  process.exitCode = 1;
}
