import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parseProject, serializeProject} from '../../dist/project/codec.js';

const bundledExample = () => parseProject(readFileSync(
  new URL('../../dist/examples/rf-spectrum-probe.fluxbench.json', import.meta.url), 'utf8',
));
const external = {source: 'external-sc16', txId: 'tx', sampleRate: 2_000_000, sha256: 'abc12345'.repeat(8)};

test('RF replay keeps only the source identity; legacy examples need no metadata', () => {
  const project = bundledExample();
  assert.equal(project.rfReplay, undefined);
  project.rfReplay = {...external, name: 'private.sc16', path: '/private/path/private.sc16', bytes: [0, 1, 2, 3]};
  const text = serializeProject(project);
  const reopened = parseProject(text);
  assert.deepEqual(reopened.rfReplay, external);
  assert.doesNotMatch(text, /private|"bytes"/);
  assert.equal(serializeProject(reopened), text);
  project.rfReplay = {source: 'bundled', txId: 'tx', sampleRate: 3_000_000};
  assert.deepEqual(parseProject(serializeProject(project)).rfReplay, project.rfReplay);
});

test('malformed replay references fail instead of reverting to the bundled file', () => {
  const project = bundledExample();
  for (const [invalid, error] of [
    [{sampleRate: 1}, /rfReplay\.sampleRate/],
    [{sampleRate: 2_000_000.1}, /rfReplay\.sampleRate/],
    [{sha256: '../private.sc16'}, /rfReplay\.sha256/],
    [{sha256: undefined}, /rfReplay\.sha256/],
    [{txId: 'bpf'}, /rfReplay\.txId/],
    [{txId: '../private'}, /rfReplay\.txId/],
    [{source: 'unknown'}, /rfReplay\.source/],
  ]) {
    assert.throws(() => parseProject(JSON.stringify({...project, rfReplay: {...external, ...invalid}})), error);
  }
  // An editable project can still be saved after removing the intended TX.
  const unresolved = {...external, txId: 'removed-tx'};
  assert.deepEqual(parseProject(serializeProject({...project, rfReplay: unresolved})).rfReplay, unresolved);
});

import {generateTones, parsePairs, pairsToSc16, pairsToText, samplesToSc16} from '../../dist/rf-link/iq-source.mjs';

test('typed I/Q survives project export and clips once per pair in SC16', () => {
  const pairs = parsePairs('0.5, 0\n-1 1\n2; -2');
  assert.deepEqual(parsePairs(pairsToText(pairs)), pairs);
  const replay = {source: 'pairs', txId: 'tx', sampleRate: 1e6, pairs};
  const text = serializeProject({...bundledExample(), rfReplay: replay});
  assert.deepEqual(parseProject(text).rfReplay, replay);
  const {bytes, clippedPairs} = pairsToSc16(pairs);
  assert.equal(clippedPairs, 1);
  assert.deepEqual([...bytes], [0,64,0,0,0,128,255,127,255,127,0,128]);
  for (const line of ['0,', '1,2,3', 'NaN,3', '', '0,0\n'.repeat(4097)])
    assert.throws(() => parsePairs(line));
  for (const invalid of [[], [[0]], [[0, null]], [[0, 0, 0]]])
    assert.throws(() => serializeProject({...bundledExample(), rfReplay: {...replay, pairs: invalid}}));
});

test('generated complex tones retain frequency, level and phase with Nyquist checked at playback', () => {
  const tones = [{frequencyHz: 250000, amplitudeDbfs: 0, phaseDeg: 90}];
  const replay = {source: 'tones', txId: 'tx', sampleRate: 1e6, tones, length: 4};
  const reopened = parseProject(serializeProject({...bundledExample(), rfReplay: replay}));
  assert.deepEqual(reopened.rfReplay, replay);
  const {bytes} = samplesToSc16(generateTones(reopened.rfReplay));
  assert.deepEqual([...bytes], [0,0,255,127,0,128,0,0,0,0,0,128,255,127,0,0]);
  assert.throws(() => generateTones({...replay, sampleRate: 500000}), /Nyquist/);
  assert.throws(() => generateTones({...replay, length: 8193}));
  assert.throws(() => generateTones({...replay, tones: []}));
});
