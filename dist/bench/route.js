// Orthogonal, display-only jumper routing. The electrical graph is unchanged.
// Route from the real screen-space pin anchors, with short outward stubs.
const between = (v, a, b) => v > Math.min(a, b) && v < Math.max(a, b);

function outward(anchor, rect) {
  const choices = [
    { distance: Math.abs(anchor.x - rect.left), x: -1, y: 0 },
    { distance: Math.abs(anchor.x - rect.right), x: 1, y: 0 },
    { distance: Math.abs(anchor.y - rect.top), x: 0, y: -1 },
    { distance: Math.abs(anchor.y - rect.bottom), x: 0, y: 1 },
  ];
  return choices.sort((a, b) => a.distance - b.distance)[0];
}

function overlapsInterior(a, b, rect) {
  const p = 3;
  if (a.x === b.x) return between(a.x, rect.left + p, rect.right - p)
    && Math.max(a.y, b.y) > rect.top + p && Math.min(a.y, b.y) < rect.bottom - p;
  return between(a.y, rect.top + p, rect.bottom - p)
    && Math.max(a.x, b.x) > rect.left + p && Math.min(a.x, b.x) < rect.right - p;
}

function collides(a, b, c, d) {
  // Count shared tracks and crossings as visual ambiguity, not electrical joins.
  const ah = a.y === b.y, ch = c.y === d.y;
  if (ah && ch) return Math.abs(a.y - c.y) < 6
    && Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) > Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
  if (!ah && !ch) return Math.abs(a.x - c.x) < 6
    && Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) > Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
  const h1 = ah ? a : c, h2 = ah ? b : d;
  const v1 = ah ? c : a, v2 = ah ? d : b;
  return between(v1.x, h1.x, h2.x) && between(h1.y, v1.y, v2.y);
}

export function routeJumper(start, end, fromRect, toRect, obstacles = [], lane = 0, previous = [], total = 1) {
  // Reserve earlier wires the outermost exit lane, so a later adjacent pin's
  // shorter stub does not pierce their track above a component header.
  const stub = 14 + Math.min(5, Math.max(0, total - lane - 1)) * 12;
  const startDirection = outward(start, fromRect);
  const endDirection = outward(end, toRect);
  const s = { x: start.x + startDirection.x * stub, y: start.y + startDirection.y * stub };
  const e = { x: end.x + endDirection.x * stub, y: end.y + endDirection.y * stub };
  const blockers = [...obstacles, fromRect, toRect];
  // Midpoints and lanes outside components give a deterministic escape route.
  const gap = 17 + (lane % 5) * 7;
  const xs = [(s.x + e.x) / 2 + (lane % 3 - 1) * 7,
    Math.min(s.x, e.x, ...blockers.map(r => r.left)) - gap,
    Math.max(s.x, e.x, ...blockers.map(r => r.right)) + gap];
  const ys = [(s.y + e.y) / 2 + (lane % 3 - 1) * 7,
    Math.min(s.y, e.y, ...blockers.map(r => r.top)) - gap,
    Math.max(s.y, e.y, ...blockers.map(r => r.bottom)) + gap];
  const candidates = [
    ...xs.map(x => [start, s, { x, y: s.y }, { x, y: e.y }, e, end]),
    ...ys.map(y => [start, s, { x: s.x, y }, { x: e.x, y }, e, end]),
  ];
  const score = path => path.slice(1).reduce((sum, p, i) => {
    const prev = path[i];
    const length = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    // Ignore the short endpoint stubs, which necessarily touch their own part.
    const hits = i === 0 || i === path.length - 2 ? 0
      : blockers.filter(rect => overlapsInterior(prev, p, rect)).length;
    const crossings = previous.reduce((n, route) => n + route.slice(1).filter((q, j) =>
      collides(prev, p, route[j], q)).length, 0);
    return sum + length + hits * 10000 + crossings * 4000;
  }, 0);
  return candidates.reduce((best, path) => score(path) < score(best) ? path : best);
}
