import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  block,
  clock,
  createPlayer,
  createRunner,
  defaults,
  evaluate,
  validate,
} from '../../dist/studio/flow-core.mjs';
import { simulate } from '../../dist/studio/ofdm.mjs';
import { encodeCapture } from '../../dist/studio/stream-files.mjs';

function chain(...kinds) {
  const nodes = kinds.map((kind, i) => block(kind, 'b' + (i + 1), 32 + i * 180, 32, i ? ['b' + i] : []));
  return { nodes, probe: nodes.at(-1)?.id ?? null, rate: 1e6, count: 64 };
}
function near(value, expected, tolerance = 1e-5) {
  assert.ok(Math.abs(value - expected) < tolerance, value + ' vs ' + expected);
}

test('A mixed tone shifts frequency and preserves complex amplitude and phase', () => {
  const flow = chain('tone', 'mixer', 'fft');
  const r = evaluate(flow);
  assert.equal(r.domain, 'bins');
  near(r.power, -6);
  near(r.peak, -6);
  near(r.samples[2 * 8], 10 ** (-6 / 20));
  near(r.samples[2 * 8 + 1], 0);
  flow.nodes[1].frequency = -125000;
  flow.nodes[1].phase = 90;
  const negative = evaluate(flow);
  near(negative.samples[2 * 60], 0);
  near(negative.samples[2 * 60 + 1], 10 ** (-6 / 20));
});
test('FFT/IFFT round trip and Parseval agree with time samples on the default two-path graph', () => {
  const initial = evaluate(defaults);
  const flow = structuredClone(defaults);
  flow.nodes.push(block('fft', 'b6', 560, 210, ['b5']), block('ifft', 'b7', 820, 210, ['b6']));
  const frequency = evaluate({ ...flow, probe: 'b6' });
  near(frequency.power, initial.power);
  const time = evaluate({ ...flow, probe: 'b7' });
  assert.equal(time.domain, 'time');
  for (let i = 0; i < time.samples.length; i++) near(time.samples[i], initial.samples[i], 1e-6);
});

test('Fan-out reads a single noise realization regardless of block order', () => {
  const flow = chain('tone', 'noise', 'gain');
  Object.assign(flow.nodes[2], { gain: 0, phase: 180 });
  flow.nodes.unshift(block('sum', 'b4', 50, 50, ['b2', 'b3']));
  flow.probe = 'b4';
  const next = createRunner(flow);
  for (let i = 0; i < 3; i++) assert.ok(next().peak < -130);
});
test('Complex product and custom FIR use newest sample first', () => {
  const flow = chain('tone', 'fir');
  Object.assign(flow.nodes[0], { frequency: 0, level: 0, phase: 90 });
  flow.nodes[1].taps = '0.5, 0.4 0.1';
  flow.nodes.push(block('product', 'b3', 10, 10, ['b1', 'b2']));
  flow.probe = 'b3';
  const result = evaluate(flow);
  for (const [j, value] of [-0.5, -0.9, -1].entries()) {
    near(result.samples[j * 2], value);
    near(result.samples[j * 2 + 1], 0);
  }
});
test('Consecutive windows preserve FIR, delay, bandpass, noise and oscillator state across transfers', () => {
  const flow = chain('tone', 'mixer', 'noise', 'filter', 'delay', 'fir');
  flow.nodes[0].frequency = 14321.2;
  flow.nodes[1].frequency = -18001;
  flow.nodes[4].delay = 131;
  flow.nodes[5].taps = Array(175)
    .fill(1 / 175)
    .join(' ');
  const reference = evaluate({ ...flow, count: 1024 });
  const next = createRunner(flow);
  for (let j = 0; j < 16; j++) {
    const window = next();
    assert.equal(window.start, j * 64);
    assert.equal(window.end, false);
    const transferred = structuredClone(window.samples, { transfer: [window.samples.buffer] });
    assert.deepEqual(transferred, reference.samples.slice(j * 128, j * 128 + 128));
  }
});
test('OFDM source follows the Studio config through the last partial window', () => {
  const signal = { fft: 128, cp: 16, symbols: 2, sampleRate: 10e6, seed: 132 };
  const flow = chain('ofdm');
  flow.count = 256;
  assert.equal(clock(flow, signal), 10e6);
  const expected = simulate(signal).tx;
  const next = createRunner(flow, signal);
  for (let i = 0; i < 3; i++) {
    const r = next();
    const length = Math.min(expected.length - i * 512, 512);
    assert.equal(r.end, i === 2);
    assert.equal(r.rate, 10e6);
    assert.deepEqual(r.samples.slice(0, length), expected.slice(i * 512, i * 512 + length));
    assert.ok(r.samples.slice(length).every((x) => x === 0));
  }
  assert.throws(next, /End of OFDM/);
});

