#!/usr/bin/env node
// Local one-shot bridge, no file paths or code from project files are executed.
import { endianness } from 'node:os';

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const encode = (data) => {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return (data instanceof Float32Array && endianness() === 'BE' ? Buffer.from(b).swap32() : b).toString(
    'base64',
  );
};

function decode(capture) {
  if (typeof capture !== 'string') throw Error('Expected base64 CF32');
  const bytes = Buffer.from(capture, 'base64');
  if (!bytes.length || bytes.length % 8 || bytes.length > 4200000 * 8 || bytes.toString('base64') !== capture)
    throw Error('Expected 1–4200000 little-endian CF32 pairs');
  if (endianness() === 'BE') bytes.swap32();
  const rx = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  if (!rx.every(Number.isFinite)) throw Error('Nonfinite samples');
  return rx;
}

function run({ simulate, defaults }, config, capture, traces, transfer = null) {
  if (!object(config)) throw Error('Expected OFDM configuration');
  for (const [k, v] of Object.entries(config)) {
    if (!Object.hasOwn(defaults, k) || typeof v !== typeof defaults[k]) throw Error('Invalid option ' + k);
  }
  const rx = capture === undefined ? null : decode(capture);
  const r = simulate(config, rx, transfer);
  const out = {
    config: r.config,
    metrics: r.metrics,
    source: rx ? 'capture' : transfer ? 'network' : 'simulation',
  };
  if (traces) {
    for (const key of ['tx', 'rx', 'rxBits', 'txBits']) out[key] = encode(r[key]);
    for (const key of [
      'constellation',
      'reference',
      'evmCarrier',
      'evmSymbol',
      'carriers',
      'pilots',
      'impulse',
      'response',
      'spectrumTx',
      'spectrumRx',
    ])
      out[key] = Array.from(r[key]);
  }
  return out;
}

async function execute(request) {
  if (request?.schemaVersion !== 1) throw Error('Expected schemaVersion 1');
  switch (request.action) {
    case 'ofdm': {
      const model = await import('../dist/studio/ofdm.mjs');
      let transfer = null;
      if (request.network !== undefined) {
        const { networkResponse, networkCenter } = await import('../dist/studio/network-core.mjs');
        const center = networkCenter(request.network);
        const { fft, sampleRate } = { ...model.defaults, ...request.config };
        if (!model.choices.fft.includes(fft)) throw Error('Unsupported FFT size');
        const frequencies = Array.from(
          { length: fft },
          (_, i) => center + ((i < fft / 2 ? i : i - fft) * sampleRate) / fft,
        );
        transfer = networkResponse(request.network, frequencies);
      }
      return run(model, request.config, request.capture, request.traces === true, transfer);
    }
    case 'sweep': {
      if (!Array.isArray(request.configs) || !request.configs.length || request.configs.length > 512)
        throw Error('Expected 1–512 configurations');
      const model = await import('../dist/studio/ofdm.mjs');
      return request.configs.map((config, i) => {
        try {
          return run(model, config);
        } catch (e) {
          throw Error('Case ' + i + ': ' + e.message);
        }
      });
    }
    case 'circuit': {
      const { analyze, parseDeck } = await import('../dist/studio/circuit-solver.mjs');
      const c = request.config;
      if (!object(c)) throw Error('Expected circuit settings');
      if (c.netlist !== undefined) c.parts = parseDeck(c.netlist);
      if (request.ngspice === true) {
        const { ngspice } = await import('../scripts/circuit-ngspice.mjs');
        const result = await ngspice({ parts: c.parts });
        if (!result.ok) throw Error(result.error);
        return result;
      }
      return analyze(c);
    }
    case 'network': {
      const { sweepNetwork } = await import('../dist/studio/network-core.mjs');
      return sweepNetwork(request.config);
    }
    case 'stream': {
      const { createGraph } = await import('../dist/studio/stream-core.mjs');
      const { nodes, probe, sources } = request;
      const graph = createGraph(nodes, 32768);
      const inputs = nodes.filter((n) => n.kind === 'source').map((n) => [n.id, decode(sources[n.id])]);
      const size = inputs[0][1].length;
      if (!inputs.every(([, data]) => data.length === size)) throw Error('Input lengths must match');
      let count = 0;
      const chunks = [];
      for (let i = 0; i < size; i += 8192) {
        graph.push(Object.fromEntries(inputs.map(([key, data]) => [key, data.subarray(i, i + 8192)])));
        const p = graph.probe(probe);
        if (p.count > 4200000 || p.start > count)
          throw Error('Output exceeds 4200000 pairs or probe capacity');
        chunks.push(p.samples.slice(2 * (count - p.start)));
        count = p.count;
      }
      const samples = new Float32Array(count * 2);
      let offset = 0;
      for (const block of chunks) {
        samples.set(block, offset);
        offset += block.length;
      }
      const { rate, power, peak } = graph.probe(probe, 1);
      return { rate, count, power, peak, samples: encode(samples) };
    }
    case 'compare': {
      const { compare, profiles } = await import('../dist/studio/hardware-model.mjs');
      if (
        !object(request.requirements) ||
        (request.devices !== undefined &&
          (!Array.isArray(request.devices) || request.devices.length > 512 || !request.devices.every(object)))
      )
        throw Error('Expected requirements and optional device array');
      const devices = request.devices ?? profiles;
      return compare(request.requirements, devices).map((out, i) => ({
        ...out,
        source: devices[i].source ?? null,
      }));
    }
    default:
      throw Error('Unsupported Studio action');
  }
}

try {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    if ((size += chunk.length) > 46_000_000) throw Error('Request exceeds 46 MB');
    chunks.push(chunk);
  }
  const result = await execute(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  process.stdout.write(JSON.stringify({ schemaVersion: 1, result }) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ schemaVersion: 1, error: error.message }) + '\n');
  process.exitCode = 1;
}
