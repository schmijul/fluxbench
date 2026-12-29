import { defaults, limits, choices, samplesPerSymbol } from './ofdm.mjs';
import { encodeCapture } from './stream-files.mjs';
import { zeroErrorBound } from './assessment.mjs';
import { risingEdge } from './signal-instruments.mjs';
import { fromLab } from './stream-core.mjs';
import { activeInputs } from './signal-path.mjs';
import { draw, titles, asCsv } from './signal-plots.mjs';
import { displaySnr, internalSnr, theorySupported } from './ber-theory.mjs';

const presets = {
  'Clean loopback': { channel: 'ideal' },
  'AWGN reference': {},
  'Two paths': { channel: 'multipath', delay: 10, echo: -3, estimator: 'preamble', snr: 24 },
  'Moving receiver': { channel: 'rician', kFactor: 6, doppler: 900, snr: 24, estimator: 'pilots' },
  'Oscillator drift': { cfo: 12000, sfo: 40, correctCfo: false, timing: 12 },
  'PA compression': { modulation: 256, backoff: 3, snr: 42 },
};
const names = {
  code: 'FEC',
  decoding: 'FEC decisions',
  jitter: 'Jitter · ps RMS',
  memory: 'PA memory',
  amPm: 'AM/PM · °',
  modulation: 'Modulation',
  fft: 'FFT size',
  cp: 'Prefix · samples',
  symbols: 'Data symbols',
  guard: 'Guard / edge · fraction',
  pilotSpacing: 'Pilot step · bins',
  window: 'Overlap · samples',
  sampleRate: 'Rate · MS/s',
  seed: 'Seed',
  channel: 'Model',
  snr: 'Es/N0 · dB',
  cfo: 'Carrier offset · Hz',
  correctCfo: 'Correct offset',
  timing: 'Lead-in · samples',
  phaseNoise: 'Phase step · ° RMS',
  sfo: 'Clock offset · ppm',
  iqGain: 'Q/I gain · dB',
  iqPhase: 'I/Q phase error · °',
  dc: 'DC offset · FS',
  dacBits: 'DAC · bits',
  adcBits: 'ADC · bits',
  backoff: 'PA back-off · dB',
  clip: 'Clip level · FS',
  delay: 'Echo delay · samples',
  echo: 'Echo level · dB',
  doppler: 'Doppler · Hz',
  kFactor: 'K-factor · dB',
  equalizer: 'Equalizer',
  estimator: 'Channel estimate',
};
const labels = {
  2: 'BPSK',
  4: 'QPSK',
  awgn: 'AWGN',
  ideal: 'Ideal',
  multipath: 'Multipath',
  coherent: 'Coherent theory (known channel)',
  rayleigh: 'Rayleigh',
  rician: 'Rician',
  zf: 'ZF',
  mmse: 'MMSE',
  none: 'Off',
  preamble: 'Preamble',
  pilots: 'Pilots',
  ldpc: 'LDPC',
  polar: 'Polar',
  lmmse: 'LMMSE',
  conv: 'Rate ½',
  hard: 'Hard bits',
  soft: 'Soft · max-log',
  true: 'On',
  false: 'Off',
};
const display = (key, value) =>
  key === 'fft'
    ? String(value)
    : key === 'modulation' && value > 4
      ? value + '-QAM'
      : (labels[value] ?? String(value));

