import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, solve, parseDeck, deck, parseValue } from '../../dist/studio/circuit-solver.mjs';
import { ngspice } from '../../scripts/circuit-ngspice.mjs';
const close = (a, b, tol = 1e-10) => assert.ok(Math.abs(a - b) < tol, a + ' ≠ ' + b);
const divider = parseDeck('V1 in 0 5\nR1 in out 1k\nR2 out 0 2k');
const rc = parseDeck('V1 in 0 1 AC 1\nR1 in out 1k\nC1 out 0 100n');
const led = [...divider.slice(0, 2), { id: 'D1', a: 'out', b: '0', value: 2 }];

test('Schematic DC checks conservation, source signs and branch voltage', () => {
  const { voltages, currents, drops } = solve(divider);
  close(voltages.out, 10 / 3);
  close(currents.V1, -5 / 3000);
  close(currents.R1, currents.R2);
  close(
    Object.keys(currents).reduce((sum, k) => sum + currents[k] * drops[k], 0),
    0,
  );
  close(solve(parseDeck('I1 0 out 1m\nR1 out 0 1k')).voltages.out, 1);
  assert.throws(() => solve(parseDeck('V1 x 0 3\nR1 out middle 1k')), /Singular/);
});
test('RC magnitude, phase and step response have analytic corner and time constant', () => {
  const f = 1 / (2 * Math.PI * 1e-4);
  const { points } = analyze({ mode: 'ac', parts: rc, probe: 'out', start: f / 10, stop: f * 10 });
  close(points[90][1], Math.sqrt(0.5));
  close(points[90][2], -45);
  const { points: step } = analyze({ mode: 'step', parts: rc, probe: 'out', duration: 1e-4 });
  close(step.at(-1)[1], 1 - Math.exp(-1), 0.0004);
  const rl = parseDeck('V1 in 0 1 AC 1\nL1 in out 1m\nR1 out 0 1');
  close(solve(rl, { frequency: 1000 / (2 * Math.PI) }).quadrature.out, -0.5);
  close(solve(rl).voltages.out, 1);
});
test('Diode forward relation, DC sweep and SPICE round-trip', () => {
  const { voltages, currents } = solve(led);
  assert.ok(voltages.out > 1.8 && voltages.out < 2);
  close(currents.D1, currents.R1);
  close(solve(parseDeck(deck(led))).voltages.out, voltages.out);
  const { points } = analyze({ mode: 'dc', source: 'V1', low: 0, high: 5, parts: led, probe: 'out' });
  close(points.at(-1)[1], voltages.out);
  assert.ok(points.every((p, i) => !i || p[1] > points[i - 1][1]));
});
test('Resistor noise, seeded Monte Carlo and common temperature coefficient', () => {
  const noise = analyze({ mode: 'noise', parts: divider, probe: 'out' });
  close(noise.points[0][1], Math.sqrt((4 * 1.380649e-23 * 300.15 * 2000) / 3), 1e-20);
  const mc = () => analyze({ mode: 'mc', parts: rc, probe: 'out' }).points;
  assert.deepEqual(mc(), mc());
  assert.ok(new Set(mc().map((r) => r[1])).size > 100);
  for (const [, v] of analyze({ mode: 'temp', parts: divider, probe: 'out' }).points) close(v, 10 / 3);
});
test('Lab GPIO drive uses actual sketch transitions', () => {
  const sketch =
    'void setup(){pinMode(7,OUTPUT);} void loop(){digitalWrite(7,HIGH);delay(500);digitalWrite(7,LOW);delay(500);}';
  const { points } = analyze({
    mode: 'gpio',
    duration: 1,
    parts: divider,
    source: 'V1',
    pin: 7,
    probe: 'out',
    sketch,
  });
  close(points[255][1], 10 / 3);
  close(points[256][1], 0);
});
test('SPICE subset rejects directives, malformed values, arrays and injected terminals', async () => {
  assert.equal(parseValue('1meg'), 1e6);
  assert.equal(parseValue('1M'), 0.001);
  for (const v of ['1g junk', '1e900', 'nan']) assert.throws(() => parseValue(v));
  for (const v of ['.control\n.endc', '.include model.lib', 'V1 a 0 1\nV1 b 0 1', 'R1 x 0 -1'])
    assert.throws(() => parseDeck(v));
  for (const id of ['X1', 'V1\n.op', '__proto__'])
    assert.throws(() => deck([{ id, a: 'a', b: '0', value: 1 }]));
  assert.equal((await ngspice({ parts: [{ id: 'V1', a: 'x\n.op', b: '0', value: 1 }] })).ok, false);
});
const active = (kind) => [
  ...parseDeck('V1 in 0 5\nR1 in out 1k\nV2 gate 0 ' + (kind === 'Q' ? 0.65 : 1.5)),
  { id: kind + '1', a: 'out', b: '0', c: 'gate', d: '0', value: kind === 'Q' ? 100 : kind === 'M' ? 1 : 2 },
];
test('Transistors and differential gain operating points, E-source noise transfer', () => {
  const q = solve(active('Q'));
  close(q.currents.Q1 / q.baseCurrents.Q1, 100, 2e-6);
  close(solve(active('M')).voltages.out, 3.75);
  const e = solve(active('E'));
  close(e.voltages.out, 3);
  const amp = parseDeck('R1 in 0 1000\nE1 out 0 in 0 20');
  close(
    solve(amp, { frequency: 1000, noiseAt: 'out' }).noise,
    20 * Math.sqrt(4 * 1.380649e-23 * 300.15 * 1000),
    1e-20,
  );
  for (const kind of 'QME')
    close(solve(parseDeck(deck(active(kind)))).voltages.out, solve(active(kind)).voltages.out);
});
test('Lab GPIO drive resolves Arduino-specific sketch over default code', () => {
  const config = {
    mode: 'gpio',
    duration: 1,
    parts: divider,
    source: 'V1',
    pin: 7,
    probe: 'out',
    lab: {
      code: 'broken',
      parts: [{ type: 'arduino', id: 'u1' }],
      scripts: { u1: 'void setup(){pinMode(7,OUTPUT);digitalWrite(7,HIGH);} void loop(){delay(100);}' },
    },
  };
  close(analyze(config).points[0][1], 10 / 3);
});
test(
  'Independent ngspice 44 operating points agree with browser solver',
  { skip: !process.env.FLUXBENCH_NGSPICE },
  async () => {
    for (const parts of [divider, led, rc, ...['Q', 'M', 'E'].map(active)]) {
      const result = await ngspice({ parts });
      assert.equal(result.ok, true);
      close(result.voltages.out, solve(parts).voltages.out, 1e-5);
    }
  },
);
