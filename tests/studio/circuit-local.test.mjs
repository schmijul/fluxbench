import test from 'node:test';
import assert from 'node:assert/strict';
import { create, encode, decode } from '../../dist/studio/project.mjs';
import { analyze, solve, parseDeck, deck, normalize } from '../../dist/studio/circuit-solver.mjs';
import { connections, exportXML, billOfMaterials } from '../../dist/studio/circuit-kicad.mjs';
import { inspect, wireBus, referenceLadder } from '../../dist/studio/circuit-models.mjs';
import { ngspice } from '../../scripts/circuit-ngspice.mjs';

const nativeOnly = { skip: !process.env.FLUXBENCH_NGSPICE };
const close = (x, y, tol = 1e-10) => assert.ok(Math.abs(x - y) <= tol, x + ' differs from ' + y);
const ladder = referenceLadder();
const buffer = 'V1 in 0 1 AC 1\nO1 out 0 in out 10k\nR1 out 0 1k';
const regulator = 'V1 in 0 5 AC 5\nU1 out 0 in 3.3\nR1 out 0 100';
const dropout = regulator.replace('in 0 5', 'in 0 3');
const divider = {
  parts: parseDeck('V1 in 0 5 AC 5\nR1 in out 10k\nR2 out 0 10k'),
  probe: 'out',
  tune: 'R1',
  target: 2,
};
async function native(job) {
  const result = await ngspice(job);
  assert.equal(result.ok, true, result.error);
  return result;
}

