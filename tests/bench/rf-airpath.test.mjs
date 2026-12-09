import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, connectionError, solve } from '../../dist/data.js';
import { readMeasurement } from '../../dist/bench/measurement.js';
import { parseProject, serializeProject } from '../../dist/project/codec.js';

const wire = (a, ap, b, bp, lengthM = 0, lossPerM = 0) => ({
  from: [a, ap], to: [b, bp], lengthM, lossPerM,
});
const link = (props = {}, frequencyHz = 915e6) => ({
  name: 'Air path test',
  parts: [
    { id: 'tx', type: 'usrp', x: 10, y: 20, props: { frequencyHz, txPower: -10 } },
    { id: 'air', type: 'rfAirPath', x: 300, y: 900, props },
    { id: 'rx', type: 'usrp', x: 350, y: 12, props: { frequencyHz: 2.4e9 } },
  ],
  wires: [
    wire('tx', 'TX', 'air', 'IN'),
    wire('air', 'OUT', 'rx', 'RX'),
  ],
});
const withPath = (props, frequencyHz) => solve(link(props, frequencyHz)).rfAirPaths.air;
const round = value => Math.round(value * 1000) / 1000;
const near = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} within ${tolerance} of ${expected}`);
const pinReading = (state, result, id, pin) =>
  readMeasurement(state, result, {}, true, { kind: 'pin', id, pin });

test('a configured air path delivers air and antenna terms from the upstream carrier to a second USRP', () => {
  const state = link();
  assert.equal(catalog.rfAirPath.name, 'Free-space RF Link');
  assert.deepEqual(catalog.rfAirPath.pins, ['IN', 'OUT']);
  assert.equal(connectionError({ ...state, wires: [] }, ['tx', 'TX'], ['air', 'IN']), null);
  assert.equal(connectionError({ ...state, wires: [] }, ['air', 'OUT'], ['rx', 'RX']), null);
  assert.match(connectionError({ ...state, wires: [] }, ['air', 'IN'], ['rx', 'RX']), /output to an input/);

  const result = solve(state);
  assert.deepEqual(result.warnings, []);
  const air = result.rfAirPaths.air;
  assert.equal(air.distanceM, 10);
  assert.equal(air.frequencyHz, 915e6, 'RX tuning does not replace the input carrier');
  assert.equal(air.txGainDbi, 2);
  assert.equal(air.rxGainDbi, 2);
  assert.equal(air.inputDbm, -10);
  near(air.freeSpaceLossDb, 20 * Math.log10(4 * Math.PI * 10 * 915e6 / 299792458));
  near(air.outputDbm, -10 + 2 + 2 - air.freeSpaceLossDb);
  assert.equal(result.received.rx, round(air.outputDbm));
  assert.equal(result.levels.rx, 0, 'receiving does not alter the radio’s own TX');
  assert.equal(result.active.air, true);

  state.parts.forEach(part => { part.x *= -31; part.y *= 10; });
  assert.deepEqual(solve(state).rfAirPaths.air, air, 'visual layout is not propagation geometry');
  near(air.outputDbm - withPath({ rxXM: 20 }).outputDbm, 6.020599913);
  near(air.outputDbm - withPath({}, 1830e6).outputDbm, 6.020599913);
});

test('full beamwidth, front/back cap, wrapped headings and reciprocal RX bearing are respected', () => {
  const aligned = { txBeamwidthDeg: 60, rxBeamwidthDeg: 60 };
  const forward = withPath(aligned);
  assert.equal(forward.txGainDbi, 2);
  assert.equal(forward.rxGainDbi, 2);
  const halfBeam = withPath({ ...aligned, txAzimuthDeg: -30, rxAzimuthDeg: 570 });
  near(halfBeam.txGainDbi, -1);
  near(halfBeam.rxGainDbi, -1);
  near(forward.outputDbm - halfBeam.outputDbm, 6);
  const back = withPath({ ...aligned, txAzimuthDeg: 180, rxAzimuthDeg: 0, rxFrontBackDb: 17 });
  near(back.txGainDbi, -23);
  near(back.rxGainDbi, -15);
  near(forward.outputDbm - back.outputDbm, 42);
  const north = withPath({ ...aligned, rxXM: 0, rxYM: 10, txAzimuthDeg: 450, rxAzimuthDeg: -90 });
  near(north.outputDbm, forward.outputDbm);
  const reverseNorth = withPath({ ...aligned, txXM: 0, txYM: 10, rxXM: 0, rxYM: 0,
    txAzimuthDeg: 270, rxAzimuthDeg: 90 });
  assert.equal(reverseNorth.outputDbm, north.outputDbm, 'swapping endpoints with reciprocal headings preserves the budget');
  near(withPath({ txAzimuthDeg: 180, rxAzimuthDeg: 0 }).outputDbm, forward.outputDbm);
});

test('physical air loss is independent of cable loss and probe readouts follow the actual ports', () => {
  const state = link();
  const baseline = solve(state);
  state.wires[0] = wire('tx', 'TX', 'air', 'IN', 2, 1.5);
  state.wires[1] = wire('air', 'OUT', 'rx', 'RX', 3, 0.5);
  const result = solve(state);
  near(baseline.rfAirPaths.air.inputDbm - result.rfAirPaths.air.inputDbm, 3);
  near(baseline.rfAirPaths.air.outputDbm - result.rfAirPaths.air.outputDbm, 3);
  near(baseline.rfAirPaths.air.freeSpaceLossDb, result.rfAirPaths.air.freeSpaceLossDb);
  near(baseline.received.rx - result.received.rx, 4.5);
  assert.equal(pinReading(state, result, 'air', 'IN').value, -13);
  assert.equal(pinReading(state, result, 'air', 'OUT').value, result.levels.air);
  assert.equal(pinReading(state, result, 'rx', 'RX').value, result.received.rx);
  for (const [index, loss] of [3, 1.5].entries()) {
    const cable = state.wires[index];
    assert.equal(result.rfWireSignals.get(cable).lossDb, loss);
    const reading = readMeasurement(state, result, {}, true, { kind: 'wire', wire: cable, fraction: 0.5 });
    near(reading.value, (index === 0 ? -10 : result.levels.air) - loss / 2);
  }
});

test('an intermediate splitter, amplifier and filter preserve the source carrier', () => {
  const state = link({}, 2450e6);
  state.parts.push(
    { id: 'split', type: 'splitter' },
    { id: 'amp', type: 'amp', props: { enabled: 1 } },
    { id: 'bpf', type: 'rfFilter', props: { centerMHz: 2450 } },
  );
  state.wires = [
    wire('tx', 'TX', 'split', 'IN'),
    wire('split', 'OUT1', 'amp', 'IN'),
    wire('amp', 'OUT', 'air', 'IN'),
    wire('air', 'OUT', 'bpf', 'IN'),
    wire('bpf', 'OUT', 'rx', 'RX'),
  ];
  const result = solve(state);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.rfAirPaths.air.frequencyHz, 2450e6);
  near(result.rfAirPaths.air.inputDbm, round(-10 - 10 * Math.log10(2) - 0.5) + 20);
  near(result.received.rx, round(result.rfAirPaths.air.outputDbm) - 1);
});

test('imported malformed source power cannot silently become an air path budget through a filter', () => {
  const state = link();
  state.parts.push(
    { id: 'bpf', type: 'rfFilter', x: 200, y: 120 },
    { id: 'wired-rx', type: 'usrp', x: 500, y: 20 },
  );
  state.wires = [
    wire('tx', 'TX', 'bpf', 'IN'),
    wire('bpf', 'OUT', 'air', 'IN'),
    wire('air', 'OUT', 'rx', 'RX'),
    wire('bpf', 'OUT', 'wired-rx', 'RX'),
  ];
  for (const [invalid, legacy] of [[null, 0], ['bad', 0], ['10', 10], [true, 1]]) {
    state.parts[0].props.txPower = invalid;
    const restored = parseProject(serializeProject(state));
    const result = solve(restored);
    assert.match(result.warnings.join(' '), /upstream transmit power must be a finite number/);
    assert.deepEqual(result.rfAirPaths, {});
    assert.equal(result.received.rx, null);
    assert.equal(pinReading(restored, result, 'air', 'OUT').status, 'no-signal');
    assert.equal(result.levels.tx, legacy);
    assert.equal(result.received['wired-rx'], legacy - 1);
  }
  delete state.parts[0].props.txPower;
  const restored = parseProject(serializeProject(state));
  const result = solve(restored);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.rfAirPaths.air.inputDbm, -1, 'omitted TX power uses the catalog default');
  assert.equal(result.received.rx, round(result.rfAirPaths.air.outputDbm));
});

test('an invalid active air path warns and has no output, including after a prior valid solve', () => {
  for (const [props, frequency, expectedWarning] of [
    [{ rxXM: 0 }, 915e6, /positive finite separation/],
    [{ txXM: -1e308, rxXM: 1e308 }, 915e6, /positive finite separation/],
    [{ rxYM: Infinity }, 915e6, /finite numbers/],
    [{ txBeamwidthDeg: 0 }, 915e6, /beamwidth/],
    [{ rxBeamwidthDeg: 361 }, 915e6, /beamwidth/],
    [{ txFrontBackDb: -1 }, 915e6, /front\/back/],
    [{ rxGainDbi: NaN }, 915e6, /finite numbers/],
    [{ rxXM: 0.001 }, 915e6, /too small/],
    [{}, 0, /transmit carrier/],
    [{}, -1, /transmit carrier/],
    [{}, Infinity, /transmit carrier/],
    [{}, NaN, /transmit carrier/],
    [{}, null, /transmit carrier/],
  ]) {
    const state = link();
    assert.ok(solve(state).rfAirPaths.air);
    state.parts[0].props.frequencyHz = frequency;
    state.parts[1].props = props;
    const result = solve(state);
    assert.match(result.warnings.join(' '), expectedWarning);
    assert.deepEqual(result.rfAirPaths, {});
    assert.equal(result.received.rx, null);
    assert.equal(result.levels.air, null);
    assert.equal(result.active.air, false);
    assert.equal(pinReading(state, result, 'air', 'IN').value, -10);
    assert.equal(pinReading(state, result, 'air', 'OUT').status, 'no-signal');
    assert.equal(pinReading(state, result, 'rx', 'RX').status, 'no-signal');
  }
  const disconnected = link({ rxXM: 0 });
  disconnected.wires.shift();
  const result = solve(disconnected);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.rfAirPaths, {});
});

test('air path participates in RF cycle validation and never invents power inside an imported cycle', () => {
  const state = link();
  state.parts.push({ id: 'bpf', type: 'rfFilter' });
  state.wires = [wire('air', 'OUT', 'bpf', 'IN'), wire('air', 'OUT', 'rx', 'RX')];
  assert.match(connectionError(state, ['bpf', 'OUT'], ['air', 'IN']), /signal cycle/);
  state.wires.push(wire('bpf', 'OUT', 'air', 'IN'));
  const result = solve(state);
  assert.match(result.warnings.join(' '), /signal cycle/);
  assert.equal(result.received.rx, null);
  assert.equal(result.rfWireSignals.size, 0);
  assert.deepEqual(result.rfAirPaths, {});
});

test('modeled coordinates, settings, port wiring and cable loss survive portable project exchange', () => {
  const state = link({ txXM: 12, txYM: 13, rxXM: 21, txAzimuthDeg: -39, txBeamwidthDeg: 90 });
  state.wires[1] = wire('air', 'OUT', 'rx', 'RX', 2, 1.25);
  const result = solve(state);
  const restored = parseProject(serializeProject(state));
  assert.deepEqual(restored.parts[1].props, state.parts[1].props);
  assert.deepEqual(solve(restored).rfAirPaths, result.rfAirPaths);
  assert.equal(solve(restored).received.rx, result.received.rx);
});
