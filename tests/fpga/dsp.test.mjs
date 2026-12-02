import assert from "node:assert/strict";
import test from "node:test";

import {
  firReference,
  parseIqCsv,
  parseIqSc16,
  spectrum,
} from "../../dist/fpga/iq.js";

test("CSV and little-endian sc16 imports preserve signed int16 I/Q", () => {
  assert.deepEqual(parseIqCsv("\ufeff I, Q\r\n-32768, 32767\r\n0, -1\r\n"), [
    [-32768, 32767],
    [0, -1],
  ]);
  assert.deepEqual(parseIqCsv("\n\n"), []);

  const backing = new Uint8Array(12);
  const view = new DataView(backing.buffer);
  view.setInt16(2, -32768, true);
  view.setInt16(4, 32767, true);
  view.setInt16(6, -1234, true);
  view.setInt16(8, 5678, true);
  assert.deepEqual(parseIqSc16(backing.subarray(2, 10)), [
    [-32768, 32767],
    [-1234, 5678],
  ]);
});

test("I/Q imports reject malformed, out-of-range and oversized input", () => {
  assert.throws(() => parseIqCsv("1\n"), /exactly two columns/i);
  assert.throws(() => parseIqCsv("1.5,2\n"), /signed integer/i);
  assert.throws(() => parseIqCsv("32768,0\n"), /between -32768 and 32767/i);
  assert.throws(() => parseIqCsv(`${"0,0\n".repeat(8192)}0,0\n`), /8192/);
  assert.throws(() => parseIqSc16(new ArrayBuffer(3)), /multiple of four/i);
  assert.throws(() => parseIqSc16(new ArrayBuffer((8192 + 1) * 4)), /8192/);
});

function complexTone(length, bin, amplitude) {
  return Array.from({ length }, (_, index) => {
    const phase = 2 * Math.PI * bin * index / length;
    return [Math.round(amplitude * Math.cos(phase)), Math.round(amplitude * Math.sin(phase))];
  });
}

function peak(points) {
  return points.reduce((best, point) => point.dbfs > best.dbfs ? point : best);
}

test("complex FFT uses signed frequency coordinates and consistent dBFS", () => {
  const length = 256;
  const sampleRate = 1_024_000;
  const positive = peak(spectrum(complexTone(length, 8, 32767), sampleRate));
  const negative = peak(spectrum(complexTone(length, -24, 32767), sampleRate));
  assert.equal(positive.frequencyHz, 32_000);
  assert.equal(negative.frequencyHz, -96_000);
  assert.ok(positive.dbfs <= 0 && positive.dbfs > -0.001, `${positive.dbfs} dBFS`);

  const full = peak(spectrum(complexTone(length, 8, 32767), sampleRate));
  const attenuated = peak(spectrum(complexTone(length, 8, 16384), sampleRate));
  assert.ok(Math.abs((full.dbfs - attenuated.dbfs) - 6.0203) < 0.002);
  assert.equal(spectrum([], sampleRate).length, 0);
});

test("arbitrary record lengths still use the correct complex transform", () => {
  const points = spectrum(complexTone(15, 4, 12000), 1500);
  assert.equal(points.length, 15);
  assert.equal(peak(points).frequencyHz, 400);
});

test("FIR reference is causal and floors signed arithmetic shifts", () => {
  assert.deepEqual(firReference([
    [-1, -16],
    [32767, -32768],
    [0, 0],
    [32767, -32768],
    [32767, -32768],
  ]), [
    [-1, -1],
    [2047, -2052],
    [8191, -8198],
    [14335, -14340],
    [18431, -18433],
  ]);
});
