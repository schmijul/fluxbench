import test from 'node:test';
import assert from 'node:assert/strict';
import { coupon, importCoupon, sampleCoupon } from '../../dist/studio/physics-coupon.mjs';
import { fullwaveTouchstone } from '../../dist/studio/physics-fullwave.mjs';
import { geometry, quality, openems } from '../../scripts/openems.mjs';
import { parseTouchstone } from '../../dist/studio/network-core.mjs';
import { microstrip } from '../../dist/studio/physics-board.mjs';
import { line, parseRoutes } from '../../dist/studio/physics-routes.mjs';
import { layered } from '../../dist/studio/physics-thermal.mjs';
import { defaults } from '../../dist/studio/physics.mjs';
import { harmonic, envelope } from '../../dist/studio/physics-rf.mjs';

const board = `(kicad_pcb (version 20240101)
  (setup (stackup (layer "F.Cu" (type "copper"))
    (layer "dielectric 1" (type "core") (epsilon_r 4.2) (thickness 0.8) (loss_tangent 0.017))
    (layer "B.Cu" (type "copper"))))
  (net 2 "GND") (net 1 "RF")
  (gr_rect (start 100 100)(end 124 112)(layer "Edge.Cuts"))
  (segment (start 106 106)(end 118 106)(width 1.6)(net 1)(layer "F.Cu")))`;
const input = { board: sampleCoupon, frequencyMHz: 2400 };
const close = (a, b, tol = 1e-8) => assert.ok(Math.abs(a - b) < tol, a + ' vs ' + b);
test('The reviewed KiCad coupon maps local ports and ground posts to numeric XML', () => {
  assert.deepEqual(importCoupon(board), sampleCoupon);
  assert.throws(() => parseRoutes(board.replace('106 106', '106 NaN')), /Expected KiCad/);
  const c = importCoupon(board.slice(0, -1) + '(via (at 109 103)(layers "F.Cu" "B.Cu")(size 0.6)(net 2)))');
  assert.deepEqual(c.vias, [{ at: [9, 3], size: 0.6 }]);
  const model = geometry({ ...input, board: c }, 2, 0);
  assert.match(model.xml, /Excite="0,0,-1"/);
  assert.equal(model.model.ports.length, 2);
  assert.equal(model.model.ports[0].x, 6);
  assert.ok(model.cells < 350000);
  assert.throws(() => importCoupon(board.replace('"F.Cu")))', '"B.Cu")))')), /F.Cu/);
  assert.throws(() => coupon({ ...c, vias: [{ at: [7, 6], size: 0.5 }] }), /touches/);
  assert.throws(() => geometry({ ...input, frequencyMHz: '<xml/>' }, 2, 0), /frequency/);
  assert.throws(
    () => geometry({ ...input, board: { ...c, height: 0.2, size: [100, 100] } }, 2, 0),
    /smaller/,
  );
  assert.throws(() => importCoupon(board.slice(0, -1) + '(zone))'), /zones/);
});
test('Reject unresolved, unphysical and nonreciprocal field responses before export', () => {
  const rows = (x) => [[2400e6, 0, 0, x, 0, x, 0, 0, 0]];
  assert.throws(() => quality(rows(0.9), rows(0.7)), /checks failed/);
  assert.throws(() => quality(rows(1.05), rows(1.05)), /checks failed/);
  const nonreciprocal = rows(0.8);
  nonreciprocal[0][5] = 0.84;
  assert.throws(() => quality(nonreciprocal, nonreciprocal), /checks failed/);
  assert.throws(() => quality([], []), /checks failed/);
});
test(
  'Native openEMS two-port response converges near the reference microstrip',
  { skip: !process.env.FLUXBENCH_OPENEMS },
  async () => {
    const result = await openems(input);
    assert.equal(result.runs.length, 4);
    assert.ok(result.runs[0].cells < result.runs[2].cells);
    assert.equal(result.sweep.length, 101);
    const trace = parseTouchstone('fixture.s2p', fullwaveTouchstone(result));
    const [re, im] = trace.rows[50].s[1];
    const predicted = microstrip({ ...defaults, width: 1.6, length: 12, freq: 2400 });
    close(Math.hypot(re, im), Math.exp((-predicted.loss * Math.LN10) / 20), 0.05);
    close(-Math.atan2(im, re), (predicted.degrees * Math.PI) / 180, 0.15);
    assert.ok(result.checks.reciprocity < 1e-4);
  },
);
test('The coupled harmonic model conserves power and reduces to a resistor divider', () => {
  const linear = { ...defaults, topology: 'pair', cap: 0, cap2: 0, g2: 0, g3: 0, cubic2: 0, quadratic2: 0 };
  const r = harmonic(linear);
  const parallel = 1 / (1 / defaults.rl + 1 / (defaults.bridge + defaults.rl2));
  close(
    r.fundamental,
    (((defaults.peak * parallel) / (defaults.rs + parallel)) * defaults.rl2) /
      (defaults.rl2 + defaults.bridge),
  );
  const hb = harmonic({ ...defaults, topology: 'pair' });
  close(hb.sourcePower, hb.sourceLoss + hb.bridgePower + hb.loads[0] + hb.loads[1]);
  assert.ok(hb.loads.every((p) => p > 0) && hb.bridgePower > 0);
  const t = layered({ ...defaults, topology: 'pair', heater: 'load', tcr: 0 });
  close(t.power, hb.dissipation);
});
test('Only report adjacent-channel energy when the sample rate covers the outer edges', () => {
  const c = { ...defaults, excitation: 'ofdm' };
  const enough = envelope(c, { fft: 256, guard: 0.4, symbols: 12 });
  assert.ok(enough.adjacent && Number.isFinite(enough.adjacent.output));
  assert.equal(envelope(c, { fft: 256, guard: 0.2, symbols: 12 }).adjacent, null);
});
test('Layered transient and feedback conserve energy and reject runaway', () => {
  const a = layered({ ...defaults, tcr: 0, viaCount: 0 });
  const b = layered({ ...defaults, tcr: 0 });
  const c = layered(defaults);
  assert.ok(a.steady > b.steady && c.steady > b.steady);
  close(c.balanceError, 0, 1e-6);
  close(c.energyError, 0, 1e-5);
  for (const [j, l] of c.steadyLoads.entries()) {
    close(
      l.watts,
      [defaults.power, defaults.secondPower][j] * (1 + defaults.tcr * 1e-6 * (l.junction - defaults.ambient)),
    );
    close(l.junction, l.board + defaults.junction * l.watts);
  }
  assert.throws(() => layered({ ...defaults, power: 100 }), /feedback/);
  assert.throws(() => layered({ ...defaults, power: 20 }), /runaway/);
  const zero = layered({ ...defaults, power: 0, secondPower: 0 });
  close(zero.steady, defaults.ambient);
});

