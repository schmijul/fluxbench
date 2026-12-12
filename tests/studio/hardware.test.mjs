import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../../dist/studio/hardware-model.mjs';
test('do not infer EVM, BER or costs from a model name', () => {
  const results = compare({ frequencyMHz: 100, evmPct: 5, budgetEUR: 1500 });
  assert.deepEqual(
    results.map((r) => r.status),
    ['unknown', 'unknown', 'unknown', 'fail'],
  );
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
