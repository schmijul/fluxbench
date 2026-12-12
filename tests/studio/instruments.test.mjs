import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../../dist/studio/instruments.mjs';
import {
  generate,
  analyze,
  adjacent,
  phaseReport,
  spectrumCsv,
  nextEdge,
} from '../../dist/studio/instruments-rf.mjs';
import {
  parseTrace,
  traceCsv,
  eventsCsv,
  logicExample,
  decode,
  traceIndex,
} from '../../dist/studio/instruments-logic.mjs';

const near = (x, expected, tolerance = 1e-5) =>
  assert.ok(
    Math.abs(x - expected) < tolerance,
    x + ' differs from ' + expected + ' by more than ' + tolerance,
  );
const config = {
  ...defaults,
  rate: 4096,
  count: 8192,
  f0: 512,
  f1: 1024,
  size: 1024,
  center: 512,
  width: 256,
  spacing: 512,
  amplitude: 0,
  phaseNoise: 0,
};
const inspect = (c) => analyze(generate(c), c.rate, c);
const dbToPower = (dB) => 10 ** (dB / 10);

test('AWG repeats custom entries, gates the carrier and integrates linear chirp phase', () => {
  const table = generate({ ...config, source: 'table', table: '1,0\n0,1\n-1' });
  assert.deepEqual(Array.from(table.slice(0, 8)), [1, 0, 0, 1, -1, 0, 1, 0]);
  const pulse = inspect({ ...config, source: 'pulse', period: 64, duty: 25 });
  near(pulse.papr, 10 * Math.log10(4));
  near(pulse.power, -pulse.papr);
  assert.match(pulse.phaseError, /zero amplitude/);
  const c = { ...config, source: 'chirp', count: 256 };
  const iq = generate(c);
  const angle = (i) => Math.atan2(iq[2 * i + 1], iq[2 * i]);
  for (let i = 0; i < c.count - 1; i++) {
    const step = (angle(i + 1) - angle(i)) / (2 * Math.PI);
    near((step + 1) % 1, (c.f0 + ((c.f1 - c.f0) * (i + 0.5)) / (c.count - 1)) / c.rate);
  }
  assert.throws(() => generate({ ...config, source: 'table', table: '0,1\n2,' }), /line 2/);
  assert.throws(() => generate({ ...config, f0: config.rate }), /Frequency/);
  assert.throws(() => generate({ ...config, count: 2 ** 21 }), /Length/);
});

test('Periodic Hann PSD integrates to unit power, resolves signed frequencies and reports ENBW', () => {
  const r = inspect({ ...config, f0: -512, center: -512 });
  near(r.power, 0);
  near(r.carrier, -512);
  near(r.rbw, 6);
  assert.equal(r.blocks, 8);
  assert.equal(r.spectrum.indexOf(Math.max(...r.spectrum)), 384);
  near(r.spectrum[384], -10 * Math.log10(6));
  near(
    r.spectrum.reduce((sum, dB) => sum + dbToPower(dB) * r.df, 0),
    1,
  );
  near(r.aclr.power, 0);
  assert.match(spectrumCsv(r), /^frequency_Hz,PSD_dBFS_per_Hz\n-2048,/);
  const short = inspect({ ...config, count: 99 });
  assert.equal(short.n, 64);
  assert.equal(short.blocks, 1);
});

test('Two equal tones split peak voltage and give 0 dB upper ACLR', () => {
  const r = inspect({ ...config, source: 'two' });
  near(r.peak, 0);
  near(r.power, -10 * Math.log10(2));
  near(r.aclr.power, -20 * Math.log10(2));
  near(r.aclr.upper, 0);
  assert.ok(r.aclr.lower > 100);
  assert.ok(r.phaseError);
});

