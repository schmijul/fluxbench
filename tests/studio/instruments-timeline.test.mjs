import test from 'node:test';
import assert from 'node:assert/strict';
import { readEvents, timeWindow, symbolAt } from '../../dist/studio/instruments-timeline.mjs';

test('events use relative seconds in stable order, reject invalid timestamps and labels', () => {
  const format = 'fluxbench.events.v1';
  const event = { source: 'SCPI', time: 2, label: 'V' };
  const earlier = { source: 'FPGA', time: 1e-12, label: 'High' };
  assert.deepEqual(readEvents({ format, events: [event, earlier] }), [earlier, event]);
  for (const bad of [{ source: 'other' }, { time: NaN }, { time: -1 }, { label: ' ' }])
    assert.throws(() => readEvents({ format, events: [{ ...event, ...bad }] }));
  assert.throws(() => readEvents({ format, events: Array(2001).fill(event) }));
});

test('window stays inside the recording and retains full bins at both edges', () => {
  assert.deepEqual(timeWindow(256, 1000, 0, 64), { start: 0, end: 64 });
  assert.deepEqual(timeWindow(256, 1000, .1, 64), { start: 68, end: 132 });
  assert.deepEqual(timeWindow(199, 1000, .198, 1024), { start: 71, end: 199 });
  assert.throws(() => timeWindow(199, 1000, .199, 1024));
});

test('symbol selection accounts for training, prefix and global decimation', () => {
  const frame = { start: 20, stride: 10, evm: [1, 2, 3], bins: 5, decimation: 3, points: [0, 3, 6, 9, 12] };
  assert.equal(symbolAt(frame, 19), null);
  assert.deepEqual(symbolAt(frame, 29), { number: 1, evm: 1, points: [0, 3] });
  assert.deepEqual(symbolAt(frame, 30), { number: 2, evm: 2, points: [6, 9] });
  assert.deepEqual(symbolAt(frame, 49), { number: 3, evm: 3, points: [12] });
  assert.equal(symbolAt(frame, 50), null);
});
