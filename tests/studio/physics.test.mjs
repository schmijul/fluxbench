import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults as c } from '../../dist/studio/physics.mjs';
import { envelope, harmonic, tau } from '../../dist/studio/physics-rf.mjs';
import { thermal, microstrip, touchstone, matchWidth } from '../../dist/studio/physics-board.mjs';
import { parseRoutes, line } from '../../dist/studio/physics-routes.mjs';
import { parseTouchstone } from '../../dist/studio/network-core.mjs';
import { simulate } from '../../dist/studio/ofdm.mjs';

const close = (actual, expected, tol = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < tol, actual + ' vs ' + expected);

test('Linear harmonic balance reproduces the closed-form RC phasor and power', () => {
  const r = harmonic({ ...c, g2: 0, g3: 0 });
  const g = 1 / c.rs + 1 / c.rl,
    b = tau * c.freq * 1e6 * c.cap * 1e-12;
  close(r.fundamental, c.peak / (c.rs * Math.hypot(g, b)));
  close(r.harmonics[1].angle, (-Math.atan2(b, g) * 360) / tau);
  close(r.dc, 0);
  close(r.thd, 0);
  close(r.truncation, 0);
  close(r.p1, r.dissipation);
  close(r.p1, r.fundamental ** 2 / (2 * c.rl));
});

test('Single-tone cubic projection agrees with constant-envelope solution', () => {
  const settings = { ...c, g2: 0, depth: 0, order: 1 };
  const r = harmonic(settings),
    am = envelope(settings);
  close(am.samples.at(-1)[2], r.fundamental);
  close(am.distortion, 0);
  close(am.p1, r.p1);
  const amplitude = r.fundamental;
  close(
    amplitude *
      Math.hypot(1 / c.rs + 1 / c.rl + 0.75 * c.g3 * 0.001 * amplitude ** 2, tau * c.freq * c.cap * 1e-6),
    c.peak / c.rs,
  );
  assert.ok(r.truncation > 1);
});

test('Harmonic enrichment reduces omitted current while conserving source power', () => {
  const r = harmonic(c),
    total = r.wave.reduce((s, [, vs, v]) => s + (vs - v) ** 2 / c.rs, 0) / r.wave.length;
  close(total + r.dissipation, r.sourcePower, 1e-10);
  assert.ok(r.dc < 0 && r.thd > 1 && r.truncation < 0.01);
  assert.ok(harmonic({ ...c, order: 3 }).truncation > r.truncation * 20);
  const odd = harmonic({ ...c, g2: 0 });
  close(odd.dc, 0);
  close(odd.harmonics[2].peak, 0);
  assert.ok(odd.harmonics[3].peak > 0);
  assert.throws(() => harmonic({ ...c, g2: 100 }), /quadratic/);
  assert.throws(() => harmonic({ ...c, order: 1.5 }), /whole/);
});

test('Envelope insertion loss is propagated into the seeded receiver without rescaling its noise', () => {
  const config = { symbols: 5, snr: 24, modulation: 64, seed: 9177 };
  const r = envelope({ ...c, excitation: 'ofdm', g3: 0, cap: 0 }, config);
  const ref = simulate(config),
    through = simulate(config, null, null, (tx) => tx.map((v) => v * 0.5));
  assert.deepEqual(r.reference, ref.metrics);
  assert.deepEqual(r.received, through.metrics);
  close(r.gain, 20 * Math.log10(0.5));
  close(r.distortion, 0);
  assert.ok(r.received.evm > 1.5 * r.reference.evm);
  const nonlinear = envelope({ ...c, excitation: 'ofdm' }, config);
  assert.ok(nonlinear.distortion > 1 && nonlinear.received.evm > r.received.evm);
  assert.throws(() => envelope({ ...c, excitation: 'ofdm' }, { symbols: 1024 }), /65,536/);
  assert.throws(() => envelope({ ...c, freq: 10 }), /Carrier/);
});

