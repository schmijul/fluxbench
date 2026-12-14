import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { coupon } from '../dist/studio/physics-coupon.mjs';
import { check } from '../dist/studio/physics-rf.mjs';

const box = (start, end, p = 5) => {
  const point = (tag, [x, y, z]) => `<${tag} X="${x}" Y="${y}" Z="${z}"/>`;
  return `<Box Priority="${p}">${point('P1', start)}${point('P2', end)}</Box>`;
};
const prop = (type, name, attr, items) =>
  `<${type} Name="${name}" ${attr}><Primitives>${items}</Primitives></${type}>`;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
function grid(anchors, pitch) {
  const a = [...new Set(anchors.map((v) => +v.toFixed(7)))].sort((a, b) => a - b);
  const lines = [a[0]];
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1],
      n = Math.ceil(d / pitch - 1e-8);
    if (d < 0.05 || n > 400) throw Error('Use grid anchors at least 0.05 mm apart on a smaller coupon.');
    for (let j = 1; j <= n; j++) lines.push(+(a[i - 1] + (j * d) / n).toFixed(7));
  }
  return lines;
}
export function geometry({ board, frequencyMHz }, refinement, active) {
  const model = coupon(board);
  const {
    size: [w, h],
    height: z,
    ports,
    tracks,
    vias,
    er,
    tangent,
  } = model;
  const f = check(frequencyMHz, 800, 6000, 'Centre frequency (MHz)') * 1e6;
  const xy = [
    [0, w],
    [0, h],
  ];
  const metal = [];
  const conductor = (x, y, u, v, base = z) => {
    xy[0].push(x, u);
    xy[1].push(y, v);
    metal.push(box([x, y, base], [u, v, z]));
  };
  for (const { rect } of tracks) conductor(...rect);
  for (const {
    at: [x, y],
    size,
  } of vias)
    conductor(x - size / 2, y - size / 2, x + size / 2, y + size / 2, 0);
  // Distributed 50-ohm vertical lumped ports. Probes match openEMS voltage
  // and current sign conventions for positive z, including half-step timing.
  const feed = ports
    .map(({ x, y, dx, dy }, i) => {
      xy[0].push(x);
      xy[1].push(y);
      const b = box([x - dx, y - dy, 0], [x + dx, y + dy, z]);
      return (
        prop('LumpedElement', 'res' + i, 'Direction="2" R="50" Caps="1"', b) +
        (active === i ? prop('Excitation', 'src', 'Type="0" Excite="0,0,-1"', b) : '') +
        prop('ProbeBox', 'u' + i, 'Type="0" Weight="-1"', box([x, y, 0], [x, y, z])) +
        prop(
          'ProbeBox',
          'i' + i,
          'Type="1" Weight="1" NormDir="2"',
          box([x - dx, y - dy, z / 2], [x + dx, y + dy, z / 2]),
        )
      );
    })
    .join('');
  const pitch =
    Math.min(z, ...tracks.map((t) => t.width / 2), (299792458e3 / (16 * 1.7 * f * Math.sqrt(er))) * 2) /
    refinement;
  const meshes = [grid(xy[0], pitch), grid(xy[1], pitch), grid([0, z, 7 * z], pitch)];
  const cells = meshes.reduce((n, a) => n * a.length, 1);
  if (cells > 350000) throw Error('Mesh exceeds 350,000 cells. Use a smaller coupon.');
  const lines = meshes
    .map((a, i) => '<' + 'XYZ'[i] + 'Lines>' + a.join(',') + '</' + 'XYZ'[i] + 'Lines>')
    .join('');
  const conductivity = 2 * Math.PI * f * 8.8541878128e-12 * er * tangent;
  const xml = `<openEMS><FDTD NumberOfTimesteps="70000" endCriteria="1e-4" f_max="${f * 1.7}"><Excitation Type="0" f0="${f}" fc="${0.7 * f}"/>
<BoundaryCond xmin="MUR" xmax="MUR" ymin="MUR" ymax="MUR" zmin="PEC" zmax="MUR"/></FDTD>
<ContinuousStructure CoordSystem="0"><RectilinearGrid DeltaUnit="0.001" CoordSystem="0">${lines}</RectilinearGrid>
<Properties><Material Name="pcb"><Property Epsilon="${er}" Kappa="${conductivity}"/><Primitives>${box([0, 0, 0], [w, h, z], 1)}</Primitives></Material>
${prop('Metal', 'strip', '', metal.join(''))}${feed}</Properties></ContinuousStructure></openEMS>`;
  return { xml, cells, mesh: meshes.map((v) => v.length), f, model };
}
const abs = (z) => Math.hypot(...z);
const mul = ([a, b], [x, y]) => [a * x - b * y, a * y + b * x];
const sum = ([a, b], [x, y], k = 1) => [a + k * x, b + k * y];
const det = (a, b, c, d) => sum(mul(a, d), mul(b, c), -1);
function dft(points, f) {
  let r = 0,
    i = 0;
  for (const [t, v] of points) {
    const angle = 2 * Math.PI * t * f;
    r += Math.cos(angle) * v;
    i -= Math.sin(angle) * v;
  }
  const dt = points[1][0] - points[0][0];
  return [r * dt, i * dt];
}
function trace(text) {
  const data = text
    .trim()
    .split(/\r?\n/)
    .filter((l) => !l.startsWith('%'))
    .map((l) => l.trim().split(/\s+/).map(Number));
  if (
    data.length < 16 ||
    !data.every(([t, y], i) => Number.isFinite(t) && Number.isFinite(y) && (!i || t > data[i - 1][0]))
  )
    throw Error('Invalid openEMS probe data.');
  return data;
}
// Solve B = S A using both excitations rather than assuming an ideal
// termination on the quiet port. Touchstone column order is 11,21,12,22.
function extract(columns, f) {
  const a = [],
    b = [];
  for (const col of columns) {
    for (let k = 0; k < 4; k += 2) {
      const u = dft(col[k], f),
        i = dft(col[k + 1], f);
      a.push(sum(u, i, 50));
      b.push(sum(u, i, -50));
    }
  }
  const d = det(...a),
    size = abs(d);
  if (!(size > 1e-6 * Math.max(...a.map(abs)) ** 2)) throw Error('Port excitation is singular.');
  const inv = [d[0] / size ** 2, -d[1] / size ** 2];
  const s = [
    det(b[0], a[1], b[2], a[3]),
    det(b[1], a[1], b[3], a[3]),
    det(a[0], b[0], a[2], b[2]),
    det(a[0], b[1], a[2], b[3]),
  ].map((z) => mul(z, inv));
  return [f, ...s.flat()];
}
export function quality(coarse, fine) {
  let peakPower = 0,
    reciprocity = 0,
    delta = 0;
  fine.forEach((row, i) => {
    if (row.length !== 9 || !row.every(Number.isFinite) || coarse[i]?.[0] !== row[0])
      throw Error('Invalid openEMS sweep.');
    const s = [1, 3, 5, 7].map((k) => row.slice(k, k + 2));
    for (let k = 1; k < 9; k += 2)
      delta = Math.max(delta, Math.hypot(row[k] - coarse[i][k], row[k + 1] - coarse[i][k + 1]));
    reciprocity = Math.max(reciprocity, abs(sum(s[1], s[2], -1)));
    // Largest eigenvalue of S* S bounds outgoing power for any incident pair.
    const norm = s.reduce((total, x) => total + abs(x) ** 2, 0);
    peakPower = Math.max(
      peakPower,
      (norm + Math.sqrt(Math.max(0, norm * norm - 4 * abs(det(...s)) ** 2))) / 2,
    );
  });
  if (
    !fine.length ||
    ![delta, reciprocity, peakPower].every(Number.isFinite) ||
    delta > 0.08 ||
    peakPower > 1.05 ||
    reciprocity > 0.03
  )
    throw Error(
      '3D checks failed. Mesh Δ ' +
        delta.toPrecision(3) +
        ', peak power ratio ' +
        peakPower.toPrecision(3) +
        ', reciprocity Δ ' +
        reciprocity.toPrecision(3) +
        '. Check the layout and ports.',
    );
  return { delta, reciprocity, peakPower };
}
export async function openems(input) {
  const runs = [];
  const levels = [2, 3].map((n) => [geometry(input, n, 0), geometry(input, n, 1)]);
  const { f, model } = levels[0][0];
  const sweeps = [];
  let version;
  for (const level of levels) {
    const columns = [];
    for (const { xml, mesh, cells } of level) {
      const cwd = await mkdtemp(join(tmpdir(), 'fluxbench-fdtd-'));
      try {
        await writeFile(join(cwd, 'model.xml'), xml);
        const { stdout, stderr } = await promisify(execFile)(
          process.env.FLUXBENCH_OPENEMS || 'openEMS',
          ['model.xml', '--engine=sse'],
          {
            cwd,
            timeout: 240000,
            maxBuffer: 500000,
            env: {
              PATH: process.env.PATH,
              HOME: cwd,
              LC_ALL: 'C',
              LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH || '',
            },
          },
        );
        const log = stdout + '\n' + stderr;
        version = log.match(/openEMS.*version (\S+)/)?.[1];
        if (!version || /before the end-criteria|not converge|unused primitive|\berror\b/i.test(log))
          throw Error(
            'openEMS did not converge or could not resolve the board. Check port spacing and dimensions.',
          );
        const files = await Promise.all(['u0', 'i0', 'u1', 'i1'].map((n) => readFile(join(cwd, n), 'utf8')));
        columns.push(files.map(trace));
        runs.push({ mesh, cells, modelSha256: sha256(xml), activePort: columns.length });
        process.send?.({ progress: runs.length / 4 });
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    }
    sweeps.push(Array.from({ length: 101 }, (_, i) => extract(columns, f * (0.8 + i * 0.004))));
  }
  const [coarse, sweep] = sweeps;
  const checks = quality(coarse, sweep);
  const assumptions = {
    solver: 'openEMS 3D FDTD, SSE',
    calibration: 'Simulated, no calibration or de-embedding',
    portReference: 'Vertical 50 ohm lumped ports at the two track endpoints',
    lengthUnit: 'mm',
    metal: 'Zero-thickness PEC strip and ground plane with square PEC ground posts',
    dielectric: 'Constant conductivity derived from centre-frequency loss tangent',
    walls: 'Mur sides and top, PEC bottom',
    maxSteps: 70000,
    energyCriterion: 1e-4,
  };
  return { sweep, checks, runs, model, assumptions, version, z0: 50, frequencyMHz: input.frequencyMHz };
}
