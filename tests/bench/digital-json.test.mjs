import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createButtonLedExample } from '../../dist/examples/button-led.js';
import { serializeProject } from '../../dist/project/codec.js';

const cli = fileURLToPath(new URL('../../cli/digital-json.mjs', import.meta.url));
const project = JSON.parse(serializeProject(createButtonLedExample()));
const call = request => spawnSync(process.execPath, [cli], {
  input: JSON.stringify(request), encoding: 'utf8', timeout: 5000,
});
const request = steps => ({schemaVersion: 1, project, steps});

test('exported workbench project: real digital simulator LOW → HIGH → LOW', () => {
  const result = call(request([
    {advanceMs: 40},
    {advanceMs: 40, buttons: {'button-led-button': true}},
    {advanceMs: 40, buttons: {'button-led-button': false}},
  ]));
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout);
  assert.equal(response.schemaVersion, 1);
  assert.deepEqual(response.states.map(s => s.timeMs), [40, 80, 120]);
  assert.deepEqual(response.states.map(s => s.outputs['button-led-uno']['13']), [0, 1, 0]);
  assert.deepEqual(response.states.map(s => s.active['button-led-led']), [false, true, false]);
});

test('buttons retain state and runtime resumes rather than restarting', () => {
  const response = JSON.parse(call(request([
    {advanceMs: 40, buttons: {'button-led-button': true}},
    {advanceMs: 40},
  ])).stdout);
  assert.deepEqual(response.states.map(s => s.active['button-led-led']), [true, true]);
});

test('rejects invalid limits, fake buttons, malformed project and FPGA', () => {
  const bad = [
    request([{advanceMs: 60001}]),
    request([{advanceMs: 0, buttons: {missing: true}}]),
    request([{advanceMs: 0, buttons: {'button-led-button': 1}}]),
    {...request([]), project: {...project, version: 99}},
    request(Array.from({length: 129}, () => ({advanceMs: 0}))),
    {...request([]), project: {...project, parts: [{id:'fpga1', type:'fpga', x:0, y:0, props:{}}], wires:[], scripts:{}}},
  ];
  for (const x of bad) {
    const result = call(x);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(JSON.parse(result.stderr).schemaVersion, 1);
    assert.ok(JSON.parse(result.stderr).error);
    assert.equal(result.stdout, '');
  }
});