test(
  'Width-step 3D transmission agrees with the independent quasi-TEM cascade',
  { skip: !process.env.FLUXBENCH_OPENEMS },
  async () => {
    const stepped = board.replace(
      '(end 118 106)(width 1.6)',
      '(end 112 106)(width 1.6)(net 1)(layer "F.Cu")) (segment (start 112 106)(end 118 106)(width 2.4)',
    );
    const result = await openems({ ...input, board: importCoupon(stepped) });
    const predicted = line({ ...defaults, freq: 2400, route: parseRoutes(stepped)[0] });
    const [, r, i, x, y] = result.sweep[50],
      [, a, b, u, v] = predicted.sweep[50];
    close(Math.hypot(r, i), Math.hypot(a, b), 0.12);
    close(Math.hypot(x, y), Math.hypot(u, v), 0.08);
    close(Math.atan2(y, x), Math.atan2(v, u), 0.2);
  },
);

test('Uniform-layer means match the through-board resistance network without vias', () => {
  const config = { ...defaults, viaCount: 0, tcr: 0 };
  const solved = layered(config);
  // Integrate over each plane. Lateral conduction cancels at insulated edges.
  const resistance = (config.boardT * 1e-3) / config.coreK + (config.copper * 1e-6) / 385;
  const flux = (config.power + config.secondPower) / (config.boardW * config.boardH * 1e-6);
  const bottom = flux / config.convection / (2 + resistance * config.convection);
  const top = bottom * (1 + resistance * config.convection);
  [top, (top + bottom) / 2, bottom].forEach((dt, i) =>
    close(solved.steadyLayers[i], dt + config.ambient, 1e-5),
  );
});

test('Reviewed B.Cu plane and labelled launch orientation survive import', () => {
  const marked =
    board.slice(0, -1) +
    `
  (zone (net 2)(layer "B.Cu")(polygon (pts (xy 100 100)(xy 100 112)(xy 124 112)(xy 124 100))))
  (gr_text "PORT_2" (at 106 106 0)(layer "Dwgs.User"))
  (gr_text "PORT_1" (at 118 106)(layer "Dwgs.User")))`;
  const c = coupon(importCoupon(marked));
  assert.equal(c.reference, 'B.Cu GND zone');
  assert.equal(c.ports[0].x, 18);
  assert.throws(() => importCoupon(marked.replace('xy 124 112', 'xy 122 112')), /B.Cu GND/);
  assert.throws(() => importCoupon(marked.replace('at 118', 'at 116')), /labels/);
  assert.throws(() => importCoupon(marked.replace('PORT_2', 'PORT_1')), /exactly one/);
});
