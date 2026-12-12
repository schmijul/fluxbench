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
