import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBreadboardSession } from './experiment.mjs';

test('button and rail gap reflect real digital solve; invalid operations do not change state', () => {
  const session = createBreadboardSession();
  assert.deepEqual(session.read(), {pressed:false,d13:'LOW',led:false,groundConnected:true,groundHole:'GND5',warnings:[]});
  assert.equal(session.press(true).led, true);
  assert.equal(session.moveGround('GND10').led, false);
  assert.equal(session.read().d13, 'HIGH');
  assert.equal(session.moveGround('GND5').led, true);
  assert.throws(() => session.press('true'), TypeError);
  assert.throws(() => session.moveGround('GND2'), RangeError);
  assert.throws(() => session.moveGround('A1'), RangeError);
  assert.equal(session.read().groundHole,'GND5');
  assert.equal(session.press(false).led,false);
});
