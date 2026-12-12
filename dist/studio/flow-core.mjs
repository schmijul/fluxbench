import { openCapture } from './stream-files.mjs';
import { createGraph } from './stream-core.mjs';
import { defaults as modem, simulate } from './ofdm.mjs';
import { fftRadix2 } from '../fpga/iq.js';

const hz = ['Frequency (Hz)', 62500, -5e8, 5e8];
const phase = ['Phase (°)', 0, -360, 360];
const level = ['Level (dBFS)', -6, -200, 30];
export const blocks = {
  tone: ['Tone', 'Complex sinusoid', 0, { frequency: hz, level, phase }],
  capture: ['Recording', 'I/Q file or SigMF pair', 0, {}],
  ofdm: ['OFDM TX', 'Frame from OFDM lab', 0, {}],
  gain: ['Gain', 'Scale and rotate', 1, { gain: ['Gain (dB)', -6, -200, 80], phase }],
  mixer: ['Mixer', 'Shift frequency', 1, { frequency: hz, phase }],
  delay: ['Delay', 'Shift by whole samples', 1, { delay: ['Delay (samples)', 8, 0, 32767, true] }],
  noise: [
    'Noise',
    'Add complex AWGN',
    1,
    { level: ['Noise RMS (dBFS)', -40, -200, 30], seed: ['Seed', 42, 1, 4294967295, true] },
  ],
  filter: [
    'Bandpass',
    '65-tap Hamming filter',
    1,
    { center: ['Center (Hz)', 0, -5e8, 5e8], bandwidth: ['Bandwidth (Hz)', 250000, 1, 1e9] },
  ],
  fir: ['FIR', 'Custom real coefficients', 1, { taps: ['Taps, newest first', '0.25, 0.5, 0.25'] }],
  sum: ['Sum', 'Add two signals', 2, {}],
  product: ['Product', 'Complex multiplication', 2, {}],
  fft: ['FFT', 'Time → bins, scaled by 1/N', 1, {}],
  ifft: ['IFFT', 'Bins → time, unscaled', 1, {}],
};
export const maxNodes = 32;
export const sizes = [64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768];
export function block(kind, id, x, y, inputs) {
  const [, , count, fields] = blocks[kind];
  return {
    id,
    kind,
    x,
    y,
    inputs: inputs ?? Array(count).fill(null),
    ...Object.fromEntries(Object.entries(fields).map(([key, [, value]]) => [key, value])),
  };
}
export const defaults = {
  nodes: [
    block('tone', 'b1', 32, 108),
    block('gain', 'b2', 220, 36, ['b1']),
    block('mixer', 'b3', 220, 180, ['b1']),
    block('sum', 'b4', 412, 108, ['b2', 'b3']),
    block('noise', 'b5', 600, 108, ['b4']),
  ],
  probe: 'b5',
  rate: 1e6,
  count: 2048,
};
export function clock(flow, signal = {}) {
  return flow.nodes.some((n) => n.kind === 'ofdm') ? (signal.sampleRate ?? modem.sampleRate) : flow.rate;
}

function coefficients(s) {
  if (typeof s !== 'string' || s.length > 4096) throw Error('Enter 1–256 real FIR taps.');
  const values = s.trim().split(/[,\s]+/);
  if (values.length > 256 || values.some((v) => !v || !Number.isFinite(+v) || Math.abs(+v) > 1e6))
    throw Error('Enter 1–256 real taps separated by commas or spaces (magnitude ≤ 10⁶).');
  return values.map(Number);
}

// A disconnected input is a valid edit. A dangling reference or cycle never is.
export function validate(flow) {
  const { nodes, probe, rate, count } = flow;
  if (!Array.isArray(nodes) || nodes.length > maxNodes) throw Error('Use up to 32 blocks.');
  if (!Number.isFinite(rate) || rate < 1 || rate > 1e9 || !sizes.includes(count))
    throw Error('Use a clock from 1 Hz to 1 GHz and 64–32,768 samples (power of two).');
  const byId = new Map();
  for (const node of nodes) {
    if (
      typeof node?.id !== 'string' ||
      !/^b[1-9]\d{0,3}$/.test(node.id) ||
      byId.has(node.id) ||
      typeof node.kind !== 'string' ||
      !Object.hasOwn(blocks, node.kind) ||
      ![node.x, node.y].every((x) => Number.isFinite(x) && x >= 0 && x <= 8192)
    )
      throw Error('Invalid DSP block.');
    byId.set(node.id, node);
    const [, , arity, fields] = blocks[node.kind];
    if (!Array.isArray(node.inputs) || node.inputs.length !== arity)
      throw Error('Check the number of inputs.');
    for (const [key, [label, , min, max, int]] of Object.entries(fields)) {
      const value = node[key];
      if (key === 'taps') coefficients(value);
      else if (!Number.isFinite(value) || value < min || value > max || (int && !Number.isInteger(value)))
        throw Error(
          label + ' must be ' + (int ? 'a whole number ' : '') + 'between ' + min + ' and ' + max + '.',
        );
    }
  }
  if (nodes.length ? !byId.has(probe) : probe !== null) throw Error('Choose a block to probe.');
  const visiting = new Set(),
    done = new Set();
  function visit(id) {
    if (done.has(id) || id === null) return;
    if (!byId.has(id)) throw Error('Missing input block.');
    if (visiting.has(id)) throw Error('This cable creates a feedback loop.');
    visiting.add(id);
    byId.get(id).inputs.forEach(visit);
    visiting.delete(id);
    done.add(id);
  }
  nodes.forEach((n) => visit(n.id));
  return byId;
}

