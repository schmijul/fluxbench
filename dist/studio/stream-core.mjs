import { catalog, solve } from '../data.js';
import { fftRadix2 } from '../fpga/iq.js';

function inRange(x, low, high, name) {
  if (!Number.isFinite(x) || x < low || x > high)
    throw RangeError(name + ' must be between ' + low + ' and ' + high + '.');
  return x;
}
function rate(x) {
  return inRange(x, 1, 1e9, 'Sample rate (Hz)');
}
function gain(db) {
  return 10 ** (inRange(db, -300, 120, 'Gain (dB)') / 20);
}
export function dbm(dbfs, reference) {
  return reference == null ? null : dbfs + inRange(reference, -300, 150, 'Full scale (dBm)');
}

// Hamming windowed complex bandpass (65 taps, group delay 32 samples).
function filter(node, fs) {
  const center = inRange(node.center ?? 0, -1e13, 1e13, 'Center offset');
  const half = inRange(node.bandwidth, 1e-8, 1e13, 'Bandwidth') / 2;
  const low = Math.max(-0.5, (center - half) / fs),
    high = Math.min(0.5, (center + half) / fs);
  const pass = gain(-(node.loss ?? 0)),
    stop = gain(-(node.reject ?? 80));
  if (high <= low || high - low >= 1) return (a) => a.map((x) => x * (high <= low ? stop : pass));
  const taps = 65,
    ri = new Float64Array(taps),
    rq = new Float64Array(taps);
  const history = new Float64Array(2 * taps);
  let weight = 0,
    cursor = 0;
  for (let k = 0; k < taps; k++) {
    const t = k - 32,
      x = t * Math.PI;
    const w =
      (t === 0 ? high - low : Math.sin(x * (high - low)) / x) * (0.54 - 0.46 * Math.cos((Math.PI * k) / 32));
    weight += w;
    ri[k] = w * Math.cos(x * (low + high));
    rq[k] = w * Math.sin(x * (low + high));
  }
  for (let k = 0; k < taps; k++) {
    ri[k] *= (pass - stop) / weight;
    rq[k] *= (pass - stop) / weight;
  }
  ri[32] += stop;
  return (a) => {
    const y = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 2) {
      history[cursor] = a[i];
      history[cursor + 1] = a[i + 1];
      let p = cursor,
        r = 0,
        q = 0;
      for (let k = 0; k < taps; k++) {
        r += history[p] * ri[k] - history[p + 1] * rq[k];
        q += history[p] * rq[k] + history[p + 1] * ri[k];
        if ((p -= 2) < 0) p += 2 * taps;
      }
      cursor = (cursor + 2) % history.length;
      y[i] = r;
      y[i + 1] = q;
    }
    return y;
  };
}

// Linear interpolation on absolute sample clocks. Prefilter before decimation.
// A fractional end point is deferred until both adjacent samples exist.
function resampler(fs, to) {
  const prefilter = fs > to ? filter({ bandwidth: to * 0.88 }, fs) : (a) => a;
  let input = 0,
    output = 0,
    r = 0,
    q = 0;
  return (raw) => {
    const a = prefilter(raw);
    const y = new Float32Array(2 * Math.ceil(((a.length / 2) * to) / fs + 2));
    let j = 0;
    for (let i = 0; i < a.length; i += 2, input++) {
      while ((output * fs) / to <= input) {
        const alpha = input - (output * fs) / to;
        y[j++] = r * alpha + a[i] * (1 - alpha);
        y[j++] = q * alpha + a[i + 1] * (1 - alpha);
        output++;
      }
      r = a[i];
      q = a[i + 1];
    }
    return y.subarray(0, j);
  };
}

function stage(node, fs) {
  if (node.kind === 'source') return (a) => a;
  if (node.kind === 'filter') return filter(node, fs);
  if (node.kind === 'resample') return resampler(fs, rate(node.rate));
  if (node.kind === 'sum')
    return (...channels) => {
      const y = new Float32Array(channels[0].length);
      for (const c of channels) {
        if (c.length !== y.length) throw Error('Sum inputs must be aligned on the same clock.');
        for (let i = 0; i < y.length; i++) y[i] += c[i];
      }
      return y;
    };
  if (node.kind !== 'path') throw Error('Unsupported I/Q stage.');
  const db = gain(node.gain ?? 0),
    phase = (inRange(node.phase ?? 0, -360, 360, 'Phase') * Math.PI) / 180;
  const re = db * Math.cos(phase),
    im = db * Math.sin(phase);
  const history = new Float32Array(Math.round(inRange(node.delay ?? 0, 0, 262144, 'Delay (samples)')) * 2);
  let cursor = 0;
  return (a) => {
    const y = new Float32Array(a.length);
    for (let i = 0; i < a.length; i += 2) {
      let r = a[i],
        q = a[i + 1];
      if (history.length) {
        r = history[cursor];
        q = history[cursor + 1];
        history[cursor] = a[i];
        history[cursor + 1] = a[i + 1];
        cursor = (cursor + 2) % history.length;
      }
      y[i] = r * re - q * im;
      y[i + 1] = r * im + q * re;
    }
    return y;
  };
}

