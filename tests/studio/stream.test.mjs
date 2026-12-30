import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGraph, fromLab, spectrum, dbm } from '../../dist/studio/stream-core.mjs';
import { encodeCapture, readCapture, openCapture } from '../../dist/studio/stream-files.mjs';

const rate = 1e6;
const src = { kind: 'source', rate, id: 'x' };
const tone = (n, f) =>
  Float32Array.from({ length: 2 * n }, (_, i) =>
    (i % 2 ? Math.sin : Math.cos)((Math.floor(i / 2) * 2 * Math.PI * f) / rate),
  );
const near = (x, y, tol = 1e-4) => assert.ok(Math.abs(x - y) < tol, x + ' differs from ' + y);

test('one million pairs, two sources and branches, bounded history and absolute times', () => {
  const graph = createGraph(
    [
      src,
      { ...src, id: 'y' },
      { kind: 'path', inputs: ['x'], id: 'tap', gain: 20 * Math.log10(0.5), delay: 2 },
      { kind: 'sum', inputs: ['x', 'y', 'tap'], id: 'output' },
    ],
    7,
  );
  const a = tone(4096, 0);
  for (let n = 0; n < 256; n++) graph.push({ x: a, y: a });
  const end = graph.probe('output');
  assert.equal(end.count, 2 ** 20);
  assert.equal(end.time, (2 ** 20 - 7) / rate);
  assert.deepEqual(
    end.samples,
    tone(7, 0).map((x) => 2.5 * x),
  );
  near(end.power, 20 * Math.log10(2.5));
  near(dbm(end.power, -5), 20 * Math.log10(2.5) - 5);
  assert.equal(dbm(end.power, null), null);
  near(graph.probe('x').power, 0);
});

test('filter history and resampling independent of block boundaries', () => {
  const nodes = [
    src,
    { id: 'f', kind: 'filter', inputs: ['x'], center: 0, bandwidth: 2e5 },
    { id: 'r', kind: 'resample', inputs: ['f'], rate: 1.75e6 },
  ];
  const a = createGraph(nodes),
    b = createGraph(nodes);
  const x = tone(4096, 2e4);
  a.push({ x });
  for (let i = 0; i < x.length; i += 138) b.push({ x: x.subarray(i, i + 138) });
  assert.deepEqual(a.probe('r'), b.probe('r'));
  assert.equal(a.probe('r').count, Math.floor(4095 * 1.75) + 1);
  near(a.probe('f').power, 0, 0.1);
  const c = createGraph(nodes);
  c.push({ x: tone(4096, 2.2e5) });
  assert.ok(c.probe('f').power < -30);
});

test('rejects incompatible clocks, cycles, unknown shapes and overflow', () => {
  assert.throws(() => createGraph([src, { id: 'f', kind: 'sum', inputs: ['x', 'u'] }]), /cyclic/);
  assert.throws(
    () =>
      createGraph([
        src,
        { id: 'f', kind: 'resample', rate: 1e5, inputs: ['x'] },
        { id: 'r', kind: 'sum', inputs: ['x', 'f'] },
      ]),
    /clock/,
  );
  assert.throws(() => createGraph([src, { id: 'f', kind: 'random', inputs: ['x'] }]), /Unsupported/);
  const g = createGraph([src]);
  assert.throws(() => g.push({ x: [1] }), /Float32/);
  assert.throws(() => g.push({ x: new Float32Array([NaN, 0]) }), /overflow/);
});

test('complex FFT centered signed bins normalized for coherent gain', () => {
  const f = spectrum(tone(1024, -rate / 8));
  assert.equal(f.indexOf(Math.max(...f)), 384);
  near(f[384], 0);
});