function stream(node, inputs, rate, state) {
  const count = inputs[0].length / 2;
  const sources = inputs.map((_, i) => ({ id: 's' + i, kind: 'source', rate }));
  let settings;
  switch (node.kind) {
    case 'gain':
      settings = { kind: 'path', gain: node.gain, phase: node.phase };
      break;
    case 'delay':
      settings = { kind: 'path', delay: node.delay };
      break;
    case 'filter':
      settings = { kind: 'filter', center: node.center, bandwidth: node.bandwidth };
      break;
    case 'sum':
      settings = { kind: 'sum' };
      break;
    default:
      throw Error('Unsupported block.');
  }
  const graph = (state.graph ??= createGraph(
    [...sources, { ...settings, id: 'out', inputs: sources.map((s) => s.id) }],
    count,
  ));
  for (let k = 0; k < 2 * count; k += 8192) {
    graph.push(Object.fromEntries(sources.map((s, i) => [s.id, inputs[i].subarray(k, k + 8192)])));
  }
  return graph.probe('out').samples;
}
function transform(a, inverse) {
  const n = a.length / 2,
    real = new Float64Array(n),
    imag = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    real[j] = a[2 * j];
    imag[j] = a[2 * j + 1];
  }
  fftRadix2(real, imag, inverse);
  // A full-scale, bin-centered complex tone reads 0 dBFS.
  const scale = inverse ? n : 1 / n;
  const y = new Float32Array(a.length);
  for (let j = 0; j < n; j++) {
    y[2 * j] = real[j] * scale;
    y[2 * j + 1] = imag[j] * scale;
  }
  return y;
}
function compute(node, inputs, rate, count, state, start) {
  const [a, b] = inputs;
  switch (node.kind) {
    case 'fft':
    case 'ifft':
      return transform(a, node.kind === 'ifft');
    case 'fir': {
      const taps = (state.taps ??= coefficients(node.taps)),
        history = (state.history ??= new Float32Array((taps.length - 1) * 2)),
        window = new Float32Array(history.length + a.length),
        y = new Float32Array(a.length);
      window.set(history);
      window.set(a, history.length);
      for (let j = 0; j < a.length; j++) {
        let v = 0;
        for (let i = 0; i < taps.length; i++) v += window[history.length + j - 2 * i] * taps[i];
        y[j] = v;
      }
      history.set(window.subarray(a.length));
      return y;
    }
    case 'noise': {
      let seed = state.seed ?? node.seed;
      const random = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return ((seed >>> 0) + 0.5) / 4294967296;
      };
      const rms = 10 ** (node.level / 20),
        y = new Float32Array(a.length);
      for (let i = 0; i < a.length; i += 2) {
        const radius = rms * Math.sqrt(-Math.log(random())),
          angle = 2 * Math.PI * random();
        y[i] = a[i] + radius * Math.cos(angle);
        y[i + 1] = a[i + 1] + radius * Math.sin(angle);
      }
      state.seed = seed;
      return y;
    }
    case 'tone':
    case 'mixer':
    case 'product': {
      if (node.kind !== 'product' && Math.abs(node.frequency) > rate / 2)
        throw Error('Choose a frequency within ± half the sample rate.');
      const y = new Float32Array(2 * count);
      const level = node.kind === 'tone' ? 10 ** (node.level / 20) : 1;
      for (let i = 0; i < y.length; i += 2) {
        const angle = b ? 0 : Math.PI * (((2 * start + i) * node.frequency) / rate + node.phase / 180);
        const re = b ? b[i] : Math.cos(angle),
          im = b ? b[i + 1] : Math.sin(angle);
        const r = a ? a[i] : level,
          q = a ? a[i + 1] : 0;
        y[i] = r * re - q * im;
        y[i + 1] = r * im + q * re;
      }
      return y;
    }
    default:
      return stream(node, inputs, rate, state);
  }
}