// Topological array of interleaved complex32 nodes. Explicit sum nodes combine
// coherent streams. Fan-out shares the input block, never the state of a stage.
export function createGraph(nodes, capacity = 8192) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 32768)
    throw Error('Use 1–32768 samples of history.');
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 64) throw Error('Use 1–64 nodes.');
  const stages = new Map();
  const baseRate = rate(nodes[0].rate);
  for (const node of nodes) {
    const inputs = node.inputs ?? [];
    if (
      !node.id ||
      stages.has(node.id) ||
      !Array.isArray(inputs) ||
      inputs.length > 16 ||
      (node.kind === 'sum' ? inputs.length < 2 : inputs.length !== (node.kind === 'source' ? 0 : 1))
    )
      throw Error('Each I/Q node needs a distinct ID and compatible inputs.');
    const parents = inputs.map((id) => stages.get(id));
    if (parents.some((p) => !p))
      throw Error('Unknown input or cyclic graph. Order sources before consumers.');
    const fs = parents[0]?.rate ?? baseRate;
    if (parents.some((p) => p.rate !== fs)) throw Error('Resample inputs to one clock before summing.');
    const outputRate = rate(['source', 'resample'].includes(node.kind) ? node.rate : fs);
    if (node.kind === 'source' && outputRate !== baseRate) throw Error('Source clocks must match.');
    inRange(outputRate / baseRate, 1 / 32, 8, 'Sample rate ratio');
    inRange(outputRate / fs, 1 / 32, 8, 'Stage rate ratio');
    stages.set(node.id, {
      node,
      rate: outputRate,
      parents,
      run: stage(node, fs),
      ring: new Float32Array(capacity * 2),
      count: 0,
      sum: 0,
      peak: 0,
    });
  }
  function push(blocks) {
    let size;
    for (const s of stages.values())
      if (s.node.kind === 'source') {
        const a = blocks[s.node.id];
        size ??= a?.length;
        if (!(a instanceof Float32Array) || size !== a.length || !size || size % 2 || size > 8192)
          throw Error('Supply synchronized Float32 I/Q blocks of 1–4096 pairs.');
      }
    for (const s of stages.values()) {
      const y = s.parents.length ? s.run(...s.parents.map((p) => p.block)) : blocks[s.node.id];
      for (let i = 0; i < y.length; i += 2) {
        const p = y[i] ** 2 + y[i + 1] ** 2;
        if (!Number.isFinite(p)) throw Error('I/Q overflow. Check gain and source samples.');
        s.sum += p;
        s.peak = Math.max(s.peak, p);
        const j = (s.count++ % capacity) * 2;
        s.ring[j] = y[i];
        s.ring[j + 1] = y[i + 1];
      }
      s.block = y;
    }
  }
  function probe(id, length = capacity) {
    const s = stages.get(id);
    if (!s || !Number.isInteger(length) || length < 1) throw Error('Select a valid probe and window length.');
    const n = Math.min(length, s.count, capacity),
      start = s.count - n;
    const samples = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) {
      const j = ((start + i) % capacity) * 2;
      samples[i * 2] = s.ring[j];
      samples[i * 2 + 1] = s.ring[j + 1];
    }
    return {
      id,
      samples,
      count: s.count,
      rate: s.rate,
      start,
      time: start / s.rate,
      power: 10 * Math.log10(s.sum / (s.count || 1)),
      peak: 10 * Math.log10(s.peak),
    };
  }
  return { push, probe };
}

export function spectrum(a, window = 'hann') {
  const n = a.length / 2;
  if (n < 2 || !Number.isInteger(Math.log2(n))) throw Error('FFT requires a power of two pairs.');
  const r = new Float64Array(n),
    q = new Float64Array(n);
  let normalization = 0;
  for (let i = 0; i < n; i++) {
    const w = window === 'hann' ? 0.5 - 0.5 * Math.cos((i * 2 * Math.PI) / n) : 1;
    normalization += w;
    r[i] = a[2 * i] * w;
    q[i] = a[2 * i + 1] * w;
  }
  fftRadix2(r, q);
  return r.map((_, i) => {
    const k = (i + n / 2) % n;
    return 20 * Math.log10(Math.hypot(r[k], q[k]) / normalization);
  });
}

