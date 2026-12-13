const SVG_NS = 'http://www.w3.org/2000/svg';
const PLOT_POINTS = 256;

/** Capture belongs to these actual objects in the circuit when Run HDL started. */
export function captureFpgaWires(state, boardId, wiring, result) {
  const traces = new Map();
  if (result?.status !== 'ok' || !Array.isArray(result.cycles) || !result.cycles.length
      || !Number.isFinite(result.clockHz) || result.clockHz <= 0) return null;
  let outputWire = null;
  for (const wire of state.wires) {
    if (!Array.isArray(wire?.from) || !Array.isArray(wire?.to)) continue;
    const [from, fromPin] = wire.from;
    const [to, toPin] = wire.to;
    if (fromPin !== 'IQ_OUT' || toPin !== 'IQ_IN') continue;
    if (to === boardId && from === wiring.sourceId) traces.set(wire, 'input');
    if (from === boardId && wiring.monitorIds.includes(to)) {
      traces.set(wire, 'output');
      outputWire ??= wire;
    }
  }
  if (!traces.size) return null;

  // Copy only the needed lanes; output-valid gaps are not interpolated.
  const buildTrace = lane => {
    const validPair = pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite);
    let first = null;
    let firstIndex = -1;
    let validCount = 0;
    for (const [index,row] of result.cycles.entries()) {
      if (!validPair(row[lane])) continue;
      validCount++;
      if (firstIndex < 0) {
        firstIndex = index;
        first = { cycle: row.cycle, i: row[lane][0], q: row[lane][1] };
      }
    }
    const start = Math.max(0, firstIndex - 16);
    const points = result.cycles.slice(start, start + PLOT_POINTS).map(row => {
      const pair = row[lane];
      const valid = validPair(pair);
      return { cycle: row.cycle, i: valid ? pair[0] : null, q: valid ? pair[1] : null };
    });
    return { points, first, validCount, totalCycles: result.cycles.length, clockHz: result.clockHz, lane };
  };
  const views = { input: buildTrace('input'), output: buildTrace('output') };
  return {
    outputWire,
    measure(point) {
      const lane = point?.kind === 'wire' && traces.get(point.wire);
      return lane ? views[lane] : null;
    },
  };
}

function newSvg(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [k,v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function tracePath(points, lane) {
  const first = points[0].cycle;
  const span = Math.max(1, points.at(-1).cycle - first);
  let move = true;
  let path = '';
  for (const row of points) {
    if (row[lane] === null) { move = true; continue; }
    const x = 4 + 264 * (row.cycle - first) / span;
    const y = 33 - 28 * row[lane] / 32768;
    path += move
      ? `M${x.toFixed(2)},${y.toFixed(2)}h0.01`
      : `L${x.toFixed(2)},${y.toFixed(2)}`;
    move = false;
  }
  return path;
}

export function mountFpgaWireProbe(panel) {
  if (!(panel instanceof Element)) throw new TypeError('FPGA probe requires a measurement host.');
  const scope = document.createElement('section');
  scope.className = 'fpga-wire-probe';
  scope.hidden = true;
  scope.setAttribute('aria-label', 'Captured FPGA I/Q');
  const summary = document.createElement('strong');
  const values = document.createElement('p');
  const range = document.createElement('p');
  const plot = newSvg('svg', { viewBox: '0 0 272 66', role: 'img', 'aria-label': 'I and Q by simulation cycle' });
  const center = newSvg('path', { d: 'M4,33H268', class: 'fpga-wire-axis' });
  const iPath = newSvg('path', { class: 'fpga-wire-i' });
  const qPath = newSvg('path', { class: 'fpga-wire-q' });
  plot.append(center,iPath,qPath);
  scope.append(summary,values,plot,range);
  panel.append(scope);
  let displayed = null;
  return {
    render(capture, point) {
      const view = capture?.measure(point) || null;
      if (view === displayed) return;
      displayed = view;
      scope.hidden = !view;
      if (!view) return;
      summary.textContent = view.lane === 'input' ? 'Captured HDL input' : 'Captured HDL output';
      values.textContent = view.first
        ? `First valid pair, cycle ${view.first.cycle}: I ${view.first.i} · Q ${view.first.q}`
        : 'No valid I/Q pairs at this point.';
      plot.hidden = !view.first;
      iPath.setAttribute('d',tracePath(view.points,'i'));
      qPath.setAttribute('d',tracePath(view.points,'q'));
      range.textContent = `${view.validCount.toLocaleString('en-US')} valid pairs · ${view.clockHz.toLocaleString('en-US')} Hz modeled clock · cycles ${view.points[0].cycle}–${view.points.at(-1).cycle} of ${view.totalCycles} · I purple, Q teal`;
    },
  };
}