test('ACLR integrates fractional edge cells and both halves of the Nyquist cell', () => {
  // Width 2 Hz, channels [-3,-1], [-1,1], [1,3]. Shared boundary cells split evenly.
  const a = adjacent([4, 0, 2, 10, 2, 0], 6, 0, 2, 2);
  near(a.power, 10 * Math.log10(12));
  near(a.upper, 10 * Math.log10(4));
  near(a.lower, a.upper);
  assert.throws(() => adjacent([1, 1, 1, 1, 1, 1], 6, 1, 2, 2), /inside/);
  assert.throws(() => adjacent([1, 1, 1, 1, 1, 1], 6, 0, 2, 1.9), /spacing/);
  assert.throws(() => adjacent([0, 0, 0, 0, 0, 0], 6, 0, 2, 2), /No measurable/);
});

test('Video bandwidth smooths linear power at the record cadence', () => {
  const c = { ...config, count: 2048, vbw: (4 * Math.log(2)) / (2 * Math.PI) };
  const iq = generate(c);
  for (let i = 2048; i < iq.length; i++) iq[i] *= 0.5;
  const r = analyze(iq, c.rate, c);
  near(dbToPower(r.aclr.power), 0.625);
  assert.throws(() => analyze(iq, c.rate, { ...c, size: 63 }), /power-of-two/);
  assert.throws(() => analyze(new Float32Array(512), c.rate, c), /entire waveform/);
  iq[20] = NaN;
  assert.throws(() => analyze(iq, c.rate, c), /Non-finite/);
});

test('A small sinusoidal phase modulation gives a single-sideband spur at β²/4 and RMS phase β/√2', () => {
  const beta = 0.02;
  const iq = generate(config);
  for (let i = 0; i < iq.length; i += 2) {
    const phi = (2 * Math.PI * i) / 2 / config.rate;
    const theta = phi * config.f0 + beta * Math.sin(phi * 256);
    iq[i] = Math.cos(theta);
    iq[i + 1] = Math.sin(theta);
  }
  const r = analyze(iq, config.rate, config);
  assert.equal(r.phaseError, '');
  const index = r.phase.indexOf(Math.max(...r.phase));
  near((index + 2) * r.df, 256);
  near(dbToPower(r.phase[index]) * r.rbw, beta ** 2 / 4, 1e-9);
  const report = phaseReport(r, { carrierHz: 1e9 });
  near(report.radians, beta / Math.sqrt(2), 1e-6);
  near(report.jitter * 1e12, (1e3 * beta) / Math.sqrt(2) / (2 * Math.PI), 1e-4);
  const calibrated = phaseReport(r, { correction: 20 * Math.log10(2) });
  near(calibrated.radians, 2 * report.radians);
  assert.equal(calibrated.jitter, null);
});

test('Phase mask interpolates dBc/Hz over log offset, reports negative margin and exports checked bins only', () => {
  const r = { phase: Float64Array.of(-92, -105, -96, -108, -112), df: 100 };
  const report = phaseReport(r, { mask: '200,-90\n500,-110' });
  near(report.limits[2], -90 - (20 * Math.log(2)) / Math.log(2.5));
  near(report.margin, report.limits[2] + 96);
  assert.equal(report.checked, 4);
  assert.equal(report.worst, 400);
  assert.equal(report.limits.at(-1), null);
  const rows = spectrumCsv({ ...r, ...report }, true)
    .trim()
    .split('\n');
  assert.equal(rows[1], '200,-92,-90');
  assert.equal(rows.at(-1), '600,-112,');
  assert.throws(() => phaseReport(r, { mask: '200,-80\n700,-90' }), /outside/);
  assert.throws(() => phaseReport(r, { mask: '200,-80\n200,-90' }), /increasing/);
  assert.throws(() => phaseReport(r, { mask: '200,-80\n250,-90' }), /two FFT bins/);
});

