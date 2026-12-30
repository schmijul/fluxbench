import { componentLabel, customComponentName } from '../component-names.js';
import { fpgaWiring } from './wiring.js';
import { compareFir, parseIqCsv, parseIqSc16, spectrum } from './iq.js';
import { DEFAULT_HDL } from './example.js';
import { captureFpgaWires } from './wire-capture.js';

const STATUS_URL = '/api/fpga/status';
const SIMULATE_URL = '/api/fpga/simulate';
const DEFAULTS = Object.freeze({
  top: 'fluxbench_top',
  clockHz: 1_000_000,
  resetCycles: 2,
  tailCycles: 4,
  gpioMask: 0,
});

const SVG_NS = 'http://www.w3.org/2000/svg';
const HDL_BYTES = 256 * 1024;

function continuousSamples(cycles, key) {
  let longest = [];
  let current = [];
  for (const row of cycles) {
    if (Array.isArray(row[key])) current.push(row[key]);
    else {
      if (current.length > longest.length) longest = current;
      current = [];
    }
  }
  return current.length > longest.length ? current : longest;
}

function finiteInteger(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) ? number : fallback;
}

function partValue(part, key, fallback) {
  if (key === 'top') return part?.top ?? part?.props?.top ?? fallback;
  if (key === 'source') return part?.source ?? part?.props?.source ?? fallback;
  return part?.props?.[key] ?? part?.[key] ?? fallback;
}

function setPartValue(part, key, value) {
  if (key === 'top' || key === 'source') {
    part[key] = value;
    return;
  }
  (part.props ??= {})[key] = value;
}

function samplesFor(part) {
  const samples = part?.samples ?? part?.props?.samples;
  return Array.isArray(samples) ? samples : [];
}

function normalizeDiagnostics(value, fallback = '') {
  const items = Array.isArray(value) ? value : [];
  const messages = items.map(item => String(item).trim()).filter(Boolean);
  if (!messages.length && fallback) messages.push(fallback);
  return messages;
}

function hexByte(value) {
  return `0x${finiteInteger(value, 0).toString(16).padStart(2, '0').toUpperCase()}`;
}

function readableId(part, parts, index = 0) {
  const label = customComponentName(part) ? componentLabel(part, parts, undefined, false) : part?.label || part?.id || `FPGA ${index + 1}`;
  return String(label);
}

function svgElement(name, attrs = {}, text = '') {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value));
  if (text !== '') element.textContent = text;
  return element;
}

function linePlot({ title, xLabel, yLabel, series, xDomain, yDomain, xTicks = 4, yTicks = 4 }) {
  const width = 620;
  const height = 220;
  const margin = { top: 28, right: 18, bottom: 42, left: 62 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const [x0, rawX1] = xDomain;
  const [y0, rawY1] = yDomain;
  const x1 = rawX1 === x0 ? x0 + 1 : rawX1;
  const y1 = rawY1 === y0 ? y0 + 1 : rawY1;
  const sx = value => margin.left + ((value - x0) / (x1 - x0)) * plotWidth;
  const sy = value => margin.top + (1 - (value - y0) / (y1 - y0)) * plotHeight;
  const svg = svgElement('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': title,
    class: 'fpga-plot',
    preserveAspectRatio: 'xMidYMid meet',
  });
  svg.append(svgElement('title', {}, title));

  for (let tick = 0; tick <= yTicks; tick += 1) {
    const value = y0 + ((y1 - y0) * tick) / yTicks;
    const y = sy(value);
    svg.append(svgElement('line', { x1: margin.left, y1: y, x2: width - margin.right, y2: y, class: 'fpga-grid' }));
    svg.append(svgElement('text', { x: margin.left - 8, y: y + 4, 'text-anchor': 'end', class: 'fpga-axis-label' }, Math.round(value).toString()));
  }
  for (let tick = 0; tick <= xTicks; tick += 1) {
    const value = x0 + ((x1 - x0) * tick) / xTicks;
    const x = sx(value);
    svg.append(svgElement('line', { x1: x, y1: margin.top, x2: x, y2: height - margin.bottom, class: 'fpga-grid' }));
    const label = Math.abs(value) >= 1_000_000
      ? `${(value / 1_000_000).toFixed(1)}M`
      : Math.abs(value) >= 1_000
        ? `${(value / 1_000).toFixed(1)}k`
        : Number.isInteger(value) ? String(value) : value.toFixed(1);
    svg.append(svgElement('text', { x, y: height - margin.bottom + 18, 'text-anchor': 'middle', class: 'fpga-axis-label' }, label));
  }

  svg.append(svgElement('line', { x1: margin.left, y1: height - margin.bottom, x2: width - margin.right, y2: height - margin.bottom, class: 'fpga-axis' }));
  svg.append(svgElement('line', { x1: margin.left, y1: margin.top, x2: margin.left, y2: height - margin.bottom, class: 'fpga-axis' }));
  svg.append(svgElement('text', { x: width / 2, y: height - 7, 'text-anchor': 'middle', class: 'fpga-axis-title' }, xLabel));
  svg.append(svgElement('text', { x: 15, y: height / 2, transform: `rotate(-90 15 ${height / 2})`, 'text-anchor': 'middle', class: 'fpga-axis-title' }, yLabel));

  let legendX = margin.left;
  for (const item of series) {
    let path = '';
    let penDown = false;
    for (const point of item.points) {
      if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
        penDown = false;
        continue;
      }
      path += `${penDown ? 'L' : 'M'}${sx(point[0]).toFixed(2)} ${sy(point[1]).toFixed(2)} `;
      penDown = true;
    }
    if (path) svg.append(svgElement('path', { d: path, class: 'fpga-series', stroke: item.color }));
    svg.append(svgElement('line', { x1: legendX, y1: 15, x2: legendX + 16, y2: 15, stroke: item.color, class: 'fpga-legend-line' }));
    svg.append(svgElement('text', { x: legendX + 21, y: 19, class: 'fpga-legend' }, item.label));
    legendX += 64;
  }
  return svg;
}

