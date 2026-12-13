import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  create,
  encode,
  decode,
  restore,
  timeline,
  persist,
  key,
  legacyKey,
} from '../../dist/studio/project.mjs';
import { readFileSync } from 'node:fs';
const lab = readFileSync(
  new URL('../../dist/examples/rf-spectrum-probe.fluxbench.json', import.meta.url),
  'utf8',
);

test('legacy saves and standalone lab files upgrade without touching original', () => {
  const values = new Map([[legacyKey, lab]]);
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
  const project = restore(storage);
  assert.deepEqual(decode(lab), project);
  project.modules.signal = { modulation: 256 };
  persist(storage, project);
  assert.deepEqual(restore(storage), project);
  assert.equal(values.get(legacyKey), lab);
  assert.deepEqual(decode(encode(project)), project);
  assert.ok(values.get(key));
});
test('reject invalid project types and dangerous properties before replacement', () => {
  const project = create();
  const valid = JSON.parse(encode(project));
  for (const invalid of [
    { ...valid, version: 99 },
    { ...valid, modules: { unknown: {} } },
    { ...valid, lab: {} },
    { ...valid, modules: { signal: [] } },
  ])
    assert.throws(() => decode(JSON.stringify(invalid)));
  assert.throws(() =>
    decode(encode(project).replace('"modules": {}', '"modules":{"signal":{"__proto__":{}}}')),
  );
});
test('undo bounds and divergent editing', () => {
  const log = timeline(create());
  for (let i = 0; i < 50; i++) log.push(i);
  for (let i = 0; i < 50; i++) log.undo();
  assert.equal(log.value, 9);
  assert.equal(log.redo(), 10);
  log.push('new branch');
  assert.equal(log.canRedo, false);
  assert.equal(log.undo(), 10);
});

import { reconcile } from '../../dist/studio/sharing.mjs';
test('Cross-tab merging preserves independent tools and resolves overlapping edits explicitly', () => {
  const base = create();
  const local = { ...base, modules: { signal: { fft: 64 }, circuit: { mode: 'ac' } } };
  const remote = { ...base, modules: { network: { marker: 900 }, signal: { fft: 128 } } };
  const review = reconcile(base, local, remote, 'network');
  assert.deepEqual(review.conflicts, ['signal', 'network']);
  const here = reconcile(base, local, remote, 'signal', 'here');
  assert.equal(here.merged.modules.network.marker, 900);
  assert.equal(here.merged.modules.signal.fft, 64);
  const saved = reconcile(base, local, remote, 'signal', 'saved');
  assert.equal(saved.merged.modules.signal.fft, 128);
  assert.equal(saved.merged.modules.circuit.mode, 'ac');
  const removed = reconcile(remote, remote, base, 'signal', 'saved');
  assert.deepEqual(removed.merged, base);
  const history = timeline(base);
  history.push(local);
  history.reset(remote);
  assert.equal(history.canUndo, false);
  assert.equal(history.undo(), remote);
});
