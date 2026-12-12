import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experiment, checkModel } from '../../dist/studio/receiver-core.mjs';
import { simulate } from '../../dist/studio/ofdm.mjs';

test('IQ equalizer trains without access to the test frame and replays its saved weights', () => {
  const a = experiment({ epochs: 4 }),
    b = experiment({ epochs: 4, testSeed: 100 });
  assert.deepEqual(a.model, b.model);
  assert.notDeepEqual(a.before, b.before);
  assert.ok(a.corrected.evm < a.baseline.evm / 3);
  assert.ok(a.corrected.errors < a.baseline.errors);
  const saved = JSON.parse(JSON.stringify(a.model));
  const capture = simulate({ ...a.config, seed: a.testSeed }).rx;
  const replay = experiment({}, {}, null, saved, capture);
  assert.deepEqual(replay.after, a.after);
  assert.deepEqual(replay.corrected, a.corrected);
  assert.deepEqual(replay.history, []);
  assert.throws(() => experiment({ testSeed: 42 }), /differ/);
  assert.throws(() => checkModel({ ...saved, weights: [0] }), /84/);
  saved.weights[31] = NaN;
  assert.throws(() => checkModel(saved), /finite/);
});
test('Receiver guards against downsampled or coded frames and accepts clean BPSK', () => {
  const settings = { source: 'project', epochs: 3 };
  assert.throws(() => experiment(settings, { symbols: 200 }), /8,192/);
  assert.throws(() => experiment(settings, { code: 'polar' }), /FEC/);
  const ideal = experiment(settings, { modulation: 2, channel: 'ideal', symbols: 2 });
  assert.equal(ideal.corrected.errors, 0);
  assert.equal(ideal.baseline.bits, ideal.before.length);
});
