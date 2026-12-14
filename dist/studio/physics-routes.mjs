import { check } from './physics-rf.mjs';
import { microstrip } from './physics-board.mjs';
import { cascade } from './network-core.mjs';

// Keep only the route records. Copper artwork, labels and embedded assets
// are untrusted metadata and never forwarded to the solver.
export function boardRecords(text, keep) {
  if (typeof text !== 'string' || text.length > 2e6) throw Error('Choose a KiCad PCB file up to 2 MB.');
  const invalid = () => {
    throw Error('Expected KiCad PCB S-expressions.');
  };
  const root = [],
    stack = [root];
  let count = 0;
  for (const match of text.matchAll(/\s+|;[^\n]*|"[^"\\]*(?:\\.[^"\\]*)*"|[()]|[^();"\s]+|"/gu)) {
    const token = match[0];
    if (token === '"') invalid();
    if (token.startsWith(';') || /^\s/u.test(token)) continue;
    if (++count > 350000 || stack.length > 80)
      throw Error('This board is too complex for the trace importer.');
    const parent = stack.at(-1);
    if (token === '(') {
      const node = [];
      parent.push(node);
      stack.push(node);
    } else if (token === ')') {
      if (stack.length < 2) invalid();
      stack.pop();
      if (stack.length === 2 && !keep.includes(parent[0])) stack[1].pop();
    } else parent.push(token[0] === '"' ? token.slice(1, -1) : token);
  }
  if (stack.length !== 1 || root.length !== 1 || root[0][0] !== 'kicad_pcb') invalid();
  return root[0].filter(Array.isArray);
}

export function parseRoutes(text) {
  const nets = new Map(),
    skip = new Set(),
    names = new Map();
  for (const node of boardRecords(text, ['segment', 'net', 'via', 'arc'])) {
    if (node[0] === 'net') {
      names.set(node[1], node[2]);
      continue;
    }
    const attr = (name) => node.find((v) => Array.isArray(v) && v[0] === name);
    const net = attr('net')?.[1],
      layer = attr('layer')?.[1];
    if (!net || net === '0') continue;
    if (node[0] !== 'segment' || !['F.Cu', 'B.Cu'].includes(layer)) {
      skip.add(net);
      continue;
    }
    if (!nets.has(net)) nets.set(net, []);
    const a = attr('start')?.slice(1).map(Number),
      b = attr('end')?.slice(1).map(Number),
      width = Number(attr('width')?.[1]);
    if (a?.length !== 2 || b?.length !== 2 || ![...a, ...b, width].every(Number.isFinite) || width <= 0)
      invalid();
    const length = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (!(length > 0)) invalid();
    nets.get(net).push({ a: a.join(','), b: b.join(','), width, length, layer });
  }
  const routes = [];
  for (const [id, lines] of nets) {
    const layer = lines[0].layer;
    if (skip.has(id) || lines.some((s) => s.layer !== layer)) continue;
    const graph = new Map();
    for (const s of lines)
      for (const k of [s.a, s.b]) {
        if (!graph.has(k)) graph.set(k, []);
        graph.get(k).push(s);
      }
    const ends = Array.from(graph.keys())
      .filter((k) => graph.get(k).length === 1)
      .sort();
    if (ends.length !== 2 || [...graph.values()].some((list) => list.length > 2)) continue;
    const sections = [];
    let k = ends[0],
      last,
      n = 0;
    while (n < lines.length) {
      const s = graph.get(k).find((s) => s !== last);
      if (!s) break;
      if (sections.at(-1)?.width === s.width) sections.at(-1).length += s.length;
      else sections.push({ length: s.length, width: s.width });
      last = s;
      k = s.a === k ? s.b : s.a;
      n++;
    }
    if (n !== lines.length || sections.length > 16) continue;
    const label = String(names.get(id) || id).slice(0, 100) + ' · ' + layer;
    routes.push({ label, sections });
  }
  if (!routes.length)
    throw Error(
      'No single-path outer-layer nets found. Use straight segments without arcs, branches or vias.',
    );
  return routes;
}
export function line(c) {
  if (!c.route) return microstrip(c);
  const { sections, label } = c.route;
  if (
    typeof label !== 'string' ||
    label.length > 128 ||
    !Array.isArray(sections) ||
    !sections.length ||
    sections.length > 16
  )
    throw Error('Invalid imported route.');
  const length = sections.reduce((s, v) => s + check(v.length, 0.001, 10000, 'Length (mm)'), 0);
  check(length, 0.001, 10000, 'Overall length (mm)');
  const lines = sections.map(({ width, length }) => microstrip({ ...c, width, length }));
  const result = { ...lines[0], length, sections: sections.length };
  for (const key of ['delay', 'degrees', 'ind', 'cap', 'dc', 'rac', 'loss'])
    result[key] = lines.reduce((s, l) => s + l[key], 0);
  result.sweep = lines[0].sweep.map(([f], i) => {
    const s = lines
      .map((l) => {
        const row = l.sweep[i];
        return [1, 3, 5, 7].map((j) => row.slice(j, j + 2));
      })
      .reduce(cascade);
    return [f, ...s.flat()];
  });
  return result;
}