const stages = [
  {
    name: 'Transmitter',
    fields: ['modulation', 'fft', 'cp', 'symbols', 'sampleRate'],
    advanced: ['code', 'pilotSpacing', 'guard', 'window', 'seed'],
    info: 'Two training symbols precede the payload. Keep the prefix at most half the FFT size and overlap within the prefix. Optional rate ½ convolutional coding uses hard Viterbi decoding. LDPC and Polar are educational (32,16) codes.',
    flow: 'Seeded bits → Gray mapping → Pilots & guards → IFFT → Prefix → Window',
    summary: (c) => display('modulation', c.modulation),
    icon: 'M3 16h3V8h4v8h4V8h4v8h3',
  },
  {
    name: 'Front end',
    fields: ['backoff', 'clip', 'dacBits', 'adcBits'],
    advanced: ['memory', 'amPm', 'jitter', 'phaseNoise', 'sfo', 'iqGain', 'iqPhase', 'dc'],
    info: 'Set zero to bypass each effect. Use 2–24 bits for converters. Back-off sets the Rapp amplifier’s headroom. Enable back-off for PA memory and AM/PM. Phase noise is the RMS step per sample.',
    flow: 'Converters · Compression · Clock & I/Q errors',
    summary: (c) =>
      c.backoff
        ? c.backoff + ' dB IBO'
        : c.clip ||
            c.dacBits ||
            c.adcBits ||
            c.jitter ||
            c.phaseNoise ||
            c.sfo ||
            c.iqGain ||
            c.iqPhase ||
            c.dc
          ? 'Custom'
          : 'Bypass',
    icon: 'M2 12h4m12 0h4M6 4v16l12-8z',
  },
  {
    name: 'Channel',
    fields: ['channel', 'snr', 'cfo', 'timing'],
    advanced: ['delay', 'echo', 'doppler', 'kFactor'],
    info: 'SNR is Es/N₀ per active carrier, before unit-mean-power fading. Noise does not track the instantaneous fade. The ideal model turns off channel noise. Offsets and front-end settings stay active.',
    flow: 'Propagation → Timing & carrier offset → Noise',
    summary: (c) => display('channel', c.channel),
    icon: 'M2 12c6-18 14 18 20 0M2 12c6 18 14-18 20 0',
  },
  {
    name: 'Receiver',
    fields: ['correctCfo', 'estimator', 'equalizer', 'decoding'],
    advanced: [],
    info: 'The frequency estimate is unambiguous within ±1 subcarrier. LMMSE assumes a uniform delay profile over up to 8 taps. One OFDM payload symbol counts as a packet. Coherent theory uses the known static flat channel and known timing; it is not a receiver for recordings or impaired channels.',
    flow: 'Timing & CFO → Remove CP → FFT → Channel estimate → Equalize → Slice',
    summary: (c) => (c.equalizer === 'none' ? 'No EQ' : display('equalizer', c.equalizer) + ' EQ'),
    icon: 'M4 20V4m0 16h16M8 16v-4m5 4V6m5 10V9',
  },
];
const hiddenWhen = {
  decoding: (c) => c.code === 'none',
  delay: (c) => c.channel !== 'multipath',
  echo: (c) => c.channel !== 'multipath',
  doppler: (c) => !['rayleigh', 'rician'].includes(c.channel),
  kFactor: (c) => c.channel !== 'rician',
  snr: (c) => c.channel === 'ideal',
};
const integers = 'cp symbols pilotSpacing window seed timing dacBits adcBits delay'.split(' ');
function field(key) {
  const scale = key === 'sampleRate' ? 1e6 : 1;
  const control = choices[key]
    ? `<select name="${key}">${choices[key].map((v) => `<option value="${v}">${display(key, v)}</option>`).join('')}</select>`
    : `<input name="${key}" type="number" step="${integers.includes(key) ? 1 : 'any'}" required min="${limits[key][0] / scale}" max="${limits[key][1] / scale}">`;
  return `<label class="sg-field">${names[key]}${control}</label>`;
}

const metrics = [
  ['evm', 'RMS EVM', '%'],
  ['ber', 'BER', ''],
  ['papr', 'TX PAPR', ' dB'],
  ['ser', 'SER', ''],
  ['per', 'PER', ''],
  ['cfo', 'Est. CFO', ' Hz'],
];
const num = (n) =>
  n == null || !Number.isFinite(n)
    ? '—'
    : n && Math.abs(n) < 0.0001
      ? n.toExponential(2)
      : String(+n.toPrecision(4));
function plot(index) {
  return `<article class="card sg-chart">
    <div class="sg-tools">
      <select aria-label="Instrument ${index + 1}">${Object.entries(titles)
        .map(([k, t]) => `<option value="${k}">${t}</option>`)
        .join('')}</select>
      <button class="sg-csv" title="Export plotted values">CSV</button>
      <button class="sg-zoom" aria-label="Expand plot" aria-pressed="false" title="Expand plot"><svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.5"><path d="M2 6V2h4M10 2h4v4M2 10v4h4m4 0h4v-4"/></svg></button>
    </div>
    <canvas role="img"></canvas>
    <div class="sg-caption"></div>
    <div class="sg-time" hidden>
      <select aria-label="Scope input"><option value="rx">RX</option><option value="tx">TX</option></select>
      <input type="range" min="0" value="0" aria-label="First sample">
      <select aria-label="Scope length">${[32, 128, 512, 2048, 8192].map((n) => `<option${n === 128 ? ' selected' : ''}>${n}</option>`).join('')}</select>
    </div>
    <div class="sg-trigger" hidden>
      <label>I level · FS <input aria-label="I trigger level" type="number" step="any" value="0" required></label>
      <button>Next rising edge</button>
    </div>
    <div class="sg-analyzer" hidden>
      <select aria-label="Spectrum bins" title="FFT bins"><option value="0">Auto FFT</option>${[128, 256, 512, 1024, 2048, 4096].map((n) => `<option value="${n}">${n} bins</option>`).join('')}</select>
      <select aria-label="Detector" title="Up to 64 Hann records"><option value="avg">Mean</option><option value="peak">Max hold</option></select>
      <select aria-label="Span" title="Span around 0 Hz"><option value="1">Full span</option><option value=".5">50%</option><option value=".25">25%</option><option value=".125">12.5%</option></select>
    </div>
  </article>`;
}

