const lerp = (a, b, t) => ({x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t});
const length = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/** CSS pixel lengths along the same route shown on the canvas. */
export function routeMetrics(points) {
  let total = 0;
  const segments = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const distance = length(a, b);
    if (!distance) continue;
    segments.push({a, b, offset: total, distance});
    total += distance;
  }
  return { segments, total };
}

export function projectRoutePoint(route, point) {
  if (!route?.total) return null;
  let nearest = null;
  for (const {a, b, offset, distance} of route.segments) {
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * (b.x - a.x) + (point.y - a.y) * (b.y - a.y)) / (distance * distance)));
    const hit = lerp(a, b, t), separation = length(hit, point);
    if (nearest && separation >= nearest.distance) continue;
    nearest = { point: hit, distance: separation, fraction: (offset + distance * t) / route.total };
  }
  return nearest;
}

export function pointAlongRoute(route, fraction) {
  if (!route?.total) return null;
  const distance = Math.max(0, Math.min(1, fraction)) * route.total;
  const segment = route.segments.find(s => s.offset + s.distance >= distance) ?? route.segments.at(-1);
  return lerp(segment.a, segment.b, (distance - segment.offset) / segment.distance);
}

export function quadraticPoints(start, control, end, samples = 8) {
  return Array.from({ length: samples }, (_, i) => {
    const t = (i + 1) / samples;
    return lerp(lerp(start, control, t), lerp(control, end, t), t);
  });
}

export function cubicPoints(start, control1, control2, end, samples = 32) {
  return Array.from({ length: samples }, (_, i) => {
    const t = (i + 1) / samples;
    const a = lerp(start, control1, t), b = lerp(control1, control2, t), c = lerp(control2, end, t);
    return lerp(lerp(a, b, t), lerp(b, c, t), t);
  });
}
