import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateBackoff, zeroErrorBound } from '../../dist/studio/assessment.mjs';
import { defaults } from '../../dist/studio/ofdm.mjs';

test('zero-error bound and constrained back-off selection', () => {
  assert.ok(Math.abs((1 - zeroErrorBound(10000)) ** 10000 - 0.05) < 1e-12);
  assert.throws(() => zeroErrorBound(0));
  const result = evaluateBackoff({ ...defaults, channel: 'ideal' }, { evmPct: 5 });
  assert.ok(result.first.backoff > 1);
  assert.ok(result.first.evm <= 5);
  assert.equal(
    result.rows.find((row) => row.ok),
    result.first,
  );
  assert.throws(() => evaluateBackoff(defaults, {}));
});

test('zero observed errors do not establish an arbitrarily small BER target', () => {
  const result = evaluateBackoff({ ...defaults, channel: 'ideal' }, {ber: 1e-12});
  assert.ok(result.rows.some(row => row.errors === 0));
  assert.equal(result.first, null);
});