test('Streaming recordings cross disk blocks and stop after the final padded sample window', async () => {
  for (const [ext, size, count] of [
    ['cf32', 8195, 8192],
    ['csv', 128, 64],
    ['sc16', 95, 64],
  ]) {
    const flow = chain('capture', 'gain');
    flow.count = count;
    flow.nodes[1].gain = 0;
    const iq = Float32Array.from({ length: 2 * size }, (_, i) => ((i % 7) - 3) / 4);
    const file = new File([encodeCapture(iq, ext)], 'input.' + ext);
    const next = createPlayer(flow, {}, { b1: [file] });
    for (let i = 0; i < size; i += count) {
      const reading = await next();
      assert.equal(reading.end, i + count >= size);
      assert.equal(reading.start, i);
      const slice = iq.subarray(2 * i, 2 * (i + count));
      assert.deepEqual(reading.samples.slice(0, slice.length), slice);
      assert.ok(reading.samples.slice(slice.length).every((x) => x === 0));
    }
    await assert.rejects(next, /End of recording/);
  }
});
test('A SigMF source checks the shared sample clock, while inactive sources are ignored', async () => {
  const flow = chain('capture');
  const samples = new Float32Array(400);
  const files = {
    b1: [
      new File([encodeCapture(samples, 'sigmf-data')], 'x.sigmf-data'),
      new File([encodeCapture(samples, 'sigmf-meta', 2e6)], 'x.sigmf-meta'),
    ],
  };
  await assert.rejects(createPlayer(flow, {}, files), /2000000 Hz/);
  await assert.rejects(createPlayer(flow), /open an I.Q file/);
  const r = await createPlayer({ ...flow, rate: 2e6 }, {}, files)();
  assert.equal(r.rate, 2e6);
  flow.nodes.push(block('tone', 'b2', 10, 10));
  const other = await createPlayer({ ...flow, probe: 'b2' }, {}, files)();
  near(other.power, -6);
});
test('Unconnected inputs are valid edits but incomplete probes and cycles are rejected', () => {
  const flow = chain('tone', 'gain', 'gain');
  flow.nodes[1].inputs = [null];
  assert.doesNotThrow(() => validate(flow));
  assert.doesNotThrow(() => evaluate({ ...flow, probe: 'b1' }));
  assert.throws(() => evaluate(flow), /Connect Gain 2/);
  flow.nodes[1].inputs = ['b3'];
  assert.throws(() => validate(flow), /feedback loop/);
  flow.nodes[1].inputs = ['b4'];
  assert.throws(() => validate(flow), /Missing input/);
});
test('Validation prevents invalid types, oversize graphs, mixed domains and overflow', () => {
  assert.throws(() => evaluate(chain()), /Add a source/);
  assert.throws(() => evaluate(chain('tone', 'ifft')), /IFFT needs/);
  assert.throws(() => evaluate(chain('tone', 'fft', 'delay')), /Insert IFFT/);
  const mixed = chain('tone', 'fft');
  mixed.nodes.push(block('sum', 'b3', 20, 20, ['b1', 'b2']));
  assert.throws(() => evaluate({ ...mixed, probe: 'b3' }), /matching domains/);
  assert.throws(() => evaluate({ ...defaults, rate: 80000 }), /half the sample rate/);
  assert.throws(() => evaluate({ ...defaults, count: 17 }), /power of two/);
  const fir = chain('tone', 'fir');
  fir.nodes[1].taps = '1,NaN';
  assert.throws(() => validate(fir), /real taps/);
  fir.nodes[1].kind = 'constructor';
  assert.throws(() => validate(fir), /Invalid DSP/);
  const tooMany = { ...defaults, nodes: Array(33).fill(defaults.nodes[0]) };
  assert.throws(() => validate(tooMany), /up to 32/);
  const over = chain('tone', ...Array(10).fill('gain'));
  for (const n of over.nodes.slice(1)) n.gain = 80;
  assert.throws(() => evaluate(over), /overflow/);
});