const decodeExample = (config) => decode(parseTrace(logicExample(config), config.protocol), config);
test('UART decodes a fractional clock and reports parity, framing and incomplete frames', () => {
  for (const parity of ['none', 'even', 'odd']) {
    const events = decodeExample({ ...defaults, baud: 115200, parity });
    assert.deepEqual(
      events.map((e) => e.label),
      ['0x46 F', '0x42 B', '0x21 !'],
    );
  }
  // Start at 8, five ones, inverted even parity and invalid stop at 36.
  const trace = parseTrace('sample,RX\n0,1\n8,0\n12,1\n32,0\n40,1\n44,0\n47,1', 'uart');
  const events = decode(trace, { ...defaults, bits: 5, parity: 'even', clock: 4, baud: 1 });
  assert.equal(events[0].label, '0x1F Parity error Stop error');
  assert.equal(events[1].label, 'Incomplete frame');
  assert.ok(events.every((e) => e.error));
  assert.match(eventsCsv(events, 4), /8,40,2,"0x1F/);
  assert.throws(() => decodeExample({ ...defaults, baud: 300000 }), /samples per UART bit/);
});

test('SPI samples the correct edge in all CPOL/CPHA modes and flags early CS release', () => {
  for (const mode of [0, 1, 2, 3]) {
    const events = decodeExample({ protocol: 'spi', mode });
    assert.deepEqual(
      events.map((e) => e.label),
      ['MOSI 0x9F · MISO 0x00', 'MOSI 0x00 · MISO 0xEF', 'MOSI 0x00 · MISO 0x18'],
    );
    assert.equal(events[0].start, mode % 2 ? 16 : 12);
  }
  const trace = parseTrace('sample,CS,CLK,MOSI,MISO\n0,1,0,0,0\n1,0,0,1,1\n2,0,1,1,1\n3,1,0,1,1', 'spi');
  assert.equal(decode(trace, { protocol: 'spi', mode: 0 })[0].label, 'Incomplete SPI byte');
});

test('I²C handles repeated starts, read direction, NACK and missing stop', () => {
  const rows = ['sample,SCL,SDA'];
  const emit = (clk, data) => rows.push([rows.length - 1, clk, data].join(','));
  const send = (b, nack) => {
    for (let i = 7; i >= -1; i--) {
      const v = i < 0 ? nack : (b >> i) & 1;
      emit(0, v);
      emit(1, v);
    }
  };
  emit(1, 1);
  emit(1, 0);
  send(0xa0, 0);
  emit(0, 1);
  emit(1, 1);
  emit(1, 0);
  send(0xa1, 0);
  send(0x55, 1);
  const run = () => decode(parseTrace(rows.join('\n'), 'i2c'), { protocol: 'i2c' });
  assert.equal(run().at(-1).label, 'Missing stop');
  emit(0, 0);
  emit(1, 0);
  emit(1, 1);
  assert.deepEqual(
    run().map((e) => e.label),
    [
      'Start',
      'Address 0x50 write · ACK',
      'Repeated start',
      'Address 0x50 read · ACK',
      'Data 0x55 · NACK',
      'Stop',
    ],
  );
});

test('Sparse logic CSV holds levels, strips unrelated columns and rejects invalid time order', () => {
  const trace = parseTrace('RX,sample,other\n1,0,=x\n0,10,x\n0,10000000000,x', 'uart');
  assert.equal(trace.count, 10000000001);
  assert.equal(traceIndex(trace.samples, 9), 0);
  assert.equal(traceIndex(trace.samples, 10), 1);
  assert.equal(traceCsv(trace), 'sample,RX\n0,1\n10,0\n10000000000,0\n');
  for (const csv of [
    'sample,RX\n0,1\n0,1',
    'sample,RX\n1,1\n3,1',
    'sample,RX\n0,1\n3,2',
    'sample,RX,RX\n0,1,0\n1,1,0',
  ])
    assert.throws(() => parseTrace(csv, 'uart'));
});

test('Scope triggers on either channel or the envelope and respects the cursor', () => {
  const iq = Float32Array.of(0, 0, 1, -1, 1, 1, -1, 0, 0, 0, 1, 1);
  const c = { trigger: 'i', slope: 'rising', threshold: 1 };
  assert.equal(nextEdge(iq, 0, c), 1);
  assert.equal(nextEdge(iq, 1, c), 5);
  assert.equal(nextEdge(iq, 0, { ...c, trigger: 'q' }), 2);
  assert.equal(nextEdge(iq, 1, { ...c, trigger: 'envelope', slope: 'falling' }), 3);
  assert.equal(nextEdge(iq, 5, c), null);
  assert.throws(() => nextEdge(iq, 0, { ...c, trigger: 'envelope', threshold: -1 }), /nonnegative/);
});