function template() {
  return `<div class="sg-alert" role="alert" hidden></div>
    <div class="sg-columns">
      <section class="sg-main">
        <div class="sg-chain" aria-label="Signal chain">
          ${stages
            .map(
              (s, i) => `<button data-stage="${i}" aria-pressed="false">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${s.icon}"/></svg>
            <span>${s.name}<small></small></span></button>`,
            )
            .join('')}
        </div>
        <div class="sg-results">
          <div class="sg-metrics card">${metrics.map(([, label]) => `<div><span>${label}</span><b>—</b><small hidden></small></div>`).join('')}</div>
          <div class="sg-result-head"><span class="sg-note" aria-live="polite"></span>
          <button class="sg-pin" title="Overlay these results on the next run" aria-pressed="false">Pin run</button>
          <button class="sg-report" title="Download a CSV summary">Report</button></div>
          <div class="sg-plots">${plot(0)}${plot(1)}</div>
          <details class="sg-extra card">
            <summary>Frame details &amp; I/Q export</summary>
            <p class="sg-details"></p>
            <div class="row"><select aria-label="Export stream" class="sg-source"><option value="tx">TX</option><option value="rx">RX</option></select>
              <select aria-label="Export encoding" class="sg-format"><option value="cf32">CF32</option><option value="sc16">SC16</option><option value="csv">CSV</option></select>
              <button class="sg-export">Save samples</button></div>
          </details>
        </div>
      </section>
      <aside class="sg-sidebar">
        <form class="card sg-inspector">
          ${stages
            .map(
              (s) => `<section hidden><h3>${s.name}</h3>
            ${s.fields.map(field).join('')}
            ${s.advanced.length ? `<details><summary>Advanced</summary>${s.advanced.map(field).join('')}</details>` : ''}
            <details><summary>How it works</summary><p>${s.flow}</p><p>${s.info}</p></details>
          </section>`,
            )
            .join('')}
        <button type="button" class="sg-mobile-run primary">Run OFDM</button>
        </form>
        <div class="card sg-options">
          <h3>Experiments</h3>
          <div class="sg-selected" hidden>
            <span class="sg-route"></span>
            <button type="button" class="sg-bypass">Use baseband</button>
          </div>
          <div class="sg-pin-issue" hidden>
            <p></p><button type="button" class="sg-pin-load">Reattach reference</button>
            <button type="button" class="sg-pin-remove">Remove reference</button>
          </div>
          <details><summary>SNR sweep</summary>
            <p>Reuse one seed across noise levels. Zero errors appear as an independent-bit 95% upper limit, not a measured zero on the logarithmic plot.</p>
            <label class="field">Energy reference<select class="sg-ber-unit" aria-label="BER sweep energy reference"><option value="esn0">Es/N0 · symbol energy (dB)</option><option value="ebn0">Eb/N0 · modulation-bit energy (dB)</option><option value="snr">Sample SNR (dB)</option></select></label>
            <p>Eb/N0 is per modulation bit (before accounting for coding rate). AWGN theory is available for uncoded BPSK/QPSK on the undistorted baseband path. Select the coherent theory receiver to compare against it with known channel and timing.</p>
            <div class="sg-range">${['Start', 'End', 'Step'].map((l, i) => `<label class="field">${l}<input type="number" value="${[0, 36, 3][i]}" step="any" required></label>`).join('')}</div>
            <button class="sg-sweep">Sweep SNR</button>
          </details>
          <details><summary>Insert RF network</summary>
            <p>Use S21 at the network marker. Applies gain and phase per bin, ignoring intersymbol interference.</p>
            <button class="sg-s21">Run with S21</button>
          </details>
          <details class="sg-lab"><summary>Use Lab wiring</summary>
            <p>Pass TX through a wired path before the front end and channel. Uses resting GPIO states, relative gains and aligned delays. Noise stays referenced to the original TX.</p>
            <p class="sg-lab-hint"></p>
            <select class="sg-point" aria-label="Lab probe"></select>
            <button type="button" class="sg-path">Run through probe</button>
          </details>
          <details><summary>PA back-off sweep</summary>
            <p>Find the lowest tested Rapp input back-off meeting the <a href="#hardware">SDR targets</a> for this frame. Uses the active path, seed and noise settings. Default limits are 5% EVM and 0.0001 observed BER.</p>
            <button type="button" class="sg-opt">Sweep 1–16 dB</button>
            <p class="sg-best" role="status"></p>
            <button type="button" hidden class="sg-apply">Apply &amp; run</button>
            <button type="button" hidden class="sg-data">CSV</button>
          </details>
          <details><summary>Decode a capture</summary>
            <p>Use this seeded frame at the configured sample rate. Include both training symbols and up to one FFT of lead-in. The capture bypasses the simulated channel.</p>
            <button class="sg-load">Load RX file</button>
            <input type="file" hidden multiple accept=".sc16,.cf32,.csv,.npy,.sigmf-data,.sigmf-meta">
            <p>SC16, CF32, CSV, NumPy or both SigMF files. Capture bytes stay local. For other frames open <a href="#stream">I/Q explorer</a>.</p>
          </details>
        </div>
      </aside>
    </div>`;
}
export function mount(root, api) {
  const host = document.createElement('div');
  host.className = 'signal-lab';
  host.innerHTML = template();
  root.replaceChildren(host);
  const $ = (selector) => host.querySelector(selector);
  const all = (selector) => Array.from(host.querySelectorAll(selector));
  const form = $('form'),
    alert = $('.sg-alert'),
    note = $('.sg-note');
  const actions = document.createElement('div');
  actions.className = 'sg-actions row';
  actions.innerHTML = '<select aria-label="OFDM presets"></select><button class="primary">Run OFDM</button>';
  api.actions.append(actions);
  const preset = actions.firstChild,
    go = actions.lastChild;
  preset.add(new Option('Custom', ''));
  preset.options[0].disabled = true;
  for (const name of Object.keys(presets)) preset.add(new Option(name, name));
  let config,
    worker,
    result,
    pinned,
    dirty,
    disposed = false,
    runNumber = 0,
    active = 0,
    berUnit = 'esn0';
  const experiment = api.experiment();
  let selectedFiles, runSnapshot;
  function inputs(path) {
    return activeInputs(
      path,
      path.kind === 'lab' && api.lab(),
      path.kind === 'network' && api.get('network'),
    );
  }
  function saveSettings() {
    delete experiment.snrs;
    api.saveExperiment(config, experiment);
  }
  function pathControls() {
    const { path } = experiment;
    const captured = path.kind === 'capture';
    $('.sg-selected').hidden = path.kind === 'baseband';
    $('.sg-route').textContent = captured
      ? 'RX · ' + path.sha256.slice(0, 10)
      : path.kind === 'lab'
        ? 'Lab · ' + path.probe
        : 'Network · S21';
    $('.sg-load').textContent = captured ? 'Reattach RX file' : 'Load RX file';
    $('.sg-sweep').disabled = $('.sg-opt').disabled = captured;
    $('.sg-pin').textContent = experiment.pinned ? 'Unpin' : 'Pin run';
    $('.sg-pin').setAttribute('aria-pressed', !!experiment.pinned);
    if (!experiment.pinned) $('.sg-pin-issue').hidden = true;
  }
  const chartSlots = all('.sg-chart').map((card, i) => {
    const selector = card.querySelector('select');
    const canvas = card.querySelector('canvas'),
      caption = card.querySelector('.sg-caption');
    const scope = card.querySelector('.sg-time');
    const [source, offset, length] = scope.children;
    selector.value = i ? 'spectrum' : 'constellation';
    const analyzer = card.querySelector('.sg-analyzer');
    const [bins, mode, span] = analyzer.children;
    const trigger = card.querySelector('.sg-trigger');
    const options = () => ({
      fftSize: +bins.value || Math.min(result.spectrumRx.length, result.spectrumTx.length),
      mode: mode.value,
      span: +span.value,
      source: source.value,
      offset: Number(offset.value),
      length: Number(length.value),
      berUnit,
    });
    const csv = card.querySelector('.sg-csv'),
      zoom = card.querySelector('.sg-zoom');
    csv.onclick = () =>
      api.download('ofdm-' + selector.value + (selector.value==='sweep'?'.v2':'') + '.csv', asCsv(selector.value, result, options()), 'text/csv');
    zoom.onclick = () => {
      const pressed = zoom.getAttribute('aria-pressed') !== 'true';
      for (const chart of all('.sg-chart')) {
        chart.classList.toggle('sg-wide', pressed && card === chart);
        const button = chart.querySelector('.sg-zoom');
        const expanded = chart.classList.contains('sg-wide');
        button.setAttribute('aria-pressed', expanded);
        button.title = expanded ? 'Collapse plot' : 'Expand plot';
        button.setAttribute('aria-label', button.title);
      }
    };
    const render = () => {
      if (!result) return;
      const sweep = selector.querySelector('[value=sweep]');
      sweep.disabled = !result.sweep;
      if (sweep.disabled && selector.value === 'sweep') selector.value = 'evmCarrier';
      const key = selector.value;
      canvas.setAttribute('aria-label', titles[key]);
      trigger.hidden = scope.hidden = key !== 'time';
      analyzer.hidden = key !== 'spectrum';
      const maxBins = Math.min(result.spectrumRx.length, result.spectrumTx.length);
      for (const option of bins.options) option.disabled = +option.value > maxBins;
      if (+bins.value > maxBins) bins.value = '0';
      const spacing = result.config.sampleRate / (+bins.value || maxBins);
      offset.max = Math.max(0, result[source.value].length / 2 - Number(length.value));
      const marker = draw(canvas, key, result, pinned, options());
      const text = {
        constellation: result.constellation.length.toLocaleString('en-US') + ' equalized points',
        spectrum: 'Hann · dBFS/bin · RBW ' + num((1.5 * spacing) / 1e3) + ' kHz',
        ccdf: 'Sample power above frame mean · % exceeding',
        time: source.value.toUpperCase() + ' · sample ' + offset.value,
        evmCarrier: 'RMS error by signed data bin',
        evmSymbol: 'RMS error by payload symbol',
        grid:
          'First ' +
          Math.min(64, result.config.symbols) +
          ' slots · ' +
          result.carriers.length +
          ' data + ' +
          result.pilots.length +
          ' pilots',
        impulse: 'Channel estimate · dB by tap',
        response: 'Channel estimate · dB by signed bin',
        sweep: 'Log BER · same seed · '+result.sweep?.length+' trials · '+(theorySupported(result)?'AWGN theory; hover for observed gap/penalty where available':'AWGN theory unsupported for current conditions')+' · hollow markers: zero errors, independent-bit 95% upper limit',
      }[key];
      caption.textContent = text;
      canvas.title = key === 'grid' ? 'Inspect a subcarrier' : 'Click to set or clear a delta marker';
      let anchored = false;
      canvas.onclick = (e) => {
        if (!marker || key === 'grid') return;
        if (anchored) {
          render();
          return;
        }
        anchored = true;
        caption.textContent = marker(e, true);
      };
      canvas.onpointermove = (e) => {
        if (marker) caption.textContent = marker(e);
      };
      canvas.onpointerleave = () => {
        if (!anchored) caption.textContent = text;
      };
    };
    trigger.querySelector('button').onclick = () => {
      const level = trigger.querySelector('input');
      if (!level.reportValidity()) return;
      const start = risingEdge(result[source.value], +offset.value + 1, level.valueAsNumber);
      if (start === null || start > +offset.max) {
        caption.textContent = 'No later crossing with a full window';
        return;
      }
      offset.value = start;
      render();
    };
    selector.onchange = analyzer.onchange = scope.oninput = render;
    return { selector, render, canvas };
  });
  function render() {
    if (!result) return;
    $('.sg-results').hidden = false;
    const { metrics: m, config: c } = result;
    all('.sg-metrics div').forEach((el, i) => {
      const [key, , unit] = metrics[i];
      const value = (metrics) => num(metrics[key]) + unit;
      el.querySelector('b').textContent = value(m);
      const ref = el.querySelector('small');
      ref.hidden = !pinned;
      ref.textContent = pinned ? '↳ ' + value(pinned.metrics) : '';
    });
    note.textContent =
      (dirty ? 'Settings changed · showing ' : '') +
      'Run ' +
      result.number +
      ' · ' +
      (result.note ||
        [
          display('modulation', c.modulation),
          display('channel', c.channel),
          m.snr != null ? m.snr + ' dB Es/N0' : '',
        ]
          .filter(Boolean)
          .join(' · ')) +
      (pinned
        ? ' · pinned ' + (pinned.number ? '#' + pinned.number : num(pinned.config.sampleRate / 1e6) + ' MS/s')
        : '');
    $('.sg-details').textContent = [
      m.errors + ' errors in ' + m.bits.toLocaleString('en-US') + ' bits',
      ...(m.errors === 0
        ? ['95% upper BER bound under independent errors ' + zeroErrorBound(m.bits).toExponential(2)]
        : []),
      ...(c.estimator === 'coherent' ? ['Known simulated channel and timing · theory reference only'] : []),
      'timing ' + m.timing + ' samples',
      'sync score ' + num(m.sync),
      'bin spacing ' + num(c.sampleRate / c.fft / 1e3) + ' kHz',
      'TX ' + num(m.txDbfs) + ' dBFS',
      'RX ' + num(m.rxDbfs) + ' dBFS',
      'RX PAPR ' + num(m.rxPapr) + ' dB',
    ].join(' · ');
    for (const slot of chartSlots) slot.render();
  }
  $('.sg-pin').onclick = () => {
    if (experiment.pinned) {
      pinned = null;
      delete experiment.pinned;
    } else {
      pinned = result;
      experiment.pinned = runSnapshot;
    }
    api.saveExperiment(config, experiment);
    pathControls();
    render();
  };
  $('.sg-pin-remove').onclick = () => $('.sg-pin').click();
  $('.sg-report').onclick = () => {
    const rows = ['field,value'];
    for (const [group, obj] of Object.entries({
      path: { engine: result.engine, ...result.path },
      settings: result.config,
      metrics: result.metrics,
      ...(pinned && {
        reference: pinned.metrics,
        referenceSettings: pinned.config,
        referencePath: { engine: pinned.engine, ...pinned.path },
      }),
    })) {
      for (const [key, val] of Object.entries(obj)) rows.push(group + '.' + key + ',' + (val ?? ''));
    }
    api.download('ofdm-summary.csv', rows.join('\n'), 'text/csv');
  };
  $('.sg-export').onclick = () => {
    const format = $('.sg-format').value,
      key = $('.sg-source').value;
    try {
      api.download(
        'ofdm-' + key + '.' + format,
        encodeCapture(result[key], format),
        format === 'csv' ? 'text/csv' : 'application/octet-stream',
      );
    } catch (e) {
      fail(e.message);
    }
  };
  function showStage(index) {
    active = index;
    all('[data-stage]').forEach((button, i) => {
      button.setAttribute('aria-pressed', index === i);
      form.children[i].hidden = index !== i;
      for (const field of form.children[i].querySelectorAll('[name]')) {
        field.closest('label').hidden = hiddenWhen[field.name]?.(config) ?? false;
      }
      const advanced = form.children[i].querySelector('details:has(label)');
      if (advanced) advanced.hidden = !advanced.querySelector('label:not([hidden])');
      button.querySelector('small').textContent = stages[i].summary(config);
    });
  }
  for (const button of all('[data-stage]'))
    button.onclick = () => {
      showStage(+button.dataset.stage);
      if (matchMedia('(max-width: 860px)').matches) form.scrollIntoView({ block: 'start' });
    };
  function loadConfig(settings) {
    config = { ...defaults };
    for (const [key, value] of Object.entries(defaults)) {
      if (Object.hasOwn(settings, key) && typeof settings[key] === typeof value) config[key] = settings[key];
      const field = form.elements.namedItem(key);
      field.value = key === 'sampleRate' ? config[key] / 1e6 : String(config[key]);
    }
    preset.value =
      Object.keys(presets).find((name) => {
        const compare = { ...defaults, ...presets[name] };
        return Object.keys(config).every((key) => config[key] === compare[key]);
      }) ?? '';
    showStage(active);
  }
  function fail(message) {
    alert.textContent = message;
    alert.hidden = false;
    api.status('Check settings');
    alert.scrollIntoView({ block: 'nearest' });
  }
  function stop() {
    worker?.terminate();
    worker = null;
    go.textContent = $('.sg-mobile-run').textContent = 'Run OFDM';
    host.setAttribute('aria-busy', false);
    for (const b of all('.sg-options button, .sg-pin')) b.disabled = false;
    pathControls();
  }
  function configure() {
    for (const field of form.elements)
      if (!field.checkValidity()) {
        showStage(stages.findIndex((s) => [...s.fields, ...s.advanced].includes(field.name)));
        const details = field.closest('details');
        if (details) details.open = true;
        field.reportValidity();
        return false;
      }
    return true;
  }
  let optimizer = null;
  function resetSweep() {
    optimizer?.terminate();
    optimizer = null;
    $('.sg-best').textContent = '';
    $('.sg-apply').hidden = $('.sg-data').hidden = true;
    $('.sg-opt').textContent = 'Sweep 1–16 dB';
  }
  $('.sg-opt').onclick = () => {
    if (optimizer) {
      resetSweep();
      return;
    }
    resetSweep();
    if (!configure()) return;
    const task = (optimizer = new Worker(new URL('./assessment-worker.mjs', import.meta.url), {
      type: 'module',
    }));
    const message = $('.sg-best');
    $('.sg-opt').textContent = 'Cancel sweep';
    task.onerror = () => {
      resetSweep();
      message.textContent = 'Sweep worker unavailable.';
    };
    task.onmessage = ({ data }) => {
      if (optimizer !== task) return;
      if (data.progress) {
        message.textContent = data.progress;
        return;
      }
      resetSweep();
      if (data.error) {
        message.textContent = data.error;
        return;
      }
      const { first, rows } = data;
      message.textContent = first
        ? first.backoff +
          ' dB · ' +
          num(first.evm) +
          '% EVM · ' +
          num(first.berUpper95) +
          ' BER upper 95% bound (independent bits) over ' +
          first.bits +
          ' bits. Single frame only.'
        : 'No tested point meets the targets.';
      $('.sg-data').hidden = false;
      $('.sg-data').onclick = () =>
        api.download(
          'backoff.v2.csv',
          [
            'backoff_dB,evm_pct,observed_ber,ber_upper95,errors,bits,within_limits',
            ...rows.map((r) => [r.backoff, r.evm, r.ber, r.berUpper95, r.errors, r.bits, r.ok].join(',')),
          ].join('\n'),
          'text/csv',
        );
      if (first) {
        $('.sg-apply').hidden = false;
        $('.sg-apply').onclick = () => {
          loadConfig({ ...config, backoff: first.backoff });
          saveSettings();
          showStage(1);
          run();
        };
      }
    };
    task.postMessage({
      config,
      inputs: { path: experiment.path, ...inputs(experiment.path) },
      requirements: api.get('hardware').requirements ?? { evmPct: 5, ber: 0.0001 },
    });
  };
  function run({ path = experiment.path, files, snrs, pinFiles } = {}) {
    resetSweep();
    stop();
    if (!configure()) return;
    if (path?.kind === 'capture') {
      files ??= selectedFiles;
      if (!files) {
        $('.sg-load').closest('details').open = true;
        return fail('Reattach the RX capture with SHA-256 ' + path.sha256 + ' or choose Use baseband.');
      }
    }
    const attached = path ? inputs(path) : {};
    const pin = experiment.pinned;
    let reference;
    if (pin && !pinned) {
      if (pin.path.kind === 'capture' && pin.path.sha256 === path?.sha256) pinFiles ??= files;
      reference = { ...pin, files: pinFiles };
    }
    alert.hidden = true;
    go.textContent = $('.sg-mobile-run').textContent = 'Cancel';
    host.setAttribute('aria-busy', true);
    for (const b of all('.sg-options button, .sg-pin')) b.disabled = true;
    api.status('Simulating…');
    try {
      const task = new Worker(new URL('./signal-worker.mjs', import.meta.url), { type: 'module' });
      worker = task;
      task.onmessage = ({ data }) => {
        if (disposed || task !== worker) return;
        if (data.progress) {
          api.status('Sweep ' + data.progress);
          return;
        }
        stop();
        if (data.error) {
          fail(data.error);
          return;
        }
        result = { ...data.result, number: ++runNumber };
        selectedFiles = files;
        runSnapshot = { engine: result.engine, config: result.config, path: result.path, ...attached };
        if (snrs) runSnapshot.snrs = snrs;
        // A failed path selection must never replace a previously working project.
        const changed =
          JSON.stringify([experiment.path, experiment.snrs]) !== JSON.stringify([result.path, snrs]);
        experiment.path = result.path;
        if (snrs) experiment.snrs = snrs;
        else delete experiment.snrs;
        if (changed) api.saveExperiment(config, experiment);
        if (data.pinned) pinned = data.pinned;
        $('.sg-pin-issue').hidden = !data.pinError;
        if (data.pinError) {
          $('.sg-pin-issue p').textContent = 'Pinned run unavailable. ' + data.pinError;
          $('.sg-pin-load').hidden = pin.path.kind !== 'capture';
        }
        pathControls();
        if (result.sweep) chartSlots[1].selector.value = 'sweep';
        dirty = false;
        render();
        api.status('Ready');
        if (matchMedia('(max-width:860px)').matches && window.scrollY > 380)
          $('.sg-results').scrollIntoView({ block: 'start' });
      };
      task.onerror = (e) => {
        if (disposed || task !== worker) return;
        stop();
        fail(e.message || 'The OFDM worker could not start. Serve FluxBench over HTTP.');
      };
      task.postMessage({ config, path, ...attached, files, snrs, pinned: reference });
    } catch (e) {
      stop();
      fail(e.message);
    }
  }
  $('.sg-mobile-run').onclick = () => go.click();
  go.onclick = () => {
    if (worker) {
      stop();
      api.status('Cancelled');
    } else run();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    run();
  };
  form.oninput = () => {
    if (worker) stop();
    dirty = true;
    api.status('Settings changed');
    if (result && !note.textContent.startsWith('Settings changed'))
      note.textContent = 'Settings changed · showing ' + note.textContent;
  };
  form.onchange = (e) => {
    resetSweep();
    const { name, value } = e.target;
    if (!e.target.checkValidity()) return;
    config[name] =
      typeof defaults[name] === 'number'
        ? Number(value) * (name === 'sampleRate' ? 1e6 : 1)
        : typeof defaults[name] === 'boolean'
          ? value === 'true'
          : value;
    preset.value = '';
    showStage(active);
    saveSettings();
  };
  preset.onchange = () => {
    loadConfig({ ...defaults, ...presets[preset.value] });
    dirty = true;
    saveSettings();
    render();
    run();
  };
  $('.sg-lab').ontoggle = () => {
    if (!$('.sg-lab').open) return;
    const select = $('.sg-point');
    select.replaceChildren();
    const hint = $('.sg-lab-hint');
    try {
      const { nodes } = fromLab(api.lab(), config.sampleRate);
      for (const node of nodes) select.add(new Option(node.label, node.probe));
      if (nodes.some((n) => n.probe === experiment.path.probe)) select.value = experiment.path.probe;
      else select.selectedIndex = nodes.length - 1;
      hint.textContent = api.lab().name;
    } catch {
      hint.textContent = 'In Lab, open Project → Load RF spectrum probe or wire a USRP TX.';
    }
    select.hidden = $('.sg-path').hidden = !select.options.length;
  };
  $('.sg-path').onclick = () => run({ path: { kind: 'lab', probe: $('.sg-point').value } });
  $('.sg-s21').onclick = () => run({ path: { kind: 'network' } });
  $('.sg-bypass').onclick = () => run({ path: { kind: 'baseband' } });
  const upload = $('input[type=file]');
  function pickCapture(reference) {
    upload.onchange = () => {
      const files = Array.from(upload.files);
      upload.value = '';
      if (!files.length) return;
      if (reference) run({ pinFiles: files, snrs: experiment.snrs });
      else run({ files, path: experiment.path.kind === 'capture' ? experiment.path : null });
    };
    upload.click();
  }
  $('.sg-load').onclick = () => pickCapture(false);
  $('.sg-pin-load').onclick = () => pickCapture(true);
  $('.sg-ber-unit').onchange = e => {
    const next = e.target.value, samples = samplesPerSymbol(config);
    for (const field of all('.sg-range input').slice(0,2)) {
      if(Number.isFinite(field.valueAsNumber))
        field.value=+(displaySnr(internalSnr(field.valueAsNumber,config.modulation,berUnit,samples),config.modulation,next,samples).toFixed(10));
    }
    berUnit=next;
    chartSlots.forEach(slot=>slot.render());
  };
  $('.sg-sweep').onclick = () => {
    let [start,end,step] = all('.sg-range input').map(f=>f.valueAsNumber);
    start=internalSnr(start,config.modulation,berUnit,samplesPerSymbol(config));
    end=internalSnr(end,config.modulation,berUnit,samplesPerSymbol(config));
    const length = Math.floor((end - start) / step + 1e-8) + 1;
    if (config.channel === 'ideal') return fail('Choose a noisy channel for the SNR sweep.');
    if (
      !Number.isFinite(length) ||
      start < limits.snr[0] ||
      end > limits.snr[1] ||
      step <= 0 ||
      length < 2 ||
      length > 128
    )
      return fail('Choose 2–128 increasing SNR values within −30 to 180 dB Es/N0.');
    run({ snrs: Array.from({ length }, (_, i) => +(start + i * step).toFixed(10)) });
  };
  const resize = new ResizeObserver(() => chartSlots.forEach((s) => s.render()));
  for (const slot of chartSlots) resize.observe(slot.canvas);
  const theme = new MutationObserver(render);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-theme', 'style'],
  });
  $('.sg-results').hidden = true;
  loadConfig(api.read() || {});
  if (experiment.snrs) {
    const snrs = experiment.snrs;
    const values = [snrs[0], snrs.at(-1), +(snrs[1] - snrs[0]).toFixed(10)];
    all('.sg-range input').forEach((input, i) => {
      input.value = values[i];
    });
  }
  run({ snrs: experiment.snrs });
  return () => {
    disposed = true;
    optimizer?.terminate();
    stop();
    resize.disconnect();
    theme.disconnect();
    actions.remove();
  };
}