test('Quasi-static microstrip agrees with a closed-form reference near 50 Ω', () => {
  const r = microstrip({ ...c, height: 1, width: 2 });
  // Standard zero-thickness w/h >= 1 engineering approximation.
  const u = 2,
    eff = (c.er + 1) / 2 + (c.er - 1) / 2 / Math.sqrt(1 + 12 / u);
  const z = (120 * Math.PI) / (Math.sqrt(eff) * (u + 1.393 + 0.667 * Math.log(u + 1.444)));
  close(r.impedance, z, 1.5);
  close(r.eff, eff, 0.09);
  close(r.delay, Math.sqrt(r.ind * r.cap), 1e-18);
  close(r.impedance, Math.sqrt(r.ind / r.cap));
  assert.ok(r.rac > r.dc && r.loss > 0);
  for (const v of r.v) assert.ok(v >= -1e-6 && v <= 1.000001);
  const nx = r.x.length;
  for (let i = 0; i < nx; i++) assert.equal(r.v[i], 0);
  for (let i = 0; i <= r.edge; i++) assert.equal(r.v[i + r.surface * nx], 1);
  const free = microstrip({ ...c, er: 1 });
  close(free.eff, 1);
  close(free.delay, (c.length * 0.001) / 299792458, 1e-18);
  assert.ok(free.impedance > r.impedance);
  assert.throws(() => microstrip({ ...c, width: 20 }), /Width/);
});
const segment = (start, end, width = 1.6, layer = 'F.Cu') =>
  ' (segment (start ' + start + ')(end ' + end + ')(width ' + width + ')(net 1)(layer "' + layer + '"))';
const board = (parts) =>
  '(kicad_pcb (version 20240101)(net 1 "RF(1)")(footprint "ignore" (segment))' + parts + ')';
test('KiCad route traversal merges equal widths in path order and cascades width changes', () => {
  const input = board(segment('12 5', '12 0', 1) + segment('12 0', '6 0') + segment('0 0', '6 0'));
  const [route] = parseRoutes(input);
  assert.equal(route.label, 'RF(1) · F.Cu');
  assert.deepEqual(route.sections, [
    { length: 12, width: 1.6 },
    { length: 5, width: 1 },
  ]);
  const r = line({ ...c, route });
  assert.equal(r.length, 17);
  close(r.dc, (1.724e-8 / (c.copper * 1e-6)) * (12 / 1.6 + 5));
  for (const [, a, b, x, y, p, q, u, v] of r.sweep) {
    close(x, p);
    close(y, q);
    assert.ok(a * a + b * b + x * x + y * y <= 1 && u * u + v * v + p * p + q * q <= 1);
  }
  const restored = parseTouchstone('board.s2p', touchstone(r));
  assert.equal(restored.z0, 50);
  assert.deepEqual(restored.rows[50].s.flat(), r.sweep[50].slice(1));
});
test('KiCad rejects ambiguous nets and malformed or excessive inputs', () => {
  const two = segment('0 0', '5 0') + segment('5 0', '10 0');
  for (const third of [
    '(via (net 1))',
    '(arc (net 1))',
    segment('1 1', '5 0'),
    segment('0 0', '10 0'),
    segment('10 0', '20 0', 1, 'B.Cu'),
    segment('20 20', '30 30'),
  ])
    assert.throws(() => parseRoutes(board(two + third)), /single-path/);
  assert.throws(() => parseRoutes('(kicad_pcb'), /S-expressions/);
  assert.throws(() => parseRoutes('x'.repeat(2000001)), /2 MB/);
  assert.throws(() => line({ ...c, route: { label: 'bad', sections: [{ width: 0, length: 1 }] } }), /Width/);
});
test('Transient thermal map conserves injected energy including convection on both faces', () => {
  const r = thermal(c);
  const area = c.boardW * c.boardH * 1e-6;
  const conductance = 2 * c.convection * area;
  const heatCapacity = c.capacity * 1e6 * area * c.boardT * 0.001;
  const mean = c.ambient + (c.power / conductance) * (1 - Math.exp((-c.time * conductance) / heatCapacity));
  close(r.map.reduce((s, x) => s + x, 0) / r.map.length, mean);
  close(r.temperature - r.warmup.at(-1)[1], c.junction * c.power);
  close(r.warmup[0][1], c.ambient);
  assert.ok(r.temperature < r.steady && r.boardPeak > mean);
  close(r.resistance * r.maxPower + c.ambient, c.limit);
  const coupled = thermal({ ...c, heater: 'load' });
  close(coupled.power, harmonic(c).dissipation);
});
test('Full-area uniform heat flux yields the lumped steady-state solution', () => {
  const r = thermal({ ...c, boardW: 40, boardH: 40, patch: 40, time: 1e6 });
  const steady = c.ambient + c.power / (2 * c.convection * 0.04 ** 2);
  close(Math.max(...r.map), steady);
  close(Math.min(...r.map), steady);
  close(r.steady, steady + c.junction * c.power);
  close(r.steady, r.temperature);
  assert.throws(() => thermal({ ...c, patch: 51 }), /Source side/);
});

test('Impedance synthesis finds a 50 Ω trace on the selected substrate', () => {
  const { width, result } = matchWidth(c);
  assert.ok(width > 1.5 && width < 1.7);
  close(result.impedance, 50, 0.1);
  close(microstrip({ ...c, width }).impedance, result.impedance);
});
