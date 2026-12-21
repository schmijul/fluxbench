import test from 'node:test';
import assert from 'node:assert/strict';
import { createRcSampler } from '../../dist/bench/rc-sampler.mjs';

const fixture = { resistanceOhms: 1000, capacitanceFarads: 1e-6 };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12);

test('1 ms RC step follows exact rise and fall, continuous at each edge', () => {
  const rc = createRcSampler(fixture);
  rc.drive(0, 5);
  assert.equal(rc.sample(0), 0);
  const atEdge = 5 * (1 - Math.exp(-1));
  close(rc.sample(1000), atEdge);
  rc.drive(1000, 0);
  close(rc.sample(1000), atEdge);
  close(rc.sample(2000), atEdge * Math.exp(-1));
});

test('isolated D5 cannot charge an RC tied to ground', () => {
  const rc = createRcSampler({ ...fixture, initialVolts: 1, groundedInput: true });
  rc.drive(0, 5);
  rc.drive(500, 0);
  rc.drive(1000, 5);
  close(rc.sample(2000), Math.exp(-2));
});

test('samples do not change the trajectory and time cannot run backwards', () => {
  const sampled = createRcSampler(fixture);
  const direct = createRcSampler(fixture);
  for (const rc of [sampled, direct]) rc.drive(0, 5);
  for (let timeUs = 0; timeUs < 1000; timeUs++) sampled.sample(timeUs);
  assert.equal(sampled.sample(1000), direct.sample(1000));
  assert.throws(() => sampled.drive(999, 0), RangeError);
  assert.throws(() => sampled.sample(1000.5), RangeError);
  assert.throws(() => sampled.drive(1000, Infinity), TypeError);
  assert.throws(() => createRcSampler({ ...fixture, resistanceOhms: 0 }), RangeError);
});
