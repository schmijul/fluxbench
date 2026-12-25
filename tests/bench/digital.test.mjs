import test from 'node:test';
import assert from 'node:assert/strict';
import { readDigitalPin } from '../../dist/bench/logic.js';
import { createButtonLedExample, BUTTON_LED_SKETCH } from '../../dist/examples/button-led.js';
import { connectionError, readInput, solve } from '../../dist/data.js';
import { compileSketch } from '../../dist/runtime.js';
import { parseProject, serializeProject } from '../../dist/project/codec.js';
const uno = 'button-led-uno', button = 'button-led-button', led = 'button-led-led';
const status = (p, o, id, pin) => readDigitalPin(p, o, id, pin).status;

test('button fixture runs the editable sketch and observes press and release', () => {
  const p = createButtonLedExample(), runtime = compileSketch(p.scripts[uno]);
  for (const w of p.wires) assert.equal(connectionError({...p, wires: []}, w.from, w.to), null);
  for (const pressed of [false, true, false]) {
    p.inputs = {[button]: pressed};
    const pins = runtime.advance(20, n => readInput(p, uno, n));
    const outputs = {[uno]: pins};
    assert.equal(status(p, outputs, button, 'OUT'), pressed ? 'high' : 'low');
    assert.equal(status(p, outputs, uno, 'D2'), pressed ? 'high' : 'low');
    assert.equal(status(p, outputs, uno, 'D13'), pressed ? 'high' : 'low');
    assert.equal(status(p, outputs, led, 'A'), pressed ? 'high' : 'low');
    assert.equal(Boolean(solve(p, outputs).active[led]), pressed);
  }
});
test('observed drive is not equivalent to a grounded LED', () => {
  const p = createButtonLedExample(); p.wires.pop();
  const outputs = {[uno]: {13: 1}};
  assert.equal(status(p, outputs, led, 'A'), 'high');
  assert.equal(Boolean(solve(p, outputs).active[led]), false);
  assert.match(readDigitalPin(p, outputs, led, 'A').detail, /ground/i);
});
test('low, absent and unsupported are distinct; opposing input and output conflict', () => {
  const p = createButtonLedExample(); p.inputs = {[button]: true};
  assert.equal(status(p, {}, uno, 'D13'), 'undriven');
  assert.equal(status(p, {[uno]: {13: 0}}, uno, 'D13'), 'low');
  assert.equal(status(p, {[uno]: {2: 0}}, uno, 'D2'), 'conflict');
  assert.equal(status(p, {}, uno, 'D2'), 'high');
  assert.equal(status(p, {}, led, 'K'), 'unsupported');
  assert.equal(status(p, {}, 'missing', 'D2'), 'unsupported');
});
test('pin mode releases the strong drive without losing the latch; pull-up is not a strong driver', () => {
  const runtime = compileSketch(`void setup() {
    digitalWrite(13, HIGH);
    delay(5);
    pinMode(13, OUTPUT);
    delay(5);
    pinMode(13, INPUT);
    delay(5);
    pinMode(13, OUTPUT);
    delay(5);
    pinMode(13, INPUT_PULLUP);
    delay(5);
    digitalWrite(13, LOW);
    pinMode(13, OUTPUT);
  } void loop() { delay(100); }`);
  assert.deepEqual([0,5,5,5,5,5].map(ms => runtime.advance(ms)), [{}, {13:1}, {}, {13:1}, {}, {13:0}]);
});
test('fixture survives serialization and is independent', () => {
  const p = createButtonLedExample(), restored = parseProject(serializeProject(p));
  assert.equal(restored.name, 'Button and LED');
  assert.equal(restored.scripts[uno], BUTTON_LED_SKETCH);
  assert.equal(serializeProject(restored), serializeProject(p));
  p.parts[0].props.voltage = 99;
  assert.equal(createButtonLedExample().parts[0].props.voltage, 5);
});
