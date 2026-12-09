import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { demo, solve } from '../../dist/data.js';
import { createFirExample } from '../../dist/fpga/example.js';
import { fpgaWiring } from '../../dist/fpga/wiring.js';
import { firReference } from '../../dist/fpga/iq.js';
import { MAX_PROJECT_BYTES, migrateProject, parseProject, serializeProject } from '../../dist/project/codec.js';

const source = await readFile(new URL('../../dist/examples/fir.sv', import.meta.url), 'utf8');
const firDemo = () => createFirExample(source);

test('a bundled FIR experiment retains the HDL, signed samples, settings and graph on reopen', () => {
  const design = firDemo();
  const board = design.parts.find(part => part.type === 'fpga');
  board.props.clockHz = 2_500_000;
  board.props.resetCycles = 5;
  board.props.tailCycles = 9;
  board.props.gpioMask = 128;
  const text = serializeProject(design);
  const reopened = parseProject(text);
  const { selected, ...expected } = design;
  assert.equal(reopened.format, 'fluxbench');
  assert.equal(reopened.version, 1);
  assert.equal(reopened.name, expected.name);
  assert.ok(!Object.hasOwn(reopened, 'selected'));
  // JSON and the int16 wire format both represent -0 as 0.
  assert.deepEqual(reopened.parts, JSON.parse(JSON.stringify(expected.parts)));
  assert.deepEqual(reopened.wires.map(({ id, ...wire }) => wire), expected.wires);
  assert.equal(reopened.parts.find(part => part.type === 'iqSource').samples.length, 256);
  assert.deepEqual(fpgaWiring(reopened, board.id), fpgaWiring(design, board.id));
  assert.deepEqual(firReference(reopened.parts[0].samples), firReference(design.parts[0].samples));
  assert.equal(serializeProject(reopened), text);
  reopened.parts[0].samples[0][0] = 123;
  assert.notEqual(design.parts[0].samples[0][0], 123);
});

test('legacy RF state retains fallback and board-specific sketches and useful wire properties', () => {
  const design = demo();
  design.wires[1].id = 'wire-1';
  design.wires[2].lengthM = 5;
  design.wires[2].lossPerM = 0.3;
  design.scripts = { uno: '// my sketch\n' };
  const project = migrateProject(design);
  assert.equal(project.name, 'RF Control');
  assert.equal(project.code, design.code);
  assert.deepEqual(project.scripts, design.scripts);
  assert.deepEqual(project.wires.map(wire => wire.id), ['wire-2', 'wire-1', 'wire-3', 'wire-4']);
  const text = serializeProject(project);
  const reopened = parseProject('\ufeff' + text);
  assert.deepEqual(reopened, project);
  assert.equal(serializeProject(reopened), text);
  assert.equal(solve(reopened, { uno: { 7: 1 } }).levels.splitter, 14.69);
});

test('optional profiles, scenarios and local backend descriptors survive canonical reordering', () => {
  const design = {
    format: 'fluxbench', version: 1, name: 'Local lab scenario',
    parts: [], wires: [], scripts: {},
    scenario: { durationMs: 0, inputs: [], checks: [] },
    profiles: { usrp: 'b206mini-i' },
    backends: { lab: { inputs: ['examples/lab/loopback.json'], status: 'pending' } },
  };
  assert.deepEqual(parseProject(serializeProject(design)), design);
  const reversed = structuredClone(design);
  reversed.scenario = { checks: [], inputs: [], durationMs: 0 };
  assert.equal(serializeProject(reversed), serializeProject(design));
});

test('invalid input produces actionable errors before replacing an open project', () => {
  const document = () => JSON.parse(serializeProject(firDemo()));
  const badCase = (edit, expectedError) => {
    const value = document();
    edit(value);
    assert.throws(() => parseProject(JSON.stringify(value)), expectedError);
  };
  assert.throws(() => parseProject('{'), /invalid JSON/);
  assert.throws(() => parseProject(JSON.stringify(firDemo())), /versioned Fluxbench project/);
  assert.throws(() => parseProject(' '.repeat(MAX_PROJECT_BYTES + 1)), /5 MB limit/);
  badCase(value => { value.version = 2; }, /unsupported project version/);
  badCase(value => { value.wires[0].from[0] = 'missing'; }, /wires\[0\]\.from: unknown part/);
  badCase(value => { value.wires[0].from[1] = 'TX'; }, /wires\[0\]\.from: unknown pin/);
  badCase(value => { value.parts[0].id = value.parts[1].id; }, /duplicate ID/);
  badCase(value => { value.parts[0].samples[0][1] = -32769; }, /samples\[0\]\[1\]/);
  badCase(value => { value.parts[1].props.clockHz = 99; }, /clockHz/);
  badCase(value => { value.scripts.bad = '// dangling sketch'; }, /scripts\.bad/);
  badCase(value => { value.backends = JSON.parse('{ "__proto__": { "dangerous": true } }'); }, /reserved key/);
});

test('component names are optional presentation data and preserve IDs, geometry and RF results', () => {
  const design = demo();
  design.parts[0].name = '  RF <source> 🎛️  ';
  design.parts[1].name = 'Bias controller';
  design.parts[2].name = 'Bias controller';
  design.parts[3].name = ' ';
  const baseline = migrateProject(demo());
  const reopened = parseProject(serializeProject(design));
  assert.deepEqual(reopened.parts.map(p => p.name), ['RF <source> 🎛️', 'Bias controller', 'Bias controller', undefined]);
  assert.deepEqual(reopened.parts.map(({name, ...part}) => part), baseline.parts);
  assert.deepEqual(reopened.wires, baseline.wires);
  assert.deepEqual(solve(reopened, {uno:{7:1}}), solve(baseline, {uno:{7:1}}));
  assert.deepEqual(parseProject(serializeProject(reopened)), reopened);
});

test('project component names reject controls and oversized or non-string values', () => {
  for (const name of ['', 'x'.repeat(256), 'AC Puls / Messpunkt ②']) {
    const design = demo();
    design.parts[0].name = name;
    assert.equal(parseProject(serializeProject(design)).parts[0].name, name || undefined);
  }
  for (const name of [23, null, 'x'.repeat(257), 'line\nbreak', 'tab\tinside', 'bad\u007fname', 'invisible\u202e', 'line\u2028separator']) {
    const design = demo();
    design.parts[0].name = name;
    assert.throws(() => serializeProject(design), /parts\[0\]\.name: Use up to 256 characters/);
  }
});