test('A 1,001-part hierarchy retains sheet identity, model versions and edits across project saves', () => {
  const parts = parseDeck(ladder);
  assert.equal(parts.length, 1001);
  assert.equal(parts[1].sheet, 'X1');
  assert.equal(parts.at(-1).sheet, 'X500');
  assert.equal(new Set(parts.filter((_, i) => i % 2).map((p) => p.b)).size, 500);
  assert.deepEqual(inspect(parts), { errors: [], warnings: [] });
  assert.match(billOfMaterials(parts), /fb-r-1,Resistor,1000,Ω,1000,/);
  assert.match(exportXML(parts), /Fluxbench.Sheet">X500/);
  parts[999].value = 2000;
  const project = create();
  project.modules.circuit = { parts, probe: 'n500', mode: 'op' };
  const restored = decode(encode(project)).modules.circuit;
  assert.deepEqual(restored, project.modules.circuit);
  assert.equal(parseDeck(deck(restored.parts))[999].value, 2000);
  assert.throws(() => solve(parts), /32 parts/);
  assert.throws(() => analyze(restored), /32 parts/);
  assert.throws(() => normalize(Array(4097).fill(parts[0])), /4096/);
});

test('Local ngspice solves all sheets before and after a single change', nativeOnly, async () => {
  const base = await native({ netlist: ladder });
  close(base.voltages.n500, 0.5);
  assert.equal(Object.keys(base.voltages).length, 1000);
  const parts = parseDeck(ladder);
  parts[999].value = 2000;
  const edited = await native({ parts });
  close(edited.voltages.n500, 501 / 1001);
  close(edited.voltages.n998, 3 / 1001);
});

test('Named buses wire each distinct pin once. Diagnostics cover the entire schematic', () => {
  const parts = parseDeck('V1 in 0 1 AC 1\nR1 in 0 10\nR2 in 0 20');
  const wired = wireBus(parts, 'R1, R2', 'a', 'Data[1:0]');
  assert.deepEqual(
    wired.map((p) => p.a),
    ['in', 'data_1', 'data_0'],
  );
  assert.equal(parts[1].a, 'in');
  assert.throws(() => wireBus(parts, 'R1,R1', 'a', 'data[0:1]'), /distinct/);
  assert.throws(() => wireBus(parts, 'R1', 'c', 'data[0:0]'), /terminal/);
  assert.match(inspect(wired).warnings.join(' '), /Open net data_0/);
  const bad = inspect(parseDeck('V1 a b 1\nV2 b a 4\nR1 b b 1k'));
  assert.match(bad.errors.join(' '), /parallel/);
  assert.match(bad.errors.join(' '), /both ends/);
  assert.match(bad.errors.join(' '), /reference/);
  assert.match(bad.warnings.join(' '), /DC path/);
});

test('KiCad maps custom pin order for a compatible model and refuses incompatible fields', () => {
  const components = [
    { ref: 'V1', value: '5V' },
    { ref: 'U1', value: '3.3', order: 'cba', model: 'fb-u-1' },
    { ref: 'R1', value: '100Ω' },
  ];
  const networks = [
    {
      name: '/in',
      pins: [
        { ref: 'V1', pin: '1' },
        { ref: 'U1', pin: '1' },
      ],
    },
    { name: 'GND', pins: components.map(({ ref }) => ({ ref, pin: '2' })) },
    {
      name: 'DATA[7]',
      pins: [
        { ref: 'U1', pin: '3' },
        { ref: 'R1', pin: '1' },
      ],
    },
  ];
  const mapped = connections(components, networks);
  close(solve(mapped).voltages.data_7, 3.3);
  assert.equal(mapped[1].c, 'in');
  assert.match(exportXML(mapped), /Fluxbench.Pins">abc/);
  components[1].order = 'aab';
  assert.throws(() => connections(components, networks), /Fluxbench.Pins/);
  components[1].model = 'fb-u-2';
  assert.throws(() => connections(components, networks), /Fluxbench.Model/);
});

test('Amplifier and regulator macros round-trip exactly. Modified code and incompatible revisions fail closed', async () => {
  for (const netlist of [buffer, regulator]) {
    const parts = parseDeck(netlist);
    const exported = deck(parts);
    assert.deepEqual(parseDeck(exported), parts);
    const changed = exported.replace(/(Bdrive|Breg)/, 'Bchanged');
    assert.throws(() => parseDeck(changed), /Changed Fluxbench macro/);
    assert.equal((await ngspice({ netlist: changed })).ok, false);
    parts[1].model = 'fb-o-2';
    assert.throws(() => deck(parts), /revision/);
    assert.equal((await ngspice({ parts })).ok, false);
  }
  assert.equal((await ngspice({ netlist: regulator + '\n.include models.lib' })).ok, false);
  const fixed = solve(parseDeck(regulator));
  close(fixed.voltages.out, 3.3);
  close(fixed.currents.V1, -0.033);
  close(fixed.currents.U1, -0.033);
  close(fixed.baseCurrents.U1, 0.033);
  close(solve(parseDeck(dropout)).voltages.out, 2.7);
  const v = solve(parseDeck(buffer)).voltages.out;
  close(v, 10 * Math.tanh(1000 * (1 - v)));
  close(solve(parseDeck(buffer.replace('in 0 1', 'in 0 20'))).voltages.out, 10);
});

test('Independent DC and AC checks include regulator dropout and closed-loop gain', nativeOnly, async () => {
  for (const netlist of [buffer, regulator, dropout]) {
    const parts = parseDeck(netlist);
    const dc = await native({ parts });
    close(dc.voltages.out, solve(parts).voltages.out, 1e-7);
    const ac = await native({ parts, mode: 'ac', probe: 'out' });
    close(ac.points[0][1], solve(parts, { frequency: 10 }).voltages.out, 2e-6);
  }
});

test('Component sizing verifies its target without modifying the source design', () => {
  const size = analyze({ ...divider, mode: 'size' });
  close(size.recommended, 15000, 0.03);
  close(size.achieved, 2, 2e-6);
  assert.equal(divider.parts[1].value, 10000);
  const scan = analyze({ ...divider, mode: 'sensitivity' });
  close(scan.sensitivity, -0.5, 2e-5);
  assert.throws(() => analyze({ ...divider, mode: 'size', target: 6 }), /No verified target/);
  assert.throws(() => analyze({ ...divider, mode: 'sensitivity', tune: 'V1' }), /resistor/);
  const mc = analyze({ ...divider, mode: 'mc' });
  assert.equal(mc.points.length, 128);
  assert.deepEqual(mc.points, analyze({ ...divider, mode: 'mc' }).points);
  assert.ok(mc.points.every(([, v]) => v >= 2.375 && v <= 2.625));
});

test('Identical AC trial sets run on local ngspice', nativeOnly, async () => {
  for (const mode of ['size', 'sensitivity', 'mc']) {
    const job = { ...divider, mode };
    const local = await native(job);
    const browser = analyze(job);
    assert.equal(local.points.length, browser.points.length);
    for (const [i, [x, y]] of local.points.entries()) {
      close(x, browser.points[i][0]);
      close(y, browser.points[i][1]);
    }
    if (mode === 'size') close(local.recommended, 15000, 0.03);
  }
});
test('Unsupported elements are listed together and ground aliases match between engines', () => {
  assert.throws(
    () => parseDeck('J1 in 0 2\nX1 in 0 s\n.subckt s a b\nZ2 a b 10\n.ends s\n.include parts'),
    /J1.*Z2.*include/,
  );
  assert.throws(() => connections([{ ref: 'J1' }, { ref: 'U1' }, { ref: 'M1' }], []), /J1.*U1.*M1/);
  const coil = parseDeck('V1 in GND 1\nL1 in 0 1m');
  assert.equal(coil[0].b, '0');
  assert.match(inspect(coil).errors[0], /parallel/);
  assert.deepEqual(inspect(coil, 'step').errors, []);
});
