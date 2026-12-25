import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, solve, parseDeck, deck } from '../../dist/studio/circuit-solver.mjs';
import { compareTraces } from '../../dist/studio/circuit-compare.mjs';
import { exportXML, connections, componentValue, importXML } from '../../dist/studio/circuit-kicad.mjs';
import { readPlots } from '../../scripts/circuit-raw.mjs';
import { ngspice } from '../../scripts/circuit-ngspice.mjs';
const close = (x, y, tol = 1e-11) => assert.ok(Math.abs(x - y) <= tol, x + ' differs from ' + y);
const parts = parseDeck('V1 in 0 1 AC 1\nR1 in out 1k\nC1 out 0 100n');
const nativeOnly = { skip: !process.env.FLUXBENCH_NGSPICE };
const runner = fileURLToPath(new URL('../../scripts/circuit-vendor.mjs', import.meta.url));
test('SPICE hierarchy creates private nets, propagates parameters and remains portable', () => {
  const source = `
 .subckt pair a b params: upper=1k
 Rtop a middle {upper}
 Rbot middle b 2k
 .ends pair
 .subckt stack a b r=3k
 X1 a b pair params: upper={r}
 X2 a b pair
 .ends
 V1 in 0 6
 Xtop in 0 stack r=4k
 R1 x2_middle 0 10k
 `;
  const expanded = parseDeck(source);
  assert.equal(expanded.length, 6);
  const v = solve(expanded).voltages;
  close(v.x2_middle, 0);
  close(v[expanded[1].b], 2);
  close(v[expanded[3].b], 4);
  assert.deepEqual(solve(parseDeck(deck(expanded))).voltages, v);
});
test('SPICE hierarchy rejects recursion, directives, excessive size and parameter mistakes', () => {
  const def = '.subckt s a b params: r=1k\nR1 a b {r}\n.ends\n';
  for (const body of [
    def + 'X1 in 0 s p=1k',
    def + 'X1 in s',
    def + 'X1 in 0 s r=sin(3)',
    def + 'X1 in 0 s r=1k r=2k',
    def + 'X1 in 0 s\nX1 out 0 s',
    def + 'X1 in 0 s\n.include other',
    def + 'X1 in 0 s\n.control\n.endc',
    def + Array.from({ length: 4097 }, (_, i) => 'X' + i + ' in 0 s').join('\n'),
    '.subckt s a b\nX1 a b s\n.ends\nX1 in 0 s',
    '.subckt s a b\nR1 a b {unknown}\n.ends\nX1 in 0 s',
  ])
    assert.throws(() => parseDeck(body));
});
test('KiCad maps two-pin connectivity, units and ground before normalizing', () => {
  close(componentValue('R', '4R7'), 4.7);
  close(componentValue('R', '1MΩ'), 1e6);
  close(componentValue('C', '2μ2'), 2.2e-6);
  close(componentValue('L', '1mH'), 0.001);
  const inputs = [
    { ref: 'V1', value: '1 V', ac: '1' },
    { ref: 'R1', value: '1k' },
    { ref: 'C1', value: '100 nF' },
  ];
  const node = (ref, pin) => ({ ref, pin: String(pin) });
  const nets = [
    { name: '/in', pins: [node('V1', 1), node('R1', 1)] },
    { name: 'OUT', pins: [node('R1', 2), node('C1', 1)] },
    { name: 'GND', pins: [node('C1', 2), node('V1', 2)] },
  ];
  const mapped = connections(inputs, nets);
  assert.deepEqual(mapped, parts);
  const xml = exportXML(mapped);
  assert.match(xml, /<node ref="C1" pin="2"\/>/);
  assert.match(xml, /name="GND"/);
  assert.throws(() => importXML('<!DOCTYPE export><export/>'), /DTD/);
  assert.throws(() => connections(inputs, [...nets, { name: '0', pins: [] }]), /unique net labels/);
  assert.throws(() => connections(inputs, nets.slice(0, 2)), /ground|reference/);
  assert.throws(() => connections(inputs, [...nets, { name: 'n1', pins: [node('R1', 1)] }]), /Duplicate pin/);
  assert.throws(() => connections(inputs, [...nets, { name: 'n1', pins: [node('R1', 3)] }]), /pins 1 and 2/);
  assert.throws(() => exportXML([{ id: 'M1', a: 'in', b: '0', c: 'in', value: 1 }]), /two-pin/);
});
test('Mixed signal feedback samples previous probe and respects threshold hysteresis', () => {
  const config = {
    mode: 'gpio',
    source: 'V1',
    probe: 'out',
    duration: 0.512,
    parts: parseDeck('V1 in 0 5\nR1 in out 1k\nR2 out 0 2k'),
    pin: 7,
    feedback: 6,
    sketch:
      'void setup(){pinMode(7,OUTPUT);pinMode(6,INPUT);}void loop(){digitalWrite(7,!digitalRead(6));delay(1);}',
  };
  for (const [i, [, v]] of analyze(config).points.entries()) close(v, i % 2 ? 0 : 10 / 3);
  for (const [, v] of analyze({ ...config, highThreshold: 3.5 }).points) close(v, 10 / 3);
  for (const [, v] of analyze({ ...config, feedback: 0 }).points) close(v, 10 / 3);
  assert.throws(() => analyze({ ...config, feedback: 7 }), /separate/);
  assert.throws(() => analyze({ ...config, lowThreshold: 3.5 }), /rising/);
  assert.throws(
    () => analyze({ ...config, sketch: config.sketch.replace('INPUT', 'OUTPUT') }),
    /is an OUTPUT/,
  );
});
test('Native comparison interpolates scalar traces only within their common domain', () => {
  const log = [
    [1, 4],
    [100, 2],
  ];
  assert.deepEqual(
    compareTraces(
      log,
      [
        [0.5, 50],
        [1, 4],
        [10, 3],
        [100, 2],
        [101, 100],
      ],
      'Hz',
    ),
    { maximum: 0, count: 3 },
  );
  assert.equal(compareTraces(log, [[101, 0]], 'Hz'), null);
  close(
    compareTraces(
      [
        [1, 0],
        [3, 2],
      ],
      [[2, 1.2]],
      's',
    ).maximum,
    0.2,
  );
});
test('ngspice does not pass raw text, invalid ranges or arbitrary sources through the HTTP schema', async () => {
  for (const config of [
    { mode: 'dc', source: 'V1\n.end' },
    { mode: 'step', duration: Infinity },
    { mode: 'temp', ppm: 1e6 },
    { mode: 'ac', start: 1, stop: 1.00001 },
    { mode: 'ac', probe: 'out\n.end' },
    { mode: 'vendor' },
    { parts: [] },
  ]) {
    const result = await ngspice({ parts, probe: 'out', ...config });
    assert.equal(result.ok, false);
    assert.doesNotMatch(result.error, /Install ngspice|analysis unavailable/);
  }
  assert.throws(() => readPlots('Plotname: transient\nNo. Variables: 100\nNo. Points: 5000000'), /oversized/);
  assert.throws(() => execFileSync(process.execPath, [runner, 'file.cir'], { stdio: 'pipe' }), /--trusted/);
});
test('Native AC, noise, DC, temperature and step agree with closed-form solutions', nativeOnly, async () => {
  const config = { parts, probe: 'out', source: 'V1' };
  for (const mode of ['ac', 'noise', 'step', 'dc', 'temp']) {
    const result = await ngspice({ ...config, mode });
    assert.equal(result.ok, true, result.error);
    assert.ok(result.points.length >= 101);
    for (const [x, v, angle] of result.points) {
      const omega = 2 * Math.PI * x * 1e-4;
      if (mode === 'temp') close(v, 1);
      if (mode === 'dc') close(v, x);
      if (mode === 'step') close(v, 1 - Math.exp(-x / 1e-4), 2e-5);
      if (mode === 'ac') {
        close(v, 1 / Math.hypot(1, omega));
        close(angle, (-Math.atan(omega) * 180) / Math.PI);
      }
      if (mode === 'noise')
        close(v, Math.sqrt(4 * 1.380649e-23 * 300.15 * 1000) / Math.hypot(1, omega), 1e-15);
    }
    if (mode === 'noise') close(result.rms, Math.sqrt((1.380649e-23 * 300.15) / 100e-9), 2e-9);
  }
});
test('CLI resolves explicitly trusted vendor library relative to deck', nativeOnly, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'fluxbench-local-model-'));
  try {
    const file = path.join(dir, 'filter.cir');
    await writeFile(path.join(dir, 'model.lib'), '.subckt branch a b\nR1 a b 10k\n.ends\n');
    await writeFile(
      file,
      'Component fixture\n.include model.lib\nV1 in 0 1 AC 1\nX1 in out branch\nR1 out 0 10k\n.op\n.end\n',
    );
    const { plots, deckSha256 } = JSON.parse(
      execFileSync(process.execPath, [runner, '--trusted', file], { encoding: 'utf8' }),
    );
    assert.match(deckSha256, /^[a-f0-9]{64}$/);
    close(plots[0].rows[0][plots[0].variables.indexOf('v(out)')], 0.5);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
const driven = {
  mode: 'transient',
  duration: 0.001,
  frequency: 1000,
  source: 'V1',
  probe: 'out',
  parts: parseDeck('V1 in 0 5\nR1 in out 1k\nR2 out 0 1k'),
};
test('Sine and finite-edge pulse use specified peak and time axis, rejecting undersampled inputs', async () => {
  const sine = analyze({ ...driven, waveform: 'sine' });
  close(sine.points[127][1], 2.5);
  close(sine.points[383][1], -2.5);
  const pulse = analyze({ ...driven, waveform: 'pulse' });
  close(pulse.points[15][1], 1.25);
  close(pulse.points[127][1], 2.5);
  close(pulse.points[383][1], 0);
  for (const invalid of [
    { frequency: NaN },
    { frequency: 33000 },
    { waveform: 'arbitrary' },
    { source: 'V2' },
  ]) {
    assert.throws(() => analyze({ ...driven, ...invalid }));
    assert.equal((await ngspice({ ...driven, ...invalid })).ok, false);
  }
});
test('Native transient reproduces driven waveform on passive divider', nativeOnly, async () => {
  for (const waveform of ['sine', 'pulse']) {
    const cfg = { ...driven, waveform };
    const native = await ngspice(cfg);
    assert.equal(native.ok, true, native.error);
    const comparison = compareTraces(analyze(cfg).points, native.points, 's');
    assert.ok(comparison.count >= 510);
    assert.ok(comparison.maximum < 0.00005);
  }
});
