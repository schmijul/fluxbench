import assert from "node:assert/strict";
import test from "node:test";

import { compileSketch } from "../../dist/runtime.js";

test("analog reads return ADC counts and support voltage calculations in locals", () => {
  const machine = compileSketch(`
    void setup() { pinMode(7, OUTPUT); }
    void loop() {
      int reading = analogRead(A0);
      float volts = reading * 5.0 / 1023;
      delay(5);
      if (volts > 2.5) digitalWrite(7, HIGH);
      else digitalWrite(7, LOW);
      delay(5);
    }
  `);
  const reads = [];
  const input = (pin, now, kind) => {
    reads.push([pin, now, kind]);
    return now === 0 ? 512 : 511;
  };
  assert.deepEqual(machine.advance(0, input), { 7: 0 });
  assert.deepEqual(machine.advance(5, input), { 7: 1 });
  assert.deepEqual(machine.advance(10, input), { 7: 0 });
  assert.deepEqual(reads, [[14, 0, "analog"], [14, 10, "analog"]]);
});

test("numeric analog channels map to Uno pins and digital reads keep their callback signature", () => {
  const machine = compileSketch(`
    void setup() {
      pinMode(A5, OUTPUT);
      if (analogRead(5) == 1023 && digitalRead(5)) digitalWrite(A5, HIGH);
    }
    void loop() {}
  `);
  const reads = [];
  assert.deepEqual(machine.advance(0, (...args) => {
    reads.push(args);
    return args[2] === "analog" ? 1023 : 1;
  }), { 19: 1 });
  assert.deepEqual(reads, [[19, 0, "analog"], [5, 0]]);
});

test("missing analog input defaults to zero even with a digital output on the same pin", () => {
  const source = `
    void setup() {
      pinMode(A0, OUTPUT);
      digitalWrite(A0, HIGH);
      pinMode(7, OUTPUT);
      digitalWrite(7, analogRead(A0));
    }
    void loop() {}
  `;
  assert.deepEqual(compileSketch(source).advance(0), { 7: 0, 14: 1 });
  assert.deepEqual(compileSketch(source).advance(0, () => undefined), { 7: 0, 14: 1 });
});

test("local variables are scoped and analog expressions are validated at compile time", () => {
  const machine = compileSketch(`
    void setup() {
      int reading = 2.9;
      { int reading = analogRead(A0); Serial.println(reading); }
      pinMode(7, OUTPUT);
      digitalWrite(7, reading == 2);
    }
    void loop() {}
  `);
  assert.deepEqual(machine.advance(0), { 7: 1 });
  assert.throws(() => compileSketch("void setup() { int reading = 1; } void loop() { Serial.println(reading); }"), /unknown identifier "reading"/);
  assert.throws(() => compileSketch("void setup() {} void loop() { int reading = analogRead(); }"), /expression analogRead\(\.\.\.\) is not supported/);
  assert.throws(() => compileSketch("const int reading = analogRead(A0); void setup() {} void loop() {}"), /analogRead\(\) is not allowed in a constant declaration/);
});