test('actual Workbench RF projects import active ports and gains', () => {
  const lab = (name) =>
    JSON.parse(readFileSync(new URL('../../dist/examples/' + name + '.fluxbench.json', import.meta.url)));
  const { nodes } = fromLab(lab('free-space-link'), rate);
  const g = createGraph(nodes);
  g.push({ n0: tone(1024, 0) });
  assert.equal(nodes.at(-1).label, 'RX radio · RX');
  near(g.probe(nodes.at(-1).id).power, -37.676, 0.003);
  const path = fromLab(lab('rf-spectrum-probe'), rate).nodes;
  const h = createGraph(path);
  h.push({ n0: tone(4096, 0) });
  near(h.probe(path.at(-1).id).power, -3, 0.05);
});

test('CF32, SC16, CSV and SigMF roundtrip, metadata pairing and clipping protection', async () => {
  const x = new Float32Array([0.5, -1, 0, 0.25]);
  const file = (fmt) => new File([encodeCapture(x, fmt, rate)], 'raw.' + fmt);
  for (const ext of ['cf32', 'sc16', 'csv']) assert.deepEqual((await readCapture([file(ext)])).samples, x);
  const y = await readCapture([file('sigmf-meta'), file('sigmf-data')]);
  assert.equal(y.sampleRate, rate);
  assert.deepEqual(y.samples, x);
  assert.throws(() => encodeCapture([1, 0], 'sc16'), /clip/);
  await assert.rejects(readCapture([file('sigmf-data')]), /matching/);
  await assert.rejects(readCapture([new File(['bad'], 'abc.sc16')]), /size/);
  await assert.rejects(readCapture([new File(['I,Q\n0,NaN'], 'abc.csv')]), /finite/);
  await assert.rejects(readCapture([file('csv')], 1), /exceeds/);
});

test('NumPy complex64 parsing validates shape and type', async () => {
  const hdr = "{'descr': '<c8', 'fortran_order': False, 'shape': (2,), }";
  const x = new Float32Array([0.2, 0.7, -0.3, 1]);
  const file = new File(
    [new Uint8Array([147, 78, 85, 77, 80, 89, 1, 0, hdr.length, 0]), hdr, encodeCapture(x)],
    'x.npy',
  );
  assert.deepEqual((await readCapture([file])).samples, x);
});

test('larger recordings stay block-bounded, including CSV row splits', async () => {
  const n = 16385,
    a = tone(n, 0);
  for (const fmt of ['cf32', 'csv']) {
    const source = await openCapture([new File([encodeCapture(a, fmt)], 'x.' + fmt)]);
    let count = 0;
    for await (const block of source.blocks()) {
      assert.ok(block.length <= 8192);
      count += block.length / 2;
    }
    assert.equal(count, n);
  }
});

test('splitter loss and independent cable attenuation survive importing Lab', () => {
  const lab = {
    parts: [
      { type: 'usrp', id: 'tx' },
      { type: 'splitter', id: 'split' },
      { type: 'usrp', id: 'a' },
      { type: 'usrp', id: 'b' },
    ],
    wires: [
      { from: ['tx', 'TX'], to: ['split', 'IN'], lengthM: 0 },
      { from: ['split', 'OUT1'], to: ['a', 'RX'], lossPerM: 1, lengthM: 2 },
      { from: ['split', 'OUT2'], to: ['b', 'RX'], lossPerM: 1, lengthM: 4 },
    ],
  };
  const { nodes } = fromLab(lab, rate);
  const graph = createGraph(nodes);
  graph.push({ n0: tone(1024, 0) });
  const sample = (id) => graph.probe(nodes.find((n) => n.label === id + ' · RX').id).power;
  near(sample('a'), -10 * Math.log10(2) - 2.5);
  near(sample('b') - sample('a'), -2);
});

test('disabled Lab amplifier does not energize its output or downstream cable', () => {
  const lab = JSON.parse(
    readFileSync(new URL('../../dist/examples/rf-probe.fluxbench.json', import.meta.url)),
  );
  lab.parts.find((p) => p.id === 'amp').props.enabled = 0;
  const { nodes } = fromLab(lab, rate);
  assert.equal(nodes.at(-1).label, 'amp · IN');
  assert.equal(
    nodes.some((n) => n.label === 'rx · RX'),
    false,
  );
});

