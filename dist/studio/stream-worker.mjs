import { createGraph, fromLab } from './stream-core.mjs';
import { openCapture } from './stream-files.mjs';

let running = false,
  stepping = false,
  ended = false,
  busy = false,
  graph,
  iterator,
  nodes,
  processed = 0,
  probe,
  count;
function* slices(a) {
  for (let i = 0; i < a.length; i += 8192) yield a.subarray(i, i + 8192);
}
function* tone(count, f1, f2, fs) {
  if (![f1, f2].every((x) => Number.isFinite(x) && Math.abs(x) < fs / 2))
    throw Error('Use tone offsets below half the sample rate.');
  for (let start = 0; start < count; start += 4096) {
    const block = new Float32Array(2 * Math.min(4096, count - start));
    for (let i = 0; i < block.length; i += 2) {
      const theta = (2 * Math.PI * (start + i / 2)) / fs;
      block[i] = 0.55 * Math.cos(theta * f1) + 0.22 * Math.cos(theta * f2);
      block[i + 1] = 0.55 * Math.sin(theta * f1) + 0.22 * Math.sin(theta * f2);
    }
    yield block;
  }
}
function chain(c, fs) {
  const nodes = [{ id: 'src', kind: 'source', rate: fs, label: 'Input' }];
  if (c.route === 'filter') {
    nodes.push({
      id: 'fir',
      kind: 'filter',
      inputs: ['src'],
      label: 'Low-pass',
      bandwidth: c.width,
      loss: 0,
      reject: 80,
    });
    nodes.push({ id: 'out', kind: 'path', inputs: ['fir'], label: 'Output', gain: c.gain });
  } else if (c.route === 'echo') {
    nodes.push({
      id: 'tap',
      kind: 'path',
      inputs: ['src'],
      label: 'Echo',
      gain: c.echo,
      delay: c.delay,
      phase: c.phase,
    });
    nodes.push({ id: 'out', kind: 'sum', inputs: ['src', 'tap'], label: 'Direct + echo' });
  }
  if (c.outputRate && c.outputRate !== fs) {
    nodes.push({
      id: 'resampled',
      kind: 'resample',
      inputs: [nodes.at(-1).id],
      label: 'Resampled',
      rate: c.outputRate,
    });
  }
  return { nodes, warnings: [] };
}
async function start({ c, lab, files, signal }) {
  let fs = c.fs,
    name;
  if (files?.length) {
    const src = await openCapture(files);
    iterator = src.blocks();
    count = src.count;
    fs = src.sampleRate ?? fs;
    name = src.name;
  } else if (c.input === 'tx' || c.input === 'rx') {
    const { simulate } = await import('./ofdm.mjs');
    const result = simulate(signal ?? {});
    const a = result[c.input];
    count = a.length / 2;
    iterator = slices(a);
    fs = result.config.sampleRate;
    name = 'OFDM ' + c.input.toUpperCase();
  } else {
    count = 1048576;
    iterator = tone(count, c.f1, c.f2, fs);
    name = 'Dual tone';
  }
  const route = c.route === 'lab' ? fromLab(lab, fs) : chain(c, fs);
  nodes = route.nodes;
  graph = createGraph(nodes);
  probe = nodes.find((x) => x.id === c.probe)?.id ?? nodes.at(-1).id;
  postMessage({ type: 'route', nodes, warnings: route.warnings, fs, count, probe, name });
  stepping = !!c.stepFirst;
  running = !stepping;
  await pump();
}
function update() {
  if (!graph || !processed) return;
  const reading = graph.probe(probe),
    source = graph.probe(nodes[0].id);
  postMessage({ type: 'reading', processed, ended, running, reading, source }, [
    reading.samples.buffer,
    source.samples.buffer,
  ]);
}
async function pump() {
  if (busy || !graph || ended) return;
  busy = true;
  const sources = nodes.filter((n) => n.kind === 'source');
  // Keep the worker responsive to transport and probe changes between batches.
  const t = performance.now();
  do {
    const next = await iterator.next();
    if (next.done) {
      if (!processed) throw Error('Empty capture.');
      running = false;
      stepping = false;
      ended = true;
      break;
    }
    graph.push(Object.fromEntries(sources.map((n) => [n.id, next.value])));
    processed += next.value.length / 2;
    if (count && processed >= count) {
      ended = true;
      running = false;
    }
    if (stepping) {
      stepping = false;
      break;
    }
  } while (running && performance.now() - t < 40);
  update();
  busy = false;
  if (running)
    setTimeout(() => {
      if (running) pump().catch(fail);
    }, 0);
}
function fail(error) {
  running = false;
  ended = true;
  postMessage({ type: 'error', message: error.message });
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') await start(data);
    if (data.type === 'probe') {
      probe = data.id;
      update();
    }
    if (data.type === 'pause') {
      running = false;
      stepping = false;
      if (!busy) update();
    }
    if (data.type === 'resume' || data.type === 'step') {
      stepping = data.type === 'step';
      running = !stepping;
      await pump();
    }
  } catch (error) {
    fail(error);
  }
};
