import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlinkExample, BLINK_SKETCH } from '../../dist/examples/blink.js';
import { solve } from '../../dist/data.js';
import { compileSketch } from '../../dist/runtime.js';
import { parseProject, serializeProject } from '../../dist/project/codec.js';

const ground = { from: ['blink-uno', 'GND'], to: ['blink-led', 'K'], color: '#64748b' };
const ledAt = (project, pins) => Boolean(solve(project, { 'blink-uno': pins }).active['blink-led']);

test('Blink needs ground even when D13 is high', () => {
  const project = createBlinkExample();
  const runtime = compileSketch(project.scripts['blink-uno']);
  const pins = runtime.advance(0);
  assert.equal(pins[13], 1);
  assert.equal(ledAt(project, pins), false);
  project.wires.push(ground);
  assert.equal(ledAt(project, pins), true);
  assert.equal(ledAt(project, runtime.advance(999)), true);
  assert.equal(ledAt(project, runtime.advance(1)), false);
  assert.equal(ledAt(project, runtime.advance(1000)), true);
});

test('editing delay in the sketch changes the switching time', () => {
  const project = createBlinkExample();
  project.wires.push(ground);
  project.scripts['blink-uno'] = BLINK_SKETCH.replace('delay(1000)', 'delay(250)');
  const runtime = compileSketch(project.scripts['blink-uno']);
  assert.equal(ledAt(project, runtime.advance(0)), true);
  assert.equal(ledAt(project, runtime.advance(249)), true);
  assert.equal(ledAt(project, runtime.advance(1)), false);
  assert.equal(ledAt(project, runtime.advance(999)), false);
  assert.equal(ledAt(project, runtime.advance(1)), true);
});

test('example is independent and survives portable serialization', () => {
  const project = createBlinkExample();
  const reopened = parseProject(serializeProject(project));
  assert.equal(reopened.name, 'Arduino Blink');
  assert.equal(reopened.scripts['blink-uno'], BLINK_SKETCH);
  assert.deepEqual(reopened.wires.map(({ id, ...wire }) => wire), project.wires);
  assert.equal(serializeProject(reopened), serializeProject(project));
  project.parts[0].props.voltage = 99;
  assert.equal(createBlinkExample().parts[0].props.voltage, 5);
});
