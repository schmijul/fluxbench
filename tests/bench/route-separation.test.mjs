import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeJumper } from '../../dist/bench/route.js';

test('adjacent Arduino pins use separate exit lanes without overlapping tracks', () => {
  const board = { left: 165, right: 416, top: 367, bottom: 524 };
  const button = { left: 782, right: 842, top: 235, bottom: 295 };
  const led = { left: 985, right: 1040, top: 545, bottom: 587 };
  const first = routeJumper({ x: 253, y: 374 }, { x: 774, y: 265 }, board, button, [led], 0, [], 3);
  const second = routeJumper({ x: 354, y: 374 }, { x: 977, y: 565 }, board, led, [button], 1, [first], 3);
  assert.deepEqual(first[0], { x: 253, y: 374 });
  assert.deepEqual(second[0], { x: 354, y: 374 });
  assert.deepEqual(first.at(-1), { x: 774, y: 265 });
  assert.deepEqual(second.at(-1), { x: 977, y: 565 });
  for (const [a, b] of first.slice(1).map((p, i) => [first[i], p])) {
    for (const [c, d] of second.slice(1).map((p, i) => [second[i], p])) {
      if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < 6) {
        assert.ok(Math.min(Math.max(a.x,b.x), Math.max(c.x,d.x)) <= Math.max(Math.min(a.x,b.x), Math.min(c.x,d.x)), 'horizontal wires share a track');
      }
      if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < 6) {
        assert.ok(Math.min(Math.max(a.y,b.y), Math.max(c.y,d.y)) <= Math.max(Math.min(a.y,b.y), Math.min(c.y,d.y)), 'vertical wires share a track');
      }
    }
  }
});
