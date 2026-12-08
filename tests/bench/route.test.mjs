import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeJumper } from '../../dist/bench/route.js';

test('top-view jumper has accurate anchors, cardinal segments and avoids a blocking part', () => {
  const start = { x: 40, y: 30 }, end = { x: 150, y: 30 };
  const from = { left: 10, top: 10, right: 40, bottom: 50 };
  const to = { left: 150, top: 10, right: 180, bottom: 50 };
  const blocker = { left: 70, top: 15, right: 120, bottom: 45 };
  const path = routeJumper(start, end, from, to, [blocker]);
  assert.deepEqual(path[0], start);
  assert.deepEqual(path.at(-1), end);
  assert.deepEqual(routeJumper(start, end, from, to, [blocker]), path);
  for (let n = 1; n < path.length; n++) {
    const a = path[n - 1], b = path[n];
    assert.ok(a.x === b.x || a.y === b.y);
    assert.ok(!(a.y === b.y && a.y > blocker.top && a.y < blocker.bottom &&
      Math.max(a.x, b.x) > blocker.left && Math.min(a.x, b.x) < blocker.right));
    assert.ok(!(a.x === b.x && a.x > blocker.left && a.x < blocker.right &&
      Math.max(a.y, b.y) > blocker.top && Math.min(a.y, b.y) < blocker.bottom));
  }
});