test('delays and phase rotations cross a block boundary and wrap the history ring', () => {
  const graph = createGraph([src, { id: 'out', kind: 'path', inputs: ['x'], delay: 2, phase: 90 }], 4);
  graph.push({ x: new Float32Array([1, 0, 2, 0]) });
  graph.push({ x: new Float32Array([3, 0, 4, 0, 5, 0]) });
  const data = graph.probe('out');
  assert.equal(data.start, 1);
  assert.deepEqual(Array.from(data.samples.filter((_, i) => i % 2)), [0, 1, 2, 3]);
});

test('SigMF rejects unsound channel interpretation', async () => {
  const base = (global) => [
    new File([JSON.stringify({ global })], 'x.sigmf-meta'),
    new File([new Uint8Array(8)], 'x.sigmf-data'),
  ];
  await assert.rejects(
    openCapture(base({ 'core:num_channels': 2, 'core:datatype': 'cf32_le' })),
    /single-channel/,
  );
  await assert.rejects(openCapture(base({ 'core:datatype': 'cf32_be' })), /ci16_le/);
  await assert.rejects(
    openCapture(base({ 'core:datatype': 'cf32_le', 'core:sample_rate': -3 })),
    /sample rate/,
  );
});

test('full OFDM frame through actual Lab filter, linear amp and RX with FIR delay aligned', async () => {
  const { labFrame } = await import('../../dist/studio/stream-core.mjs');
  const { simulate } = await import('../../dist/studio/ofdm.mjs');
  const lab = JSON.parse(
    readFileSync(new URL('../../dist/examples/rf-spectrum-probe.fluxbench.json', import.meta.url)),
  );
  const settings = {
    channel: 'ideal',
    symbols: 32,
    sampleRate: 1e6,
    fft: 256,
    cp: 64,
    guard: 0.4,
    modulation: 4,
  };
  const source = fromLab(lab, rate).nodes;
  const result = simulate(settings, null, null, (frame) => {
    const f = labFrame(lab, rate, source.at(-1).id, frame);
    assert.equal(f.delay, 32);
    assert.equal(frame.length, f.output.length);
    return f.output;
  });
  // At 1 MS/s the outer bins sit beyond the 160 kHz passband.
  const inside = simulate(
    { ...settings, sampleRate: 500000 },
    null,
    null,
    (frame) => labFrame(lab, 500000, source.at(-1).id, frame).output,
  );
  assert.equal(inside.metrics.ber, 0);
  assert.ok(result.metrics.evm > inside.metrics.evm * 3);
  assert.ok(result.metrics.rxDbfs < inside.metrics.rxDbfs);
  assert.notEqual(result.metrics.txDbfs, result.metrics.rxDbfs);
});

test('original SigMF pair keeps every metadata field and original bytes', async () => {
  const x = tone(16385, 1000);
  const info = {
    global: {'core:datatype':'cf32_le','core:sample_rate':rate,'core:version':'1.2.0','extra:device':'fixture'},
    captures: [{'core:sample_start':0,'core:frequency':915e6,'extra:gain':12}],
    annotations: [{'core:sample_start':10,'core:sample_count':40,'extra:note':'test'}],
  };
  const meta = new File([JSON.stringify(info,null,4)],'fixture.sigmf-meta');
  const data = new File([encodeCapture(x,'sigmf-data')],'fixture.sigmf-data');
  const source = await openCapture([data,meta]);
  assert.deepEqual(source.sigmfMetadata,info);
  assert.equal(source.originalSigmf.data,data);
  assert.equal(source.originalSigmf.meta,meta);
  const read = await readCapture([data,meta]);
  assert.deepEqual(read.sigmfMetadata,info);
  assert.deepEqual(read.samples,x);
});
