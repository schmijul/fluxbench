import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../../dist/studio/hardware-model.mjs';
test('do not infer EVM, BER or costs from a model name', () => {
  const results = compare({ frequencyMHz: 100, evmPct: 5, ber: 0.01, budgetEUR: 1500 });
  assert.deepEqual(Object.fromEntries(results.map(({ id, status }) => [id, status])), {
    B200mini: 'unknown',
    'B206mini-i': 'unknown',
    B210: 'unknown',
    pluto: 'fail',
    'libresdr-b210-mini': 'unknown',
    'libresdr-b220-mini': 'unknown',
  });
  for (const { id, checks } of results) {
    for (const key of ['evmPct', 'ber', 'budgetEUR']) {
      const check = checks.find((entry) => entry.key === key);
      assert.equal(check?.status, 'unknown', id + ': ' + key);
      assert.equal(check.actual, null, id + ': ' + key);
    }
  }
  assert.equal(compare({})[0].status, 'unknown');
  assert.equal(compare({ ber: 0 }, [{ ber: 0 }])[0].status, 'pass');
  assert.equal(compare({ budgetEUR: 10 }, [{ priceEUR: 11 }])[0].status, 'fail');
});
test('enforce channel and clock limits, catch invalid targets', () => {
  assert.equal(compare({ rx: 2, sampleRateMSps: 40 })[2].status, 'fail');
  assert.equal(compare({ tx: 1, sampleRateMSps: 40 })[2].status, 'pass');
  assert.throws(() => compare({ sampleRateMSps: 2, bandwidthMHz: 3 }));
  assert.throws(() => compare({ tx: 1.5 }));
  assert.throws(() => compare({ ber: NaN }));
});
