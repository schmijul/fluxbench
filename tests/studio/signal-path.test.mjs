import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { encode, decode, key, v1Key, persist, restore } from '../../dist/studio/project.mjs';
import { evaluateSignal, sweepSignal, capturePath } from '../../dist/studio/signal-engine.mjs';
import { baseband, activeInputs } from '../../dist/studio/signal-path.mjs';
import { evaluateBackoff } from '../../dist/studio/assessment.mjs';
import { reconcile } from '../../dist/studio/sharing.mjs';

const fixture = readFileSync(
  new URL('../../dist/examples/filter.fluxbench-studio.json', import.meta.url),
  'utf8',
);
const touchstone = {
  marker: 915,
  stages: [
    {
      type: 'file',
      name: 'pad.s2p',
      data: '# MHz S RI R 50\n914 0 0 .4 .1 .4 .1 0 0\n916 0 0 .5 .3 .5 .3 0 0',
    },
  ],
};

test('reopened 915 MHz filter retains probe, seed, wiring and pinned comparison', () => {
  const doc = decode(fixture);
  const { path } = doc.experiment;
  assert.deepEqual(path, { kind: 'lab', probe: 'rx/RX' });
  const config = doc.modules.signal;
  doc.experiment.pinned = structuredClone({ ...doc.experiment, config, ...activeInputs(path, doc.lab) });
  config.sampleRate = 1e6;
  doc.lab.wires.reverse();
  const saved = decode(encode(doc));
  const ref = saved.experiment.pinned;
  const baseline = evaluateSignal(ref.config, ref);
  const wide = evaluateSignal(saved.modules.signal, { path: saved.experiment.path, lab: saved.lab });
  for (const [result, evm, errors] of [
    [baseline, 1.427, 0],
    [wide, 14.25, 2],
  ]) {
    assert.equal(result.config.seed, 42);
    assert.ok(Math.abs(result.metrics.evm - evm) < 0.01);
    assert.equal(result.metrics.bits, 2688);
    assert.equal(result.metrics.errors, errors);
  }
  saved.lab.wires.length = 0;
  assert.throws(() => evaluateSignal(config, { path, lab: saved.lab }), /RF cables/);
  assert.deepEqual(evaluateSignal(ref.config, ref).metrics, baseline.metrics);
});

test('both sweeps preserve Lab or Touchstone path at every operating point', () => {
  const {
    lab,
    modules: { signal },
    experiment,
  } = decode(fixture);
  const config = { ...signal, symbols: 4, channel: 'awgn', snr: 32 };
  const snrs = [15, 32, 55];
  for (const inputs of [
    { lab, path: experiment.path },
    { network: touchstone, path: { kind: 'network' } },
  ]) {
    const rows = sweepSignal(config, snrs, inputs);
    assert.notEqual(rows[1].evm, evaluateSignal(config).metrics.evm);
    rows.forEach((metrics, i) => {
      assert.deepEqual(metrics, evaluateSignal({ ...config, snr: snrs[i] }, inputs).metrics);
    });
    const pa = evaluateBackoff(config, { evmPct: 8 }, undefined, inputs);
    assert.equal(pa.rows.length, 14);
    for (const { backoff, evm, errors } of pa.rows) {
      const { metrics } = evaluateSignal({ ...config, backoff }, inputs);
      assert.equal(metrics.evm, evm);
      assert.equal(metrics.errors, errors);
    }
  }
});

test('captures require the same external CF32 samples and rate, sweeps reject them', async () => {
  const doc = decode(fixture);
  const config = doc.modules.signal;
  const { rx } = evaluateSignal(config);
  const path = await capturePath(rx, config.sampleRate);
  assert.equal(path.sha256, createHash('sha256').update(new DataView(rx.buffer)).digest('hex'));
  doc.experiment.path = path;
  const saved = decode(encode(doc));
  assert.deepEqual(await capturePath(rx, config.sampleRate, saved.experiment.path), path);
  assert.throws(() => evaluateSignal(config, { path }), /Reattach/);
  assert.throws(() => sweepSignal(config, [0, 1], { path }), /simulated/);
  assert.throws(() => evaluateBackoff(config, {}, undefined, { path }), /simulated/);
  await assert.rejects(capturePath(rx, 1e6, path), /SHA-256/);
  rx[1] += 0.01;
  await assert.rejects(capturePath(rx, config.sampleRate, path), /SHA-256/);
});

test('Studio v1 opens in baseband, migration preserves its source and rejects incomplete v2 files', () => {
  const legacy = JSON.parse(fixture);
  legacy.version = 1;
  delete legacy.experiment;
  delete legacy.modules.network;
  const source = JSON.stringify(legacy);
  const values = new Map([[v1Key, source]]);
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
  const migrated = restore(storage);
  assert.deepEqual(migrated.experiment, baseband());
  persist(storage, migrated);
  assert.equal(JSON.parse(values.get(key)).version, 2);
  assert.equal(values.get(v1Key), source);
  const base = baseband();
  for (const change of [
    { engine: 'future' },
    { path: { kind: 'lab', probe: 'n2' } },
    { path: { kind: 'capture', sampleRate: 1e6, sha256: 'bad' } },
    { path: { kind: 'network' } },
    { pinned: { ...base, config: {}, lab: {} } },
    { snrs: [0, 0] },
    { snrs: [0, Infinity] },
    { capture: [0, 0] },
  ]) {
    assert.throws(() =>
      decode(JSON.stringify({ ...legacy, version: 2, experiment: { ...base, ...change } })),
    );
  }
});

test('concurrent changes to an active probe require a choice and signal settings never detach from their path', () => {
  const base = decode(fixture);
  const remote = structuredClone(base);
  remote.lab.wires.pop();
  assert.deepEqual(reconcile(base, base, remote, 'signal').conflicts, ['lab']);
  remote.experiment = baseband();
  remote.modules.signal.seed = 485;
  const { merged } = reconcile(base, base, remote, 'signal', 'saved');
  assert.equal(merged.modules.signal.seed, 485);
  assert.deepEqual(merged.experiment, baseband());
});
