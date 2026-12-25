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

test('empty primary and legacy workspace strings are corruption, not absence', () => {
  for (const name of [key, 'fluxbench.workspace.1', 'fluxbench.studio.1']) {
    const values = new Map([[name, '']]);
    const storage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v) };
    assert.throws(() => restore(storage));
    assert.equal(values.get(name), '');
  }
});

test('section-aware persistence saves independent tools and retains last valid FPGA lab', () => {
  const values = new Map(), storage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v) };
  const last = create();
  last.modules.circuit = { mode: 'op' };
  persist(storage, last);
  last.lab = restore(storage).lab;
  const local = structuredClone(last);
  local.lab.parts.push({ type: 'fpga', id: 'bad-clock', x: 0, y: 0, props: { clockHz: 500 } });
  local.modules.circuit.mode = 'ac';
  const failed = persist(storage, local, last);
  assert.match(failed[0].error, /clockHz/);
  assert.equal(failed[0].section, 'lab');
  assert.equal(restore(storage).modules.circuit.mode, 'ac');
  assert.deepEqual(restore(storage).lab, last.lab);
  assert.equal(local.lab.parts[0].props.clockHz, 500);
  // A malformed independent module cannot prevent the valid Lab edit.
  const next = structuredClone(last);
  next.modules.signal = { snr: NaN };
  next.lab.name = 'Saved independently';
  const errors = persist(storage, next, restore(storage));
  assert.equal(errors[0].section, 'signal');
  assert.equal(restore(storage).lab.name, 'Saved independently');
  assert.equal(restore(storage).modules.signal, undefined);
});