function makeTimePlot(cycles, streamKey, title) {
  const lastCycle = Math.max(1, ...cycles.map(row => finiteInteger(row?.cycle, 0)));
  const points = channel => cycles.map(row => {
    const sample = row?.[streamKey];
    return Array.isArray(sample) && Number.isFinite(Number(sample[channel]))
      ? [finiteInteger(row.cycle, 0), Number(sample[channel])]
      : null;
  });
  return linePlot({
    title,
    xLabel: 'Simulation cycle',
    yLabel: 'Amplitude (signed 16-bit)',
    xDomain: [0, lastCycle],
    yDomain: [-32768, 32767],
    series: [
      { label: 'I', color: '#6746cf', points: points(0) },
      { label: 'Q', color: '#d46b45', points: points(1) },
    ],
  });
}

function makeSpectrumPlot(samples, clockHz, title) {
  const bins = samples.length ? spectrum(samples, clockHz) : [];
  const points = bins
    .filter(bin => Number.isFinite(Number(bin?.frequencyHz)) && Number.isFinite(Number(bin?.dbfs)))
    .map(bin => [Number(bin.frequencyHz), Math.max(-120, Number(bin.dbfs))]);
  const nyquistHz = Math.max(1, clockHz / 2);
  return linePlot({
    title,
    xLabel: 'Frequency (Hz)',
    yLabel: 'Level (dBFS)',
    xDomain: [-nyquistHz, nyquistHz],
    yDomain: [-120, Math.max(0, Math.ceil(Math.max(...points.map(point => point[1]))))],
    series: [{ label: 'IQ', color: '#317d9d', points }],
  });
}

function validResultCycles(result) {
  return Array.isArray(result?.cycles) ? result.cycles : [];
}

