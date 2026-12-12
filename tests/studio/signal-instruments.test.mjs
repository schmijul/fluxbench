import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate } from '../../dist/studio/ofdm.mjs';
import { ccdf, resources, risingEdge, spectrum } from '../../dist/studio/signal-instruments.mjs';
import { asCsv, traces } from '../../dist/studio/signal-plots.mjs';

test('Hann records integrate to complex power, signed bins use correct side, detector holds a burst', () => {
  const size = 128;
  const samples = new Float32Array(4 * size);
  for (let n = 0; n < size; n++) {
    const phase = (-2 * Math.PI * 23 * n) / size;
    samples[2 * n] = Math.cos(phase);
    samples[2 * n + 1] = Math.sin(phase);
  }
  const avg = spectrum(samples, size),
    peak = spectrum(samples, size, true);
  const total = (a) => a.reduce((s, p) => s + 10 ** (p / 10), 0);
  assert.ok(Math.abs(total(avg) - 0.5) < 1e-6);
  assert.ok(Math.abs(total(peak) - 1) < 1e-6);
  assert.equal(peak.indexOf(Math.max(...peak)), size / 2 - 23);
  assert.throws(() => spectrum(samples, 53));
});

test('CCDF uses each sample relative to frame mean and remains defined for zeros', () => {
  const curve = ccdf([0, 0, 1, 1, 0, 0, -1, -1]);
  assert.equal(curve[0], 50);
  assert.equal(curve[12], 50);
  assert.equal(curve[13], 0);
  assert.ok(ccdf([0, 0]).every((v) => v === 0));
});

test('Scope triggers on rising I only and displays time in microseconds', () => {
  const rx = [-1, 0, -1, 1, 0, 0, 1, -1];
  assert.equal(risingEdge(rx, 1, 0), 2);
  assert.equal(risingEdge(rx, 3, 0), null);
  const view = traces('time', { rx, config: { sampleRate: 2e6 } }, { offset: 2 });
  assert.deepEqual(view.lines[0].points, [
    [1, 0],
    [1.5, 1],
  ]);
});

test('Resource grid excludes training and prefixes, recovers QPSK power and exports pilots', () => {
  const data = simulate({ channel: 'ideal', symbols: 3, fft: 128, cp: 14, window: 7, modulation: 4 });
  data.resources = resources(data);
  assert.equal(data.resources.length, 3 * 128);
  const used = new Set([...data.carriers, ...data.pilots]);
  data.resources.forEach((v, k) => assert.ok(Math.abs(v - Number(used.has((k % 128) - 64))) < 1e-5));
  const rows = asCsv('grid', data).split('\n');
  assert.equal(rows.length, 3 * used.size + 1);
  assert.ok(rows.some((row) => row.startsWith('3,1,pilot,')));
});
