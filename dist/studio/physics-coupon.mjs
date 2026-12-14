import { boardRecords } from './physics-routes.mjs';
import { check } from './physics-rf.mjs';

// A reviewed two-layer test coupon. All lengths are in millimetres. Keep the
// native schema numeric so a project cannot introduce XML or probe filenames.
export const sampleCoupon = {
  size: [24, 12],
  height: 0.8,
  er: 4.2,
  tangent: 0.017,
  tracks: [{ a: [6, 6], b: [18, 6], width: 1.6 }],
  vias: [],
};
const coord = (a, b) => a[0] === b[0] && a[1] === b[1];
function pair(x) {
  if (!Array.isArray(x) || x.length !== 2 || !x.every(Number.isFinite))
    throw Error('Use two finite PCB coordinates.');
  return x;
}
function bounds({ a, b, width }) {
  const d = width / 2;
  return [
    Math.min(a[0], b[0]) - (a[0] === b[0] ? d : 0),
    Math.min(a[1], b[1]) - (a[1] === b[1] ? d : 0),
    Math.max(a[0], b[0]) + (a[0] === b[0] ? d : 0),
    Math.max(a[1], b[1]) + (a[1] === b[1] ? d : 0),
  ];
}
export function coupon(c) {
  if (
    !c ||
    !Array.isArray(c.tracks) ||
    !c.tracks.length ||
    c.tracks.length > 32 ||
    !Array.isArray(c.vias) ||
    c.vias.length > 32
  )
    throw Error('Use 1–32 RF segments and up to 32 ground vias.');
  const size = pair(c.size);
  for (const s of size) check(s, 4, 150, 'Board size (mm)');
  check(c.height, 0.2, 3, 'Dielectric height (mm)');
  check(c.er, 1, 16, 'Relative permittivity');
  check(c.tangent, 0, 0.1, 'Loss tangent');
  const inside = (r) => {
    if (r[0] < 0 || r[1] < 0 || r[2] > size[0] || r[3] > size[1])
      throw Error('Copper extends beyond the board outline.');
  };
  const tracks = c.tracks.map(({ a, b, width }) => {
    pair(a);
    pair(b);
    check(width, 0.2, 8, 'Track width (mm)');
    if (coord(a, b) || (a[0] !== b[0] && a[1] !== b[1]))
      throw Error('Use nonzero horizontal and vertical RF segments.');
    const rect = bounds({ a, b, width });
    inside(rect);
    return { a, b, width, rect };
  });
  const ends = tracks
    .flatMap((t) => [t.a, t.b])
    .filter((p) => tracks.filter((t) => coord(t.a, p) || coord(t.b, p)).length === 1);
  if (ends.length !== 2) throw Error('Expected one unbranched RF track with two open ends.');
  const ordered = [];
  let point = ends[0];
  while (tracks.length) {
    const i = tracks.findIndex((t) => coord(t.a, point) || coord(t.b, point));
    if (i === -1) throw Error('Disconnects and loops are unsupported.');
    const [t] = tracks.splice(i, 1);
    const next = coord(t.a, point) ? t.b : t.a;
    ordered.push({ ...t, a: point, b: next });
    point = next;
  }
  for (const [i, t] of ordered.entries()) {
    const [x, y, u, v] = t.rect;
    for (const [j, z] of ordered.slice(0, i).entries()) {
      const [m, n, p, q] = z.rect;
      if (j === i - 1 && (t.a[0] === t.b[0]) !== (z.a[0] === z.b[0])) continue;
      if (
        j === i - 1
          ? Math.min(u, p) > Math.max(x, m) && Math.min(v, q) > Math.max(y, n)
          : Math.min(u, p) >= Math.max(x, m) && Math.min(v, q) >= Math.max(y, n)
      )
        throw Error('Check for overlapping tracks.');
    }
  }
  const vias = c.vias.map(({ at, size: diameter }) => {
    const [x, y] = pair(at),
      r = check(diameter, 0.2, 4, 'Via diameter (mm)') / 2;
    inside([x - r, y - r, x + r, y + r]);
    if (ordered.some(({ rect: [a, b, u, v] }) => x >= a - r && x <= u + r && y >= b - r && y <= v + r))
      throw Error('A ground via touches the RF track.');
    return { at, size: diameter };
  });
  const ports = [ordered[0], ordered.at(-1)].map((t, i) => {
    const [x, y] = i ? t.b : t.a;
    const dx = t.a[0] === t.b[0] ? t.width / 2 : 0,
      dy = dx ? 0 : t.width / 2;
    return { x, y, dx, dy };
  });
  return { size, height: c.height, er: c.er, tangent: c.tangent, tracks: ordered, vias, ports };
}
export function importCoupon(text) {
  const nodes = boardRecords(text, [
    'segment',
    'net',
    'via',
    'arc',
    'setup',
    'zone',
    'footprint',
    'gr_rect',
    'gr_line',
    'gr_arc',
    'gr_poly',
  ]);
  const all = (n, k) => n.filter((x) => Array.isArray(x) && x[0] === k);
  const arg = (n, k) => all(n, k)[0]?.[1];
  const xy = (n, k) => pair(all(n, k)[0]?.slice(1).map(Number));
  const outlines = nodes.filter((n) => arg(n, 'layer') === 'Edge.Cuts');
  if (outlines.length !== 1 || outlines[0][0] !== 'gr_rect')
    throw Error('Use one rectangular Edge.Cuts outline.');
  const start = xy(outlines[0], 'start'),
    end = xy(outlines[0], 'end');
  const local = (n, k) => xy(n, k).map((v, i) => +(v - Math.min(start[i], end[i])).toFixed(6));
  const layers = all(all(all(nodes, 'setup')[0] || [], 'stackup')[0] || [], 'layer');
  const dielectric = layers.filter((n) => ['core', 'prepreg'].includes(arg(n, 'type')));
  if (
    dielectric.length !== 1 ||
    layers
      .filter((n) => n[1]?.endsWith('.Cu'))
      .map((n) => n[1])
      .join() !== 'F.Cu,B.Cu'
  )
    throw Error('Use two copper layers and one specified dielectric in the stack-up.');
  const material = dielectric[0];
  const segments = all(nodes, 'segment'),
    signal = arg(segments[0] || [], 'net');
  const ground = all(nodes, 'net').find((n) => n[2] === 'GND')?.[1] ?? 'GND';
  if (
    !signal ||
    signal === '0' ||
    signal === ground ||
    segments.some((n) => arg(n, 'net') !== signal || arg(n, 'layer') !== 'F.Cu') ||
    all(nodes, 'arc').length ||
    all(nodes, 'footprint').length ||
    all(nodes, 'zone').length
  )
    throw Error(
      'Export an isolated F.Cu signal coupon without pads, zones or arcs. B.Cu is modeled as a continuous reference plane.',
    );
  const tracks = segments.map((n) => ({
    a: local(n, 'start'),
    b: local(n, 'end'),
    width: Number(arg(n, 'width')),
  }));
  const vias = all(nodes, 'via').map((n) => {
    if (arg(n, 'net') !== ground || all(n, 'layers')[0]?.slice(1).join() !== 'F.Cu,B.Cu')
      throw Error('Only through vias connected to GND are supported.');
    return { at: local(n, 'at'), size: Number(arg(n, 'size')) };
  });
  const config = {
    size: start.map((v, i) => Math.abs(end[i] - v)),
    height: Number(arg(material, 'thickness')),
    er: Number(arg(material, 'epsilon_r')),
    tangent: Number(arg(material, 'loss_tangent') ?? 0),
    tracks,
    vias,
  };
  coupon(config);
  return config;
}