export function mountFpgaPanel(host, hooks = {}) {
  if (!(host instanceof Element)) throw new TypeError('mountFpgaPanel requires a host element.');
  const getState = typeof hooks.getState === 'function' ? hooks.getState : () => ({ parts: [], wires: [] });
  const updateApp = typeof hooks.update === 'function' ? hooks.update : () => {};
  const onOutputs = typeof hooks.onOutputs === 'function' ? hooks.onOutputs : () => {};
  const loadExample = typeof hooks.loadExample === 'function' ? hooks.loadExample : async () => {};
  const openWorkbenchProbe = typeof hooks.openWorkbenchProbe === 'function' ? hooks.openWorkbenchProbe : null;

  let activeId = null;
  let loadedPart = null;
  let result = null;
  let wireCapture = null;
  let statusInfo = null;
  let diagnostics = [];
  let controller = null;
  let generation = 0;
  let running = false;
  let inspectedCycle = 0;
  const trustedSources = new Set();

  host.classList.add('fpga-panel');
  host.innerHTML = `
    <header class="fpga-panel-head">
      <div>
        <p class="fpga-eyebrow">Local functional simulation</p>
        <h2>FPGA Lab</h2>
        <p>Compile HDL against the fixed Fluxbench IQ and GPIO testbench.</p>
      </div>
      <button type="button" class="primary fpga-demo">Load FIR demo</button>
    </header>
    <div class="fpga-empty" hidden>
      <h3>No FPGA in this workbench</h3>
      <p>Add an FPGA component or load the complete FIR example.</p>
    </div>
    <div class="fpga-content" hidden>
      <section class="fpga-devicebar" aria-label="Simulation target">
        <label>Target FPGA<select class="fpga-target"></select></label>
        <div class="fpga-device-summary"></div>
        <span class="fpga-backend fpga-chip">Backend not checked</span>
      </section>
      <div class="fpga-workgrid">
        <section class="fpga-card fpga-editor-card">
          <div class="fpga-card-head">
            <div><p class="fpga-eyebrow">Design source</p><h3>Verilog / SystemVerilog</h3></div>
            <label class="secondary fpga-file-label">Import .v / .sv<input class="fpga-hdl-file" type="file" accept=".v,.sv,text/plain"></label>
          </div>
          <textarea class="fpga-source" spellcheck="false" aria-label="FPGA HDL source" autocapitalize="off"></textarea>
          <p class="fpga-source-note">One source buffer; multiple modules are allowed. Edits are kept with this FPGA.</p>
        </section>
        <aside class="fpga-settings">
          <section class="fpga-card">
            <div class="fpga-card-head"><div><p class="fpga-eyebrow">Testbench</p><h3>Run settings</h3></div></div>
            <div class="fpga-fields">
              <label>Top module<input class="fpga-top" type="text" autocomplete="off" required maxlength="256" pattern="[A-Za-z_][A-Za-z0-9_$]*"></label>
              <label>Clock (Hz)<input class="fpga-clock" type="number" min="1000" max="200000000" step="1" required></label>
              <label>Reset cycles<input class="fpga-reset" type="number" min="1" max="64" step="1" required></label>
              <label>Tail cycles<input class="fpga-tail" type="number" min="0" max="256" step="1" required></label>
              <label>Board GPIO mask<input class="fpga-gpio" type="number" min="0" max="255" step="1" required></label>
            </div>
          </section>
          <section class="fpga-card">
            <div class="fpga-card-head">
              <div><p class="fpga-eyebrow">Stimulus</p><h3>Wired IQ source</h3></div>
              <label class="secondary fpga-file-label">Import CSV / SC16<input class="fpga-iq-file" type="file" accept=".csv,.sc16,text/csv,application/octet-stream"></label>
            </div>
            <div class="fpga-wiring"></div>
          </section>
        </aside>
      </div>
      <section class="fpga-runbar">
        <div><strong class="fpga-run-state">Ready to check backend</strong><span class="fpga-run-detail">Runs use the simulator on this computer.</span></div>
        <button type="button" class="secondary fpga-abort" disabled>Abort</button>
        <button type="button" class="primary fpga-run">Run HDL</button>
      </section>
      <section class="fpga-diagnostics" aria-live="polite" hidden></section>
      <section class="fpga-results" hidden></section>
    </div>`;

  const find = selector => host.querySelector(selector);
  const content = find('.fpga-content');
  const empty = find('.fpga-empty');
  const target = find('.fpga-target');
  const sourceEditor = find('.fpga-source');
  const topInput = find('.fpga-top');
  const clockInput = find('.fpga-clock');
  const resetInput = find('.fpga-reset');
  const tailInput = find('.fpga-tail');
  const gpioInput = find('.fpga-gpio');
  const runButton = find('.fpga-run');
  const abortButton = find('.fpga-abort');
  const resultsBox = find('.fpga-results');
  const diagnosticBox = find('.fpga-diagnostics');

  function currentState() {
    const state = getState() || {};
    if (!Array.isArray(state.parts)) state.parts = [];
    if (!Array.isArray(state.wires)) state.wires = [];
    return state;
  }

  function fpgaParts(state = currentState()) {
    return state.parts.filter(part => part?.type === 'fpga');
  }

  function currentPart(state = currentState()) {
    return state.parts.find(part => part?.id === activeId && part?.type === 'fpga') || null;
  }

  function showDiagnostics(messages, kind = 'error') {
    diagnostics = normalizeDiagnostics(messages);
    diagnosticBox.replaceChildren();
    diagnosticBox.hidden = !diagnostics.length;
    diagnosticBox.dataset.kind = kind;
    if (!diagnostics.length) return;
    const heading = document.createElement('strong');
    heading.textContent = kind === 'error' ? 'Simulation needs attention' : 'Simulator messages';
    const list = document.createElement('ul');
    for (const message of diagnostics) {
      const item = document.createElement('li');
      item.textContent = message;
      list.append(item);
    }
    diagnosticBox.append(heading, list);
  }

  function setRunState(label, detail) {
    find('.fpga-run-state').textContent = label;
    find('.fpga-run-detail').textContent = detail;
  }

  function setRunning(value) {
    running = value;
    runButton.disabled = value;
    abortButton.disabled = !value;
    target.disabled = value;
    runButton.textContent = value ? 'Running…' : 'Run HDL';
  }

  function clearAppliedOutputs(id = activeId) {
    if (id) onOutputs(id, null);
  }

  function invalidate(message = '') {
    generation += 1;
    controller?.abort();
    controller = null;
    setRunning(false);
    result = wireCapture = null;
    resultsBox.hidden = true;
    resultsBox.replaceChildren();
    clearAppliedOutputs();
    if (message) {
      showDiagnostics([message], 'info');
      setRunState('Inputs changed', 'Run again to produce results for the current design.');
    }
  }

  function wiringInfo(state, part) {
    try {
      const wiring = fpgaWiring(state, part.id);
      const iqSource = wiring.sourceId == null ? null : state.parts.find(item => item.id === wiring.sourceId);
      return { wiring, iqSource, error: null };
    } catch (error) {
      return { wiring: null, iqSource: null, error: error instanceof Error ? error.message : String(error) };
    }
  }

  function updateSummary() {
    const state = currentState();
    const part = currentPart(state);
    if (!part) return;
    const { wiring, iqSource, error } = wiringInfo(state, part);
    const sampleCount = samplesFor(iqSource).length;
    const top = partValue(part, 'top', DEFAULTS.top);
    find('.fpga-device-summary').textContent = `${part.id} · top ${top}`;
    const wiringBox = find('.fpga-wiring');
    wiringBox.replaceChildren();
    if (error) {
      const warning = document.createElement('p');
      warning.className = 'fpga-inline-error';
      warning.textContent = error;
      wiringBox.append(warning);
      return;
    }
    const rows = [
      ['IQ input', iqSource ? `${iqSource.id} · ${sampleCount.toLocaleString('en-US')} samples` : 'Not connected · GPIO-only run'],
      ['IQ monitors', wiring.monitorIds.length ? wiring.monitorIds.join(', ') : 'None connected'],
      ['Effective GPIO', hexByte(wiring.gpioMask)],
    ];
    const description = document.createElement('dl');
    for (const [term, value] of rows) {
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = term;
      dd.textContent = value;
      description.append(dt, dd);
    }
    wiringBox.append(description);
  }

  function loadFields(part) {
    sourceEditor.value = String(partValue(part, 'source', DEFAULT_HDL));
    topInput.value = String(partValue(part, 'top', DEFAULTS.top));
    clockInput.value = String(partValue(part, 'clockHz', DEFAULTS.clockHz));
    resetInput.value = String(partValue(part, 'resetCycles', DEFAULTS.resetCycles));
    tailInput.value = String(partValue(part, 'tailCycles', DEFAULTS.tailCycles));
    gpioInput.value = String(partValue(part, 'gpioMask', DEFAULTS.gpioMask));
    loadedPart = part;
  }

  function persistFields({ notify = false } = {}) {
    const part = currentPart();
    if (!part) return null;
    if (partValue(part, 'source', DEFAULT_HDL) !== sourceEditor.value) {
      delete part.reference;
      if (part.props) delete part.props.reference;
    }
    setPartValue(part, 'source', sourceEditor.value);
    for (const [input, key] of [[topInput, 'top'], [clockInput, 'clockHz'], [resetInput, 'resetCycles'], [tailInput, 'tailCycles'], [gpioInput, 'gpioMask']]) {
      if (!input.validity.valid) continue;
      setPartValue(part, key, key === 'top' ? input.value.trim() : input.valueAsNumber);
    }
    if (notify) updateApp();
    updateSummary();
    return part;
  }

  function validateFields() {
    const inputs = [topInput, clockInput, resetInput, tailInput, gpioInput];
    const invalid = inputs.find(input => !input.checkValidity());
    if (invalid) {
      invalid.reportValidity();
      throw new Error(`Check the ${invalid.closest('label')?.firstChild?.textContent?.trim().toLowerCase() || 'run'} setting.`);
    }
    if (!sourceEditor.value.trim()) throw new Error('Add Verilog or SystemVerilog source before running.');
  }

  function applyInspectedCycle() {
    const cycles = validResultCycles(result);
    if (!cycles.length) return;
    const row = cycles[Math.max(0, Math.min(cycles.length - 1, inspectedCycle))];
    onOutputs(activeId, finiteInteger(row?.gpioOut, 0) & 0xff);
  }

  function renderResults(part, iqSamples, monitorCount) {
    const cycles = validResultCycles(result);
    resultsBox.replaceChildren();
    resultsBox.hidden = false;
    const heading = document.createElement('div');
    heading.className = 'fpga-results-head';
    const title = document.createElement('div');
    title.innerHTML = '<p class="fpga-eyebrow">Completed run</p><h3>Waveforms and spectra</h3>';
    const meta = document.createElement('p');
    meta.textContent = `${cycles.length.toLocaleString('en-US')} captured cycles · ${result.backend || 'simulator'}${result.toolVersion ? ` ${result.toolVersion}` : ''}`;
    heading.append(title, meta);
    if (wireCapture?.outputWire && openWorkbenchProbe) {
      const probe = document.createElement('button');
      probe.type = 'button';
      probe.className = 'secondary';
      probe.textContent = 'Probe output in Workbench';
      probe.addEventListener('click', () => {
        if (wireCapture?.outputWire) openWorkbenchProbe(wireCapture.outputWire);
      });
      heading.append(probe);
    }
    resultsBox.append(heading);

    if (part.reference === 'fir5' || part.props?.reference === 'fir5') {
      const comparison = document.createElement('div');
      comparison.className = `fpga-comparison ${'pending'}`;
      try {
        const checked = compareFir(iqSamples, cycles, finiteInteger(partValue(part, 'resetCycles', DEFAULTS.resetCycles), DEFAULTS.resetCycles));
        comparison.className = `fpga-comparison ${checked.passed ? 'passed' : checked.compared === 0 && !checked.firstMismatch ? 'pending' : 'failed'}`;
        comparison.innerHTML = `<strong></strong><span></span>`;
        comparison.querySelector('strong').textContent = checked.passed ? 'FIR reference passed' : checked.compared === 0 && !checked.firstMismatch ? 'FIR reference not checked' : 'FIR reference mismatch';
        const mismatch = checked.firstMismatch;
        comparison.querySelector('span').textContent = mismatch
          ? `${checked.message} Expected ${JSON.stringify(mismatch.expected)}, observed ${JSON.stringify(mismatch.actual)}.`
          : checked.message;
      } catch (error) {
        comparison.className = 'fpga-comparison failed';
        comparison.textContent = `Could not compare the FIR reference: ${error instanceof Error ? error.message : error}`;
      }
      resultsBox.append(comparison);
    } else {
      const comparison = document.createElement('div');
      comparison.className = 'fpga-comparison pending';
      comparison.textContent = 'Output not checked. Use the verification CLI with a numerical reference to check custom HDL.';
      resultsBox.append(comparison);
    }

    if (!cycles.length) {
      const noCycles = document.createElement('p');
      noCycles.className = 'fpga-inline-error';
      noCycles.textContent = 'The simulator returned no captured cycles.';
      resultsBox.append(noCycles);
      return;
    }

    const inspector = document.createElement('section');
    inspector.className = 'fpga-cycle-card';
    const last = cycles.length - 1;
    inspectedCycle = last;
    inspector.innerHTML = `
      <div><p class="fpga-eyebrow">GPIO trace</p><h4>Inspect captured cycle</h4></div>
      <label class="fpga-cycle-control"><span>Cycle <output></output></span><input type="range" min="0" max="${last}" value="${last}" step="1"></label>
      <div class="fpga-cycle-values"></div>
      <button type="button" class="secondary fpga-apply-cycle">Apply cycle to workbench</button>`;
    const slider = inspector.querySelector('input');
    const output = inspector.querySelector('output');
    const values = inspector.querySelector('.fpga-cycle-values');
    const paintCycle = () => {
      inspectedCycle = finiteInteger(slider.value, 0);
      const row = cycles[inspectedCycle] || {};
      output.value = String(row.cycle ?? inspectedCycle);
      values.textContent = `reset ${row.reset ? 'HIGH' : 'LOW'} · GPIO in ${hexByte(row.gpioIn)} · GPIO out ${hexByte(row.gpioOut)}`;
    };
    slider.addEventListener('input', paintCycle);
    inspector.querySelector('.fpga-apply-cycle').addEventListener('click', applyInspectedCycle);
    paintCycle();
    resultsBox.append(inspector);

    const plots = document.createElement('div');
    plots.className = 'fpga-plots';
    const inputSamples = continuousSamples(cycles, 'input');
    const outputSamples = continuousSamples(cycles, 'output');
    const sampleRate = result.clockHz;
    const plotDefinitions = [];
    if (inputSamples.length) {
      plotDefinitions.push(
        ['Input I/Q by cycle', makeTimePlot(cycles, 'input', 'Input I and Q by simulation cycle')],
        ['Input spectrum', makeSpectrumPlot(inputSamples, sampleRate, 'Input IQ spectrum in dBFS')],
      );
    }
    if (monitorCount && outputSamples.length) {
      plotDefinitions.push(
        ['Output I/Q by cycle', makeTimePlot(cycles, 'output', 'Output I and Q by simulation cycle')],
        ['Output spectrum', makeSpectrumPlot(outputSamples, sampleRate, 'Output IQ spectrum in dBFS')],
      );
    } else {
      const notice = document.createElement('p');
      notice.textContent = monitorCount
        ? 'The connected Signal Monitor received no valid output samples.'
        : 'Connect IQ_OUT to a Signal Monitor to view output samples.';
      resultsBox.append(notice);
    }
    for (const [label, plot] of plotDefinitions) {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      caption.textContent = label;
      figure.append(caption, plot);
      plots.append(figure);
    }
    resultsBox.append(plots);
  }

  function refresh() {
    const state = currentState();
    const parts = fpgaParts(state);
    empty.hidden = parts.length > 0;
    content.hidden = parts.length === 0;
    if (!parts.length) {
      if (activeId) clearAppliedOutputs(activeId);
      activeId = null;
      loadedPart = null;
      return;
    }
    const selected = state.parts.find(part => part.id === state.selected && part.type === 'fpga');
    if (!parts.some(part => part.id === activeId)) activeId = selected?.id || parts[0].id;
    target.replaceChildren(...parts.map((part, index) => new Option(readableId(part, parts, index), part.id)));
    target.value = activeId;
    const part = currentPart(state);
    if (part && loadedPart !== part) {
      loadFields(part);
      result = wireCapture = null;
      resultsBox.hidden = true;
      showDiagnostics([]);
      setRunState('Ready to check backend', 'Runs use the simulator on this computer.');
    }
    updateSummary();
    const backend = find('.fpga-backend');
    if (statusInfo?.available) {
      backend.textContent = `Verilator ${statusInfo.toolVersion || 'ready'}`;
      backend.dataset.state = 'ready';
    } else if (statusInfo) {
      backend.textContent = 'Simulator unavailable';
      backend.dataset.state = 'error';
    } else {
      backend.textContent = 'Backend not checked';
      delete backend.dataset.state;
    }
  }

  async function importHdl(file) {
    if (!file) return;
    if (!/\.(?:v|sv)$/i.test(file.name)) {
      showDiagnostics(['Choose a .v or .sv HDL source file.']);
      return;
    }
    try {
      if (file.size > HDL_BYTES) throw new Error('HDL sources are limited to 256 KiB.');
      const text = await file.text();
      if (!text.trim()) throw new Error('The selected HDL file is empty.');
      sourceEditor.value = text;
      persistFields({ notify: true });
      invalidate('HDL source imported. Run the simulation to compile it.');
    } catch (error) {
      showDiagnostics([`Could not import HDL: ${error instanceof Error ? error.message : error}`]);
    }
  }

  async function importIq(file) {
    if (!file) return;
    const state = currentState();
    const part = currentPart(state);
    if (!part) return;
    const info = wiringInfo(state, part);
    if (info.error) {
      showDiagnostics([info.error]);
      return;
    }
    if (!info.iqSource) {
      showDiagnostics(['Connect an IQ source to this FPGA before importing samples.']);
      return;
    }
    try {
      let parsed;
      if (/\.sc16$/i.test(file.name)) parsed = parseIqSc16(await file.arrayBuffer());
      else if (/\.csv$/i.test(file.name)) parsed = parseIqCsv(await file.text());
      else throw new Error('Choose a .csv or .sc16 IQ sample file.');
      if (!Array.isArray(parsed)) throw new Error('The parser did not return IQ sample pairs.');
      if (parsed.length > 8192) throw new Error('IQ files are limited to 8,192 samples.');
      // Commit only after the complete file has parsed, preserving the previous vector on failure.
      info.iqSource.samples = parsed;
      updateApp();
      invalidate(`Imported ${parsed.length.toLocaleString('en-US')} IQ samples into ${info.iqSource.id}.`);
      updateSummary();
    } catch (error) {
      showDiagnostics([`IQ samples were not changed: ${error instanceof Error ? error.message : error}`]);
    }
  }

  async function runSimulation() {
    if (running) return;
    const runGeneration = ++generation;
    result = wireCapture = null;
    resultsBox.hidden = true;
    clearAppliedOutputs();
    showDiagnostics([]);
    try {
      validateFields();
      if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname)) {
        throw new Error('Start the local runner with npm start, then open the printed loopback URL.');
      }
      if (new TextEncoder().encode(sourceEditor.value).length > HDL_BYTES) {
        throw new Error('HDL sources are limited to 256 KiB.');
      }
      const state = currentState();
      const part = persistFields({ notify: true });
      const { wiring, iqSource, error } = wiringInfo(state, part);
      if (error) throw new Error(error);
      const samples = samplesFor(iqSource);
      if (samples.length > 8192) throw new Error('The wired IQ source exceeds the 8,192-sample limit.');
      controller = new AbortController();
      setRunning(true);
      setRunState('Checking local simulator…', 'No HDL is sent until the backend reports ready.');

      let response;
      try {
        response = await fetch(STATUS_URL, { signal: controller.signal, redirect: 'error', headers: { Accept: 'application/json' } });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw new Error('The local FPGA service could not be reached. Start Fluxbench with “npm start”, then try again.');
      }
      let status;
      try {
        status = await response.json();
      } catch {
        throw new Error(`The local FPGA status endpoint returned an unreadable response (HTTP ${response.status}).`);
      }
      if (runGeneration !== generation) return;
      statusInfo = status;
      refresh();
      if (!response.ok || status?.available !== true) {
        const reasons = normalizeDiagnostics(status?.diagnostics, 'Verilator is not available. Install it and restart the local Fluxbench server.');
        const unavailable = new Error(reasons.join(' '));
        unavailable.details = reasons;
        throw unavailable;
      }

      setRunState('Compiling and simulating…', `${samples.length.toLocaleString('en-US')} input samples · effective GPIO ${hexByte(wiring.gpioMask)}`);
      const request = {
        source: partValue(part, 'source', ''),
        top: partValue(part, 'top', DEFAULTS.top),
        clockHz: finiteInteger(partValue(part, 'clockHz', DEFAULTS.clockHz), DEFAULTS.clockHz),
        resetCycles: finiteInteger(partValue(part, 'resetCycles', DEFAULTS.resetCycles), DEFAULTS.resetCycles),
        tailCycles: finiteInteger(partValue(part, 'tailCycles', DEFAULTS.tailCycles), DEFAULTS.tailCycles),
        gpioMask: finiteInteger(wiring.gpioMask, 0),
        samples,
      };
      if (request.source !== DEFAULT_HDL || request.top !== DEFAULTS.top) {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(request.source));
        const sha = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('');
        if (runGeneration !== generation) return;
        if (!trustedSources.has(sha)) {
          if (!window.confirm('Run this untrusted HDL source using the local sandbox? Source SHA-256: ' + sha)) {
            setRunState('Run cancelled', 'No custom HDL was sent to the simulator.');
            return;
          }
          trustedSources.add(sha);
        }
        request.trustedSourceSha256 = sha;
      }
      response = await fetch(SIMULATE_URL, {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(request),
      });
      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error(`The simulator returned an unreadable response (HTTP ${response.status}).`);
      }
      if (runGeneration !== generation) return;
      if (!response.ok || payload?.status !== 'ok') {
        const reasons = normalizeDiagnostics(payload?.diagnostics, `Simulation failed with HTTP ${response.status}.`);
        const failure = new Error(reasons.join(' '));
        failure.details = reasons;
        throw failure;
      }
      result = payload;
      wireCapture = captureFpgaWires(currentState(), part.id, wiring, payload);
      statusInfo = { ...statusInfo, available: true, toolVersion: payload.toolVersion || statusInfo?.toolVersion };
      showDiagnostics(payload.diagnostics, 'info');
      renderResults(part, samples, wiring.monitorIds.length);
      setRunState('Simulation complete', `${validResultCycles(payload).length.toLocaleString('en-US')} cycles captured.`);
      refresh();
    } catch (error) {
      if (runGeneration !== generation) return;
      if (error?.name === 'AbortError') {
        setRunState('Run aborted', 'The HDL source and input samples are unchanged.');
        showDiagnostics(['Simulation aborted. Your design and vectors were kept.'], 'info');
      } else {
        const details = error?.details || [error instanceof Error ? error.message : String(error)];
        showDiagnostics(details);
        setRunState('Simulation did not run', 'Review the diagnostic message, then try again.');
      }
    } finally {
      if (runGeneration === generation) {
        controller = null;
        setRunning(false);
      }
    }
  }

  function activate(id) {
    const parts = fpgaParts();
    const next = id == null ? parts[0] : parts.find(part => part.id === id);
    if (!next) return false;
    if (activeId && activeId !== next.id) clearAppliedOutputs(activeId);
    if (activeId !== next.id) {
      generation += 1;
      controller?.abort();
      controller = null;
      setRunning(false);
      activeId = next.id;
      loadedPart = null;
      result = wireCapture = null;
      resultsBox.hidden = true;
    }
    refresh();
    return true;
  }

  async function handleLoadExample(button) {
    button.disabled = true;
    const prior = button.textContent;
    button.textContent = 'Loading demo…';
    try {
      if (await loadExample() === false) return;
      activeId = null;
      loadedPart = null;
      result = wireCapture = null;
      statusInfo = null;
      refresh();
    } catch (error) {
      showDiagnostics([`Could not load the FIR demo: ${error instanceof Error ? error.message : error}`]);
    } finally {
      button.disabled = false;
      button.textContent = prior;
    }
  }

  target.addEventListener('change', () => activate(target.value));
  sourceEditor.addEventListener('input', () => {
    const part = currentPart();
    if (part) {
      if (new TextEncoder().encode(sourceEditor.value).length > HDL_BYTES) {
        sourceEditor.value = String(partValue(part, 'source', DEFAULT_HDL));
        invalidate();
        setRunState('Invalid setting rejected', 'HDL exceeds 256 KiB; the last valid source was kept.');
        showDiagnostics(['HDL exceeds 256 KiB; the last valid source was kept.']);
        return;
      }
      if (partValue(part, 'source', DEFAULT_HDL) !== sourceEditor.value) {
        delete part.reference;
        if (part.props) delete part.props.reference;
      }
      setPartValue(part, 'source', sourceEditor.value);
    }
    invalidate('HDL source changed.');
  });
  for (const input of [topInput, clockInput, resetInput, tailInput, gpioInput]) {
    input.addEventListener('change', () => {
      if (!input.validity.valid) {
        const part = currentPart();
        const key = new Map([[topInput, 'top'], [clockInput, 'clockHz'], [resetInput, 'resetCycles'], [tailInput, 'tailCycles'], [gpioInput, 'gpioMask']]).get(input);
        const field = input.closest('label')?.firstChild?.textContent?.trim() || key;
        input.value = String(partValue(part, key, DEFAULTS[key]));
        invalidate();
        setRunState('Invalid setting rejected', field + ' was invalid; the last valid value was kept.');
        showDiagnostics([field + ' was invalid; the last valid value was kept.']);
        return;
      }
      persistFields({ notify: true });
      invalidate('Run settings changed.');
    });
  }
  find('.fpga-hdl-file').addEventListener('change', event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    importHdl(file);
  });
  find('.fpga-iq-file').addEventListener('change', event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    importIq(file);
  });
  runButton.addEventListener('click', runSimulation);
  abortButton.addEventListener('click', () => {
    generation += 1;
    controller?.abort();
    controller = null;
    setRunning(false);
    setRunState('Run aborted', 'The HDL source and input samples are unchanged.');
    showDiagnostics(['Simulation aborted. Your design and vectors were kept.'], 'info');
  });
  const demo = find('.fpga-demo');
  demo.addEventListener('click', () => handleLoadExample(demo));

  refresh();
  return { refresh, activate, invalidate, getWireCapture: () => wireCapture };
}
