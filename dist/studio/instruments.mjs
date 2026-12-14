import {
  decode,
  eventsCsv,
  logicExample,
  maxTraceBytes,
  parseTrace,
  pins,
  traceCsv,
} from './instruments-logic.mjs';
import { phaseReport, spectrumCsv, nextEdge } from './instruments-rf.mjs';
import { compact, createPlot, units } from './instruments-plot.mjs';
import { readEvents, symbolAt } from './instruments-timeline.mjs';
import { fileButton } from './file-button.mjs';
import { encodeCapture } from './stream-files.mjs';

export const defaults = {
  view: 'spectrum',
  source: 'tone',
  rate: 1e6,
  count: 32768,
  f0: 62500,
  f1: 187500,
  amplitude: -3,
  phaseNoise: 0.1,
  correction: 0,
  carrierHz: 0,
  mask: '',
  trigger: 'i',
  slope: 'rising',
  threshold: 0,
  duty: 25,
  period: 128,
  table: '1,0\n0,1\n-1,0\n0,-1',
  size: 4096,
  vbw: 0,
  center: 62500,
  width: 100000,
  spacing: 125000,
  protocol: 'uart',
  mode: 0,
  baud: 62500,
  clock: 1e6,
  bits: 8,
  parity: 'none',
  uartTrace: '',
  spiTrace: '',
  i2cTrace: '',
};
const views = { spectrum: 'Spectrum', time: 'Scope', phase: 'Phase noise', logic: 'Logic' };
const sources = {
  tone: 'Continuous tone',
  two: 'Two tones',
  chirp: 'Linear chirp',
  pulse: 'Pulse train',
  table: 'Arbitrary table',
  file: 'I/Q recording',
  tx: 'OFDM · TX',
  rx: 'OFDM · RX',
};
const protocols = { uart: 'UART', spi: 'SPI', i2c: 'I²C' };
const select = (key, label, options) =>
  '<label class="field">' +
  label +
  '<select name="' +
  key +
  '">' +
  Object.entries(options)
    .map(([v, name]) => '<option value="' + v + '">' + name + '</option>')
    .join('') +
  '</select></label>';
const num = (key, label) =>
  '<label class="field">' + label + '<input type="number" step="any" name="' + key + '"></label>';
