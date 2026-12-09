import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionError, solve } from '../../dist/data.js';
import { parseProject, serializeProject } from '../../dist/project/codec.js';
import { wiringCsv } from '../../dist/export/wiring.js';

const wire = (a, ap, b, bp) => ({from: [a, ap], to: [b, bp]});
const chain = (frequencyHz = 915e6) => ({
  parts: [
    {id: 'tx', type: 'usrp', props: {frequencyHz}},
    {id: 'filter', type: 'rfFilter'},
    {id: 'amp', type: 'amp', props: {enabled: 1}},
    {id: 'rx', type: 'usrp'},
  ],
  wires: [
    wire('tx', 'TX', 'filter', 'IN'),
    wire('filter', 'OUT', 'amp', 'IN'),
    wire('amp', 'OUT', 'rx', 'RX'),
  ],
});

test('filter meters show in-band and out-of-band power on the wired route', () => {
  for (const [frequency, output, rx] of [[915e6, -1.3, 18.1], [925e6, -1.3, 18.1], [945e6, -40.3, -20.9]]) {
    const result = solve(chain(frequency));
    assert.deepEqual(result.warnings, []);
    assert.equal(result.filterInputs.filter, -0.3);
    assert.equal(result.levels.filter, output);
    assert.equal(result.received.rx, rx);
    assert.equal(result.levels.rx, 0, 'RX does not alter the radio’s own TX');
  }
});

test('frequency survives upstream splitting and amplification; detuned filters are configurable', () => {
  const circuit = chain(945e6);
  circuit.parts.push({id: 'split', type: 'splitter'});
  circuit.parts[1].props = { centerMHz: 945, passbandMHz: 2, insertionLoss: 2 };
  circuit.wires = [
    wire('tx', 'TX', 'split', 'IN'),
    wire('split', 'OUT1', 'amp', 'IN'),
    wire('amp', 'OUT', 'filter', 'IN'),
    wire('filter', 'OUT', 'rx', 'RX'),
  ];
  const result = solve(circuit);
  assert.equal(result.filterInputs.filter, 15.59);
  assert.equal(result.levels.filter, 13.59);
  assert.equal(result.received.rx, 13.29);
});

test('filter rejects backward RF and cycles; disconnected input gives no power', () => {
  const circuit = chain();
  assert.match(connectionError(circuit, ['filter', 'IN'], ['rx', 'RX']), /output to an input/);
  circuit.wires.shift();
  assert.match(connectionError(circuit, ['amp', 'OUT'], ['filter', 'IN']), /cycle/i);
  const result = solve(circuit);
  assert.equal(result.filterInputs.filter, null);
  assert.equal(result.levels.filter, null);
  assert.equal(result.received.rx, null);
});

test('the filter and wiring survive project export and are identified in the cable list', () => {
  const fixture = chain(945e6);
  fixture.parts.forEach((part, i) => Object.assign(part, { x: 180 * i, y: 0 }));
  const reloaded = parseProject(serializeProject({ ...fixture, name: 'RF filter' }));
  assert.equal(solve(reloaded).received.rx, -20.9);
  const csv = wiringCsv(reloaded);
  assert.match(csv, /BPF1/);
  assert.equal(csv.split('\n').filter(row => /,RF,/.test(row) || /,rf,/.test(row)).length, 3);
});
