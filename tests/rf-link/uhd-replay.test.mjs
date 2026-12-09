import test from 'node:test';
import assert from 'node:assert/strict';
import {exampleSc16, simulateSc16, plotPath} from '../../dist/rf-link/uhd-replay.mjs';
import {parseIqSc16} from '../../dist/fpga/iq.js';

test('SC16 byte order, finite tone input, bandwidth and gain are mathematically consistent', () => {
  const b = exampleSc16();
  assert.equal(b.length, 8192);
  assert.deepEqual(parseIqSc16(b)[0], [18000, 0]);
  const narrow = simulateSc16(b, 80000);
  const wide = simulateSc16(b, 300000);
  const boosted = simulateSc16(b, 80000, 6);
  assert.equal(narrow.sampleCount, 2048);
  assert.ok(Math.abs(narrow.inputDbfs - (-8.2129)) < .001);
  assert.ok(wide.outputDbfs - narrow.outputDbfs > 2.9);
  assert.ok(Math.abs(boosted.outputDbfs - narrow.outputDbfs - 6) < 1e-10);
  assert.notEqual(plotPath(narrow.input), plotPath(narrow.output));
});

test('reject invalid samples, sizes, filter settings and expose silence correctly', () => {
  assert.throws(() => simulateSc16(new Uint8Array([]),80000),/empty/);
  assert.throws(() => simulateSc16(new Uint8Array(3),80000),/multiple of four/);
  assert.throws(() => simulateSc16(new Uint8Array(8193 * 4),80000),/8192/);
  assert.throws(() => simulateSc16(exampleSc16(), 500000),/Cutoff/);
  assert.throws(() => simulateSc16(exampleSc16(), 80000, 13),/Gain/);
  assert.throws(() => simulateSc16(exampleSc16(), 80000, 0, 100000),/half the sample rate/);
  assert.throws(() => simulateSc16(exampleSc16(), 1000, 0, 0),/Sample rate/);
  const silence = simulateSc16(new Uint8Array(64),80000);
  assert.equal(silence.inputDbfs, -Infinity);
  assert.equal(silence.outputDbfs, -Infinity);
});