const choices = (values) => Object.fromEntries(values.map((x) => [x, x]));
function layout() {
  return (
    '<div class="row ins-tabs" role="group" aria-label="Instrument">' +
    Object.entries(views)
      .map(([k, label]) => '<button data-view="' + k + '">' + label + '</button>')
      .join('') +
    '</div><div class="split"><div class="stack"><div role="alert" class="card error" hidden></div>' +
    '<section class="card stack ins-display" hidden><div class="row ins-title"><h2></h2><div class="row ins-zoom">' +
    '<button data-pin>Pin</button><button data-out aria-label="Zoom out">−</button><button data-in aria-label="Zoom in">+</button><button data-fit>Fit</button></div></div>' +
    '<canvas role="slider" aria-label="Measurement cursor" tabindex="0"></canvas><output></output><p class="muted" data-note></p></section>' +
    '<details class="card ins-time"><summary>Shared time cursor</summary><div class="stack">' +
    '<p class="muted">Time is relative to sample zero. Use a common trigger for recordings from different instruments.</p>' +
    '<div class="row"><label class="field">Position · µs<input data-position type="number" step="any" min="0" value="0"></label><button data-zero>Go to start</button></div>' +
    '<label><input type="checkbox" data-gate> Limit spectrum and phase mask to the FFT window at the cursor</label>' +
    '<div class="ins-symbol" hidden><svg viewBox="-2 -2 4 4" role="img" aria-label="Equalized points at cursor"></svg><span></span></div>' +
    '<div class="row"><button data-events>Open FPGA or SCPI events</button><input data-events-file type="file" accept=".json" hidden><button data-clear-events hidden>Clear</button></div>' +
    '<div data-timed></div></div></details>' +
    '<div class="card ins-metrics" hidden></div><div class="card stack ins-events" hidden><div class="row ins-title"><h2>Decoded events</h2><div class="row"><button data-prev>Previous</button><span data-page></span><button data-next>Next</button></div></div><div data-rows></div></div>' +
    '</div><aside class="card stack"><div class="stack" data-rf><h3>Signal source</h3>' +
    select('source', 'Waveform', sources) +
    '<label class="field" data-recording>Recording<input type="file" multiple accept=".csv,.cf32,.sc16,.ci16,.npy,.sigmf-data,.sigmf-meta"></label>' +
    '<p class="muted" data-tip></p>' +
    '<div class="ins-fields">' +
    num('rate', 'Rate · S/s') +
    num('count', 'Samples') +
    num('f0', 'Carrier · Hz') +
    num('f1', 'End / 2nd · Hz') +
    num('period', 'Period · samples') +
    num('duty', 'Duty · %') +
    num('amplitude', 'Gain · dB') +
    num('phaseNoise', 'Jitter · ° RMS') +
    '</div>' +
    '<label class="field">Loop · I or I,Q per line<textarea name="table" rows="5" spellcheck="false" maxlength="65536"></textarea></label>' +
    '<details data-fft><summary>Resolution</summary><div class="stack">' +
    select(
      'size',
      'FFT bins',
      choices([32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536]),
    ) +
    num('vbw', 'VBW · Hz') +
    '<p class="muted">0 averages complete records. Positive values smooth power over time with a one-pole filter.</p></div></details>' +
    '<details data-trigger><summary>Trigger</summary><div class="stack">' +
    select('trigger', 'Channel', { i: 'I', q: 'Q', envelope: 'Envelope' }) +
    select('slope', 'Edge', { rising: 'Rising', falling: 'Falling' }) +
    num('threshold', 'Level · full scale') +
    '<button data-seek>Next edge</button></div></details>' +
    '<details data-phase><summary>Phase limits & calibration</summary><div class="stack">' +
    num('carrierHz', 'RF carrier · Hz') +
    '<p class="muted">Enter the actual RF carrier for equivalent time jitter. Zero disables it.</p>' +
    num('correction', 'Reference correction · dB') +
    '<p class="muted">Known reference density minus observed density. Applies across all offsets.</p>' +
    '<label class="field">Mask · Hz, dBc/Hz<textarea name="mask" rows="4" placeholder="1000,-90&#10;100000,-105" spellcheck="false" maxlength="8192"></textarea></label>' +
    '<p class="muted">Use increasing offsets within the plot. Clear to remove the mask.</p></div></details>' +
    '<details data-aclr><summary>Channel power & ACLR</summary><div class="stack">' +
    num('center', 'Channel center · Hz') +
    num('width', 'Channel width · Hz') +
    num('spacing', 'Adjacent spacing · Hz') +
    '<p class="muted">Shaded regions use equal rectangular bandwidths. ACLR is center power divided by adjacent power.</p></div></details>' +
    '</div><div class="stack" data-logic><h3>Logic analyzer</h3>' +
    select('protocol', 'Bus', protocols) +
    num('clock', 'Sample rate · S/s') +
    '<div class="stack" data-uart>' +
    num('baud', 'Baud') +
    '<div class="ins-fields">' +
    select('bits', 'Data bits', choices([5, 6, 7, 8, 9])) +
    select('parity', 'Parity', { none: 'None', odd: 'Odd', even: 'Even' }) +
    '</div></div>' +
    select('mode', 'SPI mode', {
      0: '0 · CPOL 0, CPHA 0',
      1: '1 · CPOL 0, CPHA 1',
      2: '2 · CPOL 1, CPHA 0',
      3: '3 · CPOL 1, CPHA 1',
    }) +
    '<p class="muted" data-format></p><label class="field">Trace · CSV<textarea data-trace spellcheck="false" rows="7" maxlength="' +
    maxTraceBytes +
    '"></textarea></label>' +
    '<div class="row"><button data-import>Open CSV</button><input data-csv hidden type="file" accept=".csv,.txt"><button data-example>Use example</button></div><p class="muted">Start at sample 0. Include a row for each change and a final sample. Edits are saved in this project.</p></div></aside></div>'
  );
}
export function mount(root, api) {
  root.className = 'stack inst';
  root.innerHTML = layout();
  const $ = (s) => root.querySelector(s),
    field = (key) => $('[name="' + key + '"]');
  fileButton($('[data-recording] input'));
  let cursor = 0,
    events = [],
    lastRows,
    lastPage,
    lastSymbol,
    lastFrame;
  const chart = createPlot($('canvas'), $('output'), markTime);
  const state = { ...defaults },
    saved = api.read();
  for (const [key, value] of Object.entries(defaults)) {
    if (typeof saved[key] !== typeof value) continue;
    if (typeof value === 'string' && saved[key].length > maxTraceBytes) continue;
    state[key] = saved[key];
  }
  if (!Object.hasOwn(views, state.view)) state.view = defaults.view;
  let worker = null,
    files = [],
    rf = null,
    logic = null,
    page = 0,
    disposed = false,
    importId = 0;
  const digital = () => state.view === 'logic';
  api.actions.innerHTML = '<select aria-label="Export format"></select><button disabled>Export</button>';
  const format = api.actions.querySelector('select'),
    save = api.actions.querySelector('button');
  function notice(message = '') {
    $('[role=alert]').hidden = !message;
    $('[role=alert]').textContent = message;
  }
  function clear() {
    notice();
    chart.set(null);
    $('.ins-symbol').hidden = true;
    $('.ins-display').hidden = $('.ins-metrics').hidden = $('.ins-events').hidden = true;
    save.disabled = true;
    $('[data-seek]').disabled = true;
  }
  function markTime(seconds) {
    cursor = seconds;
    if (document.activeElement !== $('[data-position]'))
      $('[data-position]').value = Number((seconds * 1e6).toPrecision(12));
    const frame = !digital() ? rf?.symbols : null;
    const sym = symbolAt(frame, Math.round(seconds * (rf?.result.rate || 1)));
    const block = $('.ins-symbol');
    block.hidden = !sym;
    if (sym && (lastSymbol !== sym.number || frame !== lastFrame)) {
      lastSymbol = sym.number;
      lastFrame = frame;
      const svg = $('.ins-symbol svg');
      const dots = sym.points.map(([i, q]) => {
        const dot = document.createElementNS(svg.namespaceURI, 'circle');
        dot.setAttribute('cx', i);
        dot.setAttribute('cy', -q);
        dot.setAttribute('r', 0.045);
        return dot;
      });
      const limit = Math.max(1.5, ...sym.points.flat().map(Math.abs)) * 1.1;
      svg.setAttribute('viewBox', [-limit, -limit, limit * 2, limit * 2].join(' '));
      svg.replaceChildren(...dots);
      $('.ins-symbol span').textContent = 'RX symbol ' + sym.number + ' · ' + compact(sym.evm) + '% EVM';
    }
    const rows = $('[data-timed]');

    const next = events.findIndex((e) => e.time >= seconds);
    const from = Math.max(0, Math.min(events.length - 6, (next === -1 ? events.length : next) - 2));
    if (events === lastRows && from === lastPage) return;
    lastRows = events;
    lastPage = from;
    rows.replaceChildren(
      ...events.slice(from, from + 6).map((event) => {
        const button = document.createElement('button');
        button.textContent = units(event.time, 's', 8) + ' · ' + event.source + ' · ' + event.label;
        button.onclick = () => move(event.time);
        return button;
      }),
    );
  }
  function move(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return notice('Choose a non-negative time.');
    const timeView = digital() || state.view === 'time';
    const rate = digital() ? state.clock : rf?.result.rate;
    const n = digital() ? logic?.trace.count : (rf?.samples.length || 0) / 2;
    if (timeView && n && Math.round(seconds * rate) >= n) return notice('Time is outside the current trace.');
    notice();
    markTime(seconds);
    if (timeView && n) chart.focus(Math.round(seconds * rate));
    else if (!timeView && $('[data-gate]').checked) {
      rf = null;
      run();
    }
  }
  $('[data-position]').onchange = (e) => move(e.target.valueAsNumber / 1e6);
  $('[data-zero]').onclick = () => move(0);
  $('[data-gate]').onchange = () => {
    if (!digital() && state.view !== 'time') {
      rf = null;
      run();
    }
  };
  $('[data-events]').onclick = () => $('[data-events-file]').click();
  $('[data-clear-events]').onclick = () => {
    events = [];
    $('[data-clear-events]').hidden = true;
    markTime(cursor);
  };
  $('[data-events-file]').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 1048576) throw Error('Use an event file up to 1 MiB.');
      events = readEvents(JSON.parse(await file.text()));
      $('[data-clear-events]').hidden = !events.length;
      markTime(cursor);
    } catch (err) {
      notice(err.message);
    }
  };
  function controls() {
    const { source, view, protocol } = state;
    const file = source === 'file',
      ofdm = source === 'tx' || source === 'rx',
      generated = !file && !ofdm;
    for (const button of root.querySelectorAll('[data-view]'))
      button.setAttribute('aria-pressed', String(button.dataset.view === view));
    $('[data-logic]').hidden = !digital();
    $('[data-rf]').hidden = digital();
    $('[data-fft]').hidden = view === 'time';
    $('[data-aclr]').hidden = view !== 'spectrum';
    $('[data-phase]').hidden = view !== 'phase';
    $('[data-trigger]').hidden = view !== 'time';
    $('[data-uart]').hidden = protocol !== 'uart';
    $('[data-format]').textContent =
      'sample,' +
      pins[protocol].join(',') +
      ' · ' +
      {
        spi: 'Active-low CS, MSB first, 8 bits.',
        uart: 'Idle high, LSB first, one stop bit.',
        i2c: '7-bit addresses, ACK on bit 9.',
      }[protocol];
    $('[data-recording]').hidden = !file && !(ofdm && api.experiment().path.kind === 'capture');
    const tip = ofdm
      ? 'Replays the saved OFDM model with its sample rate.'
      : file
        ? 'Load CSV, CF32, SC16, NumPy or both SigMF files. Metadata overrides the rate. Reselect after reopening.'
        : source === 'two'
          ? 'Equal amplitudes. Gain applies to the sum at coincident peaks.'
          : source === 'pulse'
            ? 'The carrier phase runs continuously between pulses.'
            : source === 'table'
              ? 'One row per sample. The table repeats at the sample clock.'
              : '';
    $('[data-tip]').hidden = !tip;
    $('[data-tip]').textContent = tip;
    for (const [key, show] of Object.entries({
      mode: protocol === 'spi',
      rate: !ofdm,
      count: generated,
      f0: generated && source !== 'table',
      f1: source === 'chirp' || source === 'two',
      table: source === 'table',
      amplitude: generated,
      phaseNoise: generated,
      period: source === 'pulse',
      duty: source === 'pulse',
    })) {
      field(key).parentElement.hidden = !show;
    }
    const options = digital()
      ? { events: 'Events · CSV', trace: 'Trace · CSV' }
      : {
          ...(view === 'time' ? {} : { plot: 'Plot · CSV' }),
          cf32: 'I/Q · CF32',
          sc16: 'I/Q · SC16',
          csv: 'I/Q · CSV',
        };
    const previous = format.value;
    format.replaceChildren(...Object.entries(options).map(([val, label]) => new Option(label, val)));
    if (Object.hasOwn(options, previous)) format.value = previous;
  }
  function metrics(items) {
    const container = $('.ins-metrics');
    container.replaceChildren();
    container.hidden = false;
    for (const [name, value] of items) {
      const block = document.createElement('div'),
        label = document.createElement('span'),
        number = document.createElement('strong');
      label.textContent = name;
      number.textContent = value;
      block.append(label, number);
      container.append(block);
    }
  }
  function show(title, note, data) {
    $('.ins-display').hidden = false;
    $('.ins-display h2').textContent = title;
    $('[data-note]').textContent = note;
    $('[data-pin]').textContent = 'Pin';
    if (!data.values) {
      const index = Math.round(cursor / data.step);
      if (index >= data.length) {
        cursor = 0;
        $('[data-note]').textContent += ' · Cursor reset outside this trace';
      } else data.initial = index;
    }
    chart.set(data);
    if (data.values) markTime(cursor);
    save.disabled = false;
  }
  function showRf() {
    clear();
    const { samples, result: r, name } = rf;
    const { rate, n, count, blocks, rbw, aclr, df } = r,
      { view } = state;
    const base = { view, rate, samples, peak: r.peak };
    const summary = units(rate, 'S/s') + ' · ' + count.toLocaleString('en-US') + ' samples';
    const records =
      (rf.interval
        ? 'Window ' +
          units(rf.interval.start / rate, 's') +
          ' – ' +
          units(rf.interval.end / rate, 's') +
          ' · '
        : '') +
      summary +
      ' · ' +
      blocks +
      ' × ' +
      n +
      ' Hann · RBW ' +
      units(rbw, 'Hz');
    const dB = (p, suffix = ' dB') => (p === null ? '—' : p.toFixed(2) + suffix);
    api.status(name || sources[state.source]);
    if (view === 'time') {
      $('[data-seek]').disabled = false;
      show('I / Q · full scale', summary + ' · I in purple, Q in green', {
        ...base,
        length: count,
        x0: 0,
        step: 1 / rate,
      });
      metrics([
        ['Mean power', dB(r.power, ' dBFS')],
        ['Peak', dB(r.peak, ' dBFS')],
        ['PAPR', dB(r.papr)],
        ['Duration', units(count / rate, 's')],
      ]);
    } else if (view === 'phase') {
      if (r.phaseError) {
        notice(r.phaseError);
        return;
      }
      let report;
      try {
        report = phaseReport(r, state);
      } catch (e) {
        $('[data-phase]').open = true;
        notice(e.message);
        return;
      }
      rf.report = report;
      const { phase, limits, margin, worst, checked, radians, jitter } = report;
      show(
        'L(f) · dBc/Hz',
        records +
          ' · Integrated from ' +
          units(2 * df, 'Hz') +
          ' to ' +
          units((phase.length + 1) * df, 'Hz') +
          '. Assumes small phase modulation on an isolated carrier.' +
          (state.correction ? ' Reference correction ' + state.correction + ' dB.' : '') +
          (limits ? ' Dashed limit over ' + checked + ' bins.' : ''),
        { ...base, values: phase, limits, length: phase.length, x0: 2 * df, step: df },
      );
      metrics([
        ['Carrier fit', units(r.carrier, 'Hz', 7)],
        ['Integrated RMS', compact((radians * 180) / Math.PI) + '°'],
        ...(jitter === null ? [['Bin width', units(df, 'Hz')]] : [['RMS jitter', units(jitter, 's')]]),
        ...(limits ? [['Margin at ' + units(worst, 'Hz'), dB(margin)]] : []),
      ]);
    } else {
      show('PSD · dBFS/Hz', records, {
        ...base,
        values: r.spectrum,
        length: n,
        x0: -rate / 2,
        step: df,
        channels: aclr.error ? null : state,
      });
      if (aclr.error) notice('ACLR unavailable. ' + aclr.error);
      metrics([
        ['Mean power', dB(r.power, ' dBFS')],
        ['Channel', dB(aclr.power ?? null, ' dBFS')],
        ['Lower ACLR', dB(aclr.lower ?? null)],
        ['Upper ACLR', dB(aclr.upper ?? null)],
      ]);
    }
  }
  function listEvents() {
    const { events } = logic;
    $('.ins-events').hidden = false;
    const rows = $('[data-rows]');
    rows.replaceChildren();
    $('[data-page]').textContent = events.length
      ? page + 1 + ' / ' + Math.ceil(events.length / 8)
      : '0 events';
    $('[data-prev]').disabled = !page;
    $('[data-next]').disabled = (page + 1) * 8 >= events.length;
    for (const event of events.slice(page * 8, (page + 1) * 8)) {
      const button = document.createElement('button'),
        time = document.createElement('span'),
        label = document.createElement('span');
      time.textContent = units(event.start / state.clock, 's', 7);
      label.textContent = event.label;
      if (event.error) label.className = 'error';
      button.append(time, label);
      button.onclick = () =>
        chart.focus((event.start + event.end) / 2, Math.max(12, (event.end - event.start) * 2));
      rows.append(button);
    }
    if (!events.length) rows.textContent = 'No complete events. Verify clock, pin names and polarity.';
  }
  function showLogic() {
    logic = null;
    page = 0;
    api.status('');
    const { protocol, clock } = state;
    $('[data-trace]').value = state[protocol + 'Trace'];
    if (!Number.isFinite(clock) || clock <= 0 || clock > 1e12)
      throw Error('Use a positive sample rate up to 1 TS/s.');
    const text = state[protocol + 'Trace'] || logicExample(state);
    $('[data-trace]').value = text;
    const trace = parseTrace(text, protocol);
    const events = decode(trace, state);
    logic = { trace, events };
    show(
      protocols[protocol] + ' · logic levels',
      units(clock, 'S/s') +
        ' · ' +
        trace.count.toLocaleString('en-US') +
        ' samples · ' +
        events.length +
        ' events',
      { view: 'logic', length: trace.count, x0: 0, step: 1 / clock, trace },
    );
    listEvents();
    api.status(state[protocol + 'Trace'] ? 'Project trace' : 'Generated example');
  }
  function run() {
    worker?.terminate();
    worker = null;
    clear();
    try {
      if (digital()) {
        showLogic();
        return;
      }
      if (rf) {
        showRf();
        return;
      }
      api.status('Analyzing…');
      const pending = new Worker(new URL('./instruments-worker.mjs', import.meta.url), { type: 'module' });
      worker = pending;
      const finish = (data) => {
        if (worker !== pending || disposed) return;
        pending.terminate();
        worker = null;
        api.status('');
        if (data.error) {
          if (data.error.startsWith('Video bandwidth')) {
            $('[data-fft]').hidden = false;
            $('[data-fft]').open = true;
          }
          notice(data.error);
          return;
        }
        rf = data;
        showRf();
      };
      pending.onerror = () => finish({ error: 'Unable to start the instrument worker.' });
      pending.onmessage = (e) => finish(e.data);
      const inputs = { path: api.experiment().path };
      if (inputs.path.kind === 'lab') inputs.lab = api.lab();
      if (inputs.path.kind === 'network') inputs.network = api.get('network');
      pending.postMessage({
        config: state,
        files,
        signal: api.get('signal'),
        inputs,
        cursor: state.view !== 'time' && $('[data-gate]').checked ? cursor : null,
      });
    } catch (e) {
      api.status('');
      notice(e.message);
    }
  }
  function change(key, value) {
    importId++;
    state[key] = value;
    if (['trigger', 'slope', 'threshold'].includes(key)) {
      api.save({ ...state });
      if (rf) notice();
      return;
    }
    if (key === 'source') cursor = 0;
    if (key === 'view' && ($('[data-gate]').checked || rf?.interval)) rf = null;
    if (!digital() && !['view', 'mask', 'correction', 'carrierHz'].includes(key)) rf = null;
    api.save({ ...state });
    controls();
    run();
  }
  for (const input of root.querySelectorAll('[name]')) {
    const key = input.name;
    input.value = state[key];
    if (input.tagName === 'SELECT' && input.selectedIndex === -1) {
      state[key] = defaults[key];
      input.value = defaults[key];
    }
    input.onchange = () => {
      if (input.type === 'number' && !Number.isFinite(input.valueAsNumber)) {
        input.value = state[key];
        notice('Enter a finite number. The previous setting is unchanged.');
        return;
      }
      change(key, typeof defaults[key] === 'number' ? Number(input.value) : input.value);
    };
  }
  for (const button of root.querySelectorAll('[data-view]'))
    button.onclick = () => change('view', button.dataset.view);
  $('[data-recording] input').onchange = (e) => {
    files = Array.from(e.target.files);
    rf = null;
    run();
  };
  $('[data-trace]').onchange = (e) => change(state.protocol + 'Trace', e.target.value);
  $('[data-example]').onclick = () => change(state.protocol + 'Trace', '');
  $('[data-import]').onclick = () => $('[data-csv]').click();
  $('[data-csv]').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const id = ++importId,
      protocol = state.protocol;
    try {
      if (file.size > maxTraceBytes) throw Error('Use a CSV of up to 128 KiB.');
      const text = await file.text();
      if (disposed || id !== importId || protocol !== state.protocol || !digital()) return;
      parseTrace(text, protocol);
      change(protocol + 'Trace', text);
    } catch (e) {
      if (!disposed && id === importId) notice(e.message);
    }
  };
  $('[data-next]').onclick = () => {
    page++;
    listEvents();
  };
  $('[data-prev]').onclick = () => {
    page--;
    listEvents();
  };
  $('[data-seek]').onclick = () => {
    try {
      const index = nextEdge(rf.samples, chart.position(), state);
      if (index === null) return notice('No further crossing. Move the cursor or change the level.');
      notice();
      chart.focus(index);
    } catch (e) {
      notice(e.message);
    }
  };
  $('[data-in]').onclick = () => chart.zoom(0.5);
  $('[data-out]').onclick = () => chart.zoom(2);
  $('[data-fit]').onclick = () => chart.fit();
  $('[data-pin]').onclick = (e) => {
    e.currentTarget.textContent = chart.pin() ? 'Unpin' : 'Pin';
  };
  save.onclick = () => {
    try {
      const kind = format.value;
      if (digital())
        api.download(
          state.protocol + '-' + kind + '.csv',
          kind === 'events' ? eventsCsv(logic.events, state.clock) : traceCsv(logic.trace),
          'text/csv',
        );
      else if (kind === 'plot')
        api.download(
          state.view + '.csv',
          spectrumCsv({ ...rf.result, ...rf.report }, state.view === 'phase'),
          'text/csv',
        );
      else
        api.download(
          state.source + '.' + kind,
          encodeCapture(rf.samples, kind),
          kind === 'csv' ? 'text/csv' : 'application/octet-stream',
        );
    } catch (e) {
      notice(e.message);
    }
  };
  controls();
  run();
  return () => {
    disposed = true;
    worker?.terminate();
    chart.destroy();
  };
}