// Use exactly the cables accepted by the existing static solver. TX power is
// independent of dBFS unless the user supplies an explicit full-scale mapping.
export function fromLab(lab, fs, outputs = {}) {
  if (!lab?.parts?.length) throw Error('Open an RF setup in Lab first.');
  const result = solve(lab, outputs),
    byId = new Map(lab.parts.map((p) => [p.id, p]));
  const nodes = [];
  const add = (spec) => {
    const id = 'n' + nodes.length;
    nodes.push({ id, ...spec });
    return id;
  };
  const path = (parent, label, options) => add({ kind: 'path', inputs: [parent], label, ...options });
  const queue = [];
  for (const tx of lab.parts.filter((p) => p.type === 'usrp')) {
    if (!lab.wires.some((w) => w.from[0] === tx.id && w.from[1] === 'TX' && result.rfWireSignals.has(w)))
      continue;
    const id = add({ kind: 'source', rate: fs, probe: tx.id + '/TX', label: (tx.name || tx.id) + ' · TX' });
    queue.push({ id, part: tx.id, carrier: tx.props?.frequencyHz ?? catalog.usrp.props.frequencyHz });
  }
  if (!nodes.length) throw Error('No active RF cables. Connect a USRP TX in Lab and try again.');
  while (queue.length) {
    const { id, part, carrier } = queue.shift();
    for (const w of lab.wires) {
      const edge = result.rfWireSignals.get(w);
      if (!edge || w.from[0] !== part) continue;
      const p = byId.get(w.to[0]),
        props = { ...catalog[p.type].props, ...p.props };
      const name = p.name || p.id,
        label = name + ' · ' + w.to[1];
      const input = path(id, label, { gain: -edge.lossDb, probe: w.to.join('/') });
      if (!result.active[p.id] || ['antenna', 'usrp'].includes(p.type)) continue;
      let output;
      if (p.type === 'rfFilter')
        output = add({
          kind: 'filter',
          inputs: [input],
          center: props.centerMHz * 1e6 - carrier,
          bandwidth: props.passbandMHz * 1e6,
          loss: props.insertionLoss,
          reject: props.rejectionDB,
          label: name + ' · OUT',
        });
      if (p.type === 'amp') output = path(input, name + ' · OUT', { gain: props.gain - props.attenuation });
      if (p.type === 'splitter')
        output = path(input, name + ' · per port', {
          gain: -10 * Math.log10(props.outputs) - props.insertionLoss,
        });
      if (p.type === 'rfAirPath') {
        const air = result.rfAirPaths[p.id];
        if (air)
          output = path(input, name + ' · OUT', {
            gain: air.outputDbm - air.inputDbm,
            delay: Math.round((air.distanceM * fs) / 299792458),
          });
      }
      if (output) {
        nodes.at(-1).probe = p.id + '/OUT';
        queue.push({ id: output, part: p.id, carrier });
      }
      if (nodes.length > 64) throw Error('Select a smaller Lab graph (up to 64 probes).');
    }
  }
  return { nodes, warnings: result.warnings };
}

// Feed a full frame through the existing graph. Flush and remove deterministic
// FIR and flight latency so a delayed path still presents the entire payload
// to the downstream receiver. Keep the end-to-end delay for the report.
export function labFrame(lab, rate, point, frame) {
  const { nodes, warnings } = fromLab(lab, rate);
  // The graph uses short local IDs. Project files use stable physical endpoints
  // so another source or a reordered branch cannot retarget a saved probe.
  const matches = nodes.filter((n) => n.id === point || n.probe === point);
  if (matches.length > 1) throw Error('The saved Lab probe is ambiguous.');
  const target = matches[0];
  if (!target) throw Error('Choose a Lab probe on an active path.');
  const route = [];
  for (let n = target; n; n = nodes.find((p) => p.id === n.inputs?.[0])) route.unshift(n);
  const graph = createGraph(route, 4096);
  let delay = 0;
  for (const node of route) {
    delay += node.delay || 0;
    if (node.kind === 'filter') {
      const low = Math.max(-0.5, (node.center - node.bandwidth / 2) / rate);
      const high = Math.min(0.5, (node.center + node.bandwidth / 2) / rate);
      if (high > low && high - low < 1) delay += 32;
    }
  }
  const output = new Float32Array(frame.length);
  const length = frame.length / 2 + delay;
  for (let start = 0; start < length; start += 4096) {
    const block = new Float32Array(2 * Math.min(4096, length - start));
    block.set(frame.subarray(2 * start, 2 * start + block.length));
    graph.push({ [route[0].id]: block });
    if (start + block.length / 2 <= delay) continue;
    const { samples } = graph.probe(target.id, block.length / 2);
    output.set(samples.subarray(2 * Math.max(0, delay - start)), 2 * Math.max(0, start - delay));
  }
  return { output, delay, label: target.label, warnings };
}
