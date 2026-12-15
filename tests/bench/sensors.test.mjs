import assert from 'node:assert/strict';
import test from 'node:test';
import { sensorReading, sensorTypes, validateSensorProps } from '../../dist/bench/sensors.js';

test('sensor catalog has valid defaults and every sensor is inert without power', () => {
  assert.deepEqual(Object.keys(sensorTypes), [
    'tmp36', 'ldr', 'potentiometer', 'ntc', 'soilMoisture', 'pir', 'tilt', 'hall', 'joystick',
  ]);
  for (const [type, spec] of Object.entries(sensorTypes)) {
    assert.equal(spec.category, 'Sensors');
    validateSensorProps(type, spec.props);
    const reading = sensorReading(type);
    assert.equal(reading.powered, false);
    assert.equal(reading.supplyV, 0);
    assert.deepEqual(Object.keys(reading.outputs), spec.pins.slice(1, -1));
    for (const output of Object.values(reading.outputs)) {
      assert.deepEqual(output, { voltage: 0, adc: 0, level: 0 });
    }
  }
});

test('sensor properties admit partial overrides and reject invalid values', () => {
  assert.doesNotThrow(() => validateSensorProps('joystick', { y: -50 }));
  assert.throws(() => validateSensorProps('toString', {}), /Unknown sensor type/);
  assert.throws(() => validateSensorProps('tmp36', { unknown: 1 }), /Unknown property/);
  for (const temperatureC of ['25', NaN, Infinity, -41, 126]) {
    assert.throws(() => validateSensorProps('tmp36', { temperatureC }), /Invalid/);
  }
  assert.throws(() => validateSensorProps('tmp36', null), /must be an object/);
  assert.throws(() => validateSensorProps('pir', { motion: 0.5 }), /Invalid/);
  assert.throws(() => sensorReading('tmp36', {}, -1), /Sensor supply/);
});

test('analog sensors use a fixed 5 V Uno ADC reference', () => {
  assert.deepEqual(sensorReading('tmp36', {}, 3.3).outputs.OUT, {
    voltage: 0.72, adc: 147, level: 0,
  });
  assert.equal(sensorReading('tmp36', { temperatureC: 30 }, 5).outputs.OUT.adc, 163);
  assert.equal(sensorReading('potentiometer', { position: 100 }, 5).outputs.OUT.adc, 1023);
  assert.equal(sensorReading('potentiometer', { position: 100 }, 3.3).outputs.OUT.adc, 675);
  assert.equal(sensorReading('soilMoisture', { moisture: 25 }, 5).outputs.OUT.voltage, 1.25);
  assert.equal(sensorReading('ldr', { lightLux: 0 }, 5).outputs.OUT.voltage, 0);
  assert.equal(sensorReading('ldr', { lightLux: 100 }, 5).outputs.OUT.voltage, 2.5);
  assert.equal(sensorReading('ntc', { temperatureC: 25 }, 5).outputs.OUT.voltage, 2.5);
  assert.ok(sensorReading('ntc', { temperatureC: 35 }, 5).outputs.OUT.voltage > 2.5);
});

test('joystick axes are independent and digital switches return binary values', () => {
  const { X, Y } = sensorReading('joystick', { x: -100 }, 5).outputs;
  assert.equal(X.adc, 0);
  assert.equal(Y.adc, 512);

  for (const [type, key] of [['pir', 'motion'], ['tilt', 'tilted'], ['hall', 'magneticField']]) {
    assert.deepEqual(sensorReading(type, {}, 3.3).outputs.OUT, { voltage: 0, adc: 0, level: 0 });
    assert.deepEqual(sensorReading(type, { [key]: 1 }, 3.3).outputs.OUT, {
      voltage: 3.3, adc: 1, level: 1,
    });
  }
});