// Block boundaries are only display boundaries. Filters, delay, oscillators and
// random generators keep their state, even when the previous buffer is transferred.
export function createRunner(flow, signal = {}) {
  const byId = validate(flow),
    states = new Map(),
    { count } = flow,
    rate = clock(flow, signal);
  if (!flow.probe) throw Error('Add a source to begin.');
  if (!Number.isFinite(rate) || rate < 1 || rate > 1e9) throw Error('Check the OFDM sample rate.');
  let tx,
    start = 0;
  return function next(recordings = {}) {
    if (tx && start >= tx.length / 2) throw Error('End of OFDM frame.');
    const notes = [];
    let last = false;
    // Evaluate only ancestors of the probe. Fan-out reads one immutable buffer.
    const cache = new Map();
    function read(id) {
      if (cache.has(id)) return cache.get(id);
      const n = byId.get(id);
      if (!states.has(id)) states.set(id, {});
      const parents = n.inputs.map((input, i) => {
        if (!input)
          throw Error('Connect ' + blocks[n.kind][0] + ' ' + id.slice(1) + ' · input ' + (i + 1) + '.');
        return read(input);
      });
      let domain = parents[0]?.domain ?? 'time';
      if (parents.some((p) => p.domain !== domain)) throw Error('Use matching domains for both inputs.');
      if (domain === 'bins' && !['ifft', 'sum', 'gain', 'product'].includes(n.kind))
        throw Error('Insert IFFT to return to time samples.');
      if (n.kind === 'ifft' && domain !== 'bins') throw Error('IFFT needs frequency bins from an FFT.');
      if (n.kind === 'fft') domain = 'bins';
      if (n.kind === 'ifft') domain = 'time';
      let samples;
      if (n.kind === 'capture') {
        const recording = recordings[id];
        if (!recording) throw Error('Select Recording ' + id.slice(1) + ' and open an I/Q file.');
        samples = recording.samples;
        if (!(samples instanceof Float32Array) || samples.length !== 2 * count)
          throw Error('Expected one complete recording window.');
        last ||= recording.end;
        notes.push(
          'Recording ' +
            id.slice(1) +
            ' · ' +
            (start + 1) +
            '–' +
            (start + recording.length) +
            (recording.length < count ? ' · zero-padded' : ''),
        );
      } else if (n.kind === 'ofdm') {
        tx ??= simulate(signal).tx;
        samples = new Float32Array(2 * count);
        samples.set(tx.subarray(2 * start, 2 * (start + count)));
        let note =
          'TX ' + (start + 1) + '–' + Math.min(start + count, tx.length / 2) + ' of ' + tx.length / 2;
        if (start + count > tx.length / 2) note += ' · zero-padded';
        notes.push(note);
      } else
        samples = compute(
          n,
          parents.map((p) => p.samples),
          rate,
          count,
          states.get(id),
          start,
        );
      let sum = 0,
        peak = 0;
      for (let i = 0; i < samples.length; i += 2) {
        const p = samples[i] ** 2 + samples[i + 1] ** 2;
        sum += p;
        peak = Math.max(peak, p);
      }
      if (!Number.isFinite(sum)) throw Error('I/Q overflow. Reduce gain.');
      const result = {
        id,
        samples,
        domain,
        rate,
        count,
        start,
        power: 10 * Math.log10(sum / (domain === 'bins' ? 1 : count)),
        peak: 10 * Math.log10(peak),
      };
      cache.set(id, result);
      return result;
    }
    const result = read(flow.probe);
    start += count;
    return { ...result, note: notes.join(' / '), end: last || (!!tx && start >= tx.length / 2) };
  };
}

export function evaluate(flow, signal = {}) {
  return createRunner(flow, signal)();
}

// The input reader uses 4096-pair chunks. A one-chunk lookahead also detects
// EOF on an exact window boundary when CSV has no length metadata.
async function* windows(files, rate, count) {
  const source = await openCapture(files);
  if (source.sampleRate !== null && source.sampleRate !== rate)
    throw Error('Set the simulation clock to the SigMF rate of ' + source.sampleRate + ' Hz.');
  let samples = new Float32Array(2 * count),
    written = 0;
  for await (const chunk of source.blocks()) {
    let pos = 0;
    while (pos < chunk.length) {
      if (written === samples.length) {
        yield { samples, length: count, end: false };
        samples = new Float32Array(2 * count);
        written = 0;
      }
      const n = Math.min(chunk.length - pos, samples.length - written);
      samples.set(chunk.subarray(pos, pos + n), written);
      pos += n;
      written += n;
    }
  }
  if (!written) throw Error('Empty recording.');
  yield { samples, length: written / 2, end: true };
}

// Only open files that feed the probe. Each distinct recording starts at its
// first sample using a shared clock, with no implicit timing recovery.
export function createPlayer(flow, signal = {}, files = {}) {
  const next = createRunner(flow, signal);
  const seen = new Set(),
    sources = new Map(),
    rate = clock(flow, signal);
  function visit(id) {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const n = flow.nodes.find((node) => node.id === id);
    if (n.kind === 'capture' && files[id]) sources.set(id, windows(files[id], rate, flow.count));
    n.inputs.forEach(visit);
  }
  visit(flow.probe);
  let end = false;
  return async () => {
    if (end) throw Error('End of recording.');
    const data = {};
    for (const [id, reader] of sources) data[id] = (await reader.next()).value;
    const result = next(data);
    end = result.end;
    return result;
  };
}
