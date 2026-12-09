import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { solve } from '../../dist/data.js';
import { parseProject } from '../../dist/project/codec.js';

const cli = fileURLToPath(new URL('../../cli/rf-power-json.mjs', import.meta.url));
const wired = JSON.parse(readFileSync(new URL('../../dist/examples/rf-probe.fluxbench.json', import.meta.url), 'utf8'));
const request = project => ({schemaVersion: 1, project});
const call = input => spawnSync(process.execPath, [cli], {
  input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', timeout: 5000,
});

test('wired RF example has the exact solver readings and structured cable IDs', () => {
  const project = structuredClone(wired);
  // The static solver accepts a mixed project but must never execute its code.
  project.parts.push({id: 'control', type: 'arduino', x: 0, y: 0});
  project.scripts.control = 'This is not a valid Arduino sketch.';
  project.backends = {sil: {source: '/some/place/not/to/read.ino'}};
  const result = call(request(project));
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout);
  const expected = solve(parseProject(JSON.stringify(project)));
  assert.equal(response.schemaVersion, 1);
  assert.deepEqual(response.received, expected.received);
  assert.deepEqual(response.received, {tx: null, rx: -18});
  assert.deepEqual(response.filterInputs, {bpf: -22});
  assert.deepEqual(response.rfAirPaths, {});
  assert.deepEqual(response.rfWireSignals, {
    'before-filter': {launchDbm: -15, lossDb: 7},
    'after-filter': {launchDbm: -23, lossDb: 3},
    'after-amp': {launchDbm: -14, lossDb: 4},
  });
  assert.deepEqual(response.warnings, expected.warnings);
});

test('wire IDs follow normalization; ignored duplicate wires have no readings', () => {
  const project = structuredClone(wired);
  delete project.wires[0].id;
  project.wires.push({...project.wires[0], id: 'ignored'});
  const result = call(request(project));
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout);
  assert.deepEqual(response.rfWireSignals['wire-1'], {launchDbm: -15, lossDb: 7});
  assert.equal(Object.hasOwn(response.rfWireSignals, 'ignored'), false);
  assert.match(response.warnings.join(' '), /duplicate/i);
});

test('RF power bridge rejects malformed requests, unsafe IDs and oversize inputs', () => {
  const unsafe = structuredClone(wired);
  unsafe.wires[0].id = '__proto__';
  const cases = [
    ['{oops', /invalid request json/i],
    [{...request(wired), schemaVersion: 9}, /schemaVersion 1/],
    [{...request(wired), outputs: {}}, /schemaVersion 1/],
    [request({...wired, version: 99}), /unsupported project version/],
    [request(unsafe), /invalid ID/],
    [request({...wired, parts: Array(33).fill(null)}), /at most 32 parts and 128 wires/i],
    [request({...wired, wires: Array(129).fill(null)}), /at most 32 parts and 128 wires/i],
    [request({...wired, ignored: 'x'.repeat(5_000_201)}), /request exceeds/i],
  ];
  for (const [req, message] of cases) {
    const result = call(req);
    assert.equal(result.status, 1, result.stdout);
    assert.equal(result.stdout, '');
    const failure = JSON.parse(result.stderr);
    assert.equal(failure.schemaVersion, 1);
    assert.match(failure.error, message);
  }
});
