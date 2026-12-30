import { plot, db, frequency } from './stream-plot.mjs';
import { dbm } from './stream-core.mjs';
import { encodeCapture, openCapture } from './stream-files.mjs';

export const defaults = {
  input: 'tone',
  fs: 1e6,
  f1: 25000,
  f2: 220000,
  route: 'filter',
  width: 200000,
  gain: 0,
  echo: -6,
  phase: 0,
  delay: 5,
  outputRate: 0,
  cal: '',
  size: 2048,
  window: 'hann',
  view: 'Spectrum',
  compare: true,
  stepFirst: false,
  trigger: false,
  threshold: 0,
  probe: '',
};
function settings(raw) {
  const c = { ...defaults };
  for (const key of Object.keys(defaults)) {
    const value = raw?.[key];
    if (typeof value !== typeof defaults[key]) continue;
    if (typeof value === 'number' && !Number.isFinite(value)) continue;
    if (typeof value === 'string' && value.length > 60) continue;
    c[key] = value;
  }
  const options = {
    input: ['tone', 'tx', 'rx', 'capture'],
    route: ['filter', 'lab', 'echo', 'bypass'],
    view: ['Spectrum', 'I/Q', 'Time', 'Waterfall'],
    window: ['hann', 'rect'],
    size: [64, 128, 256, 512, 1024, 2048, 4096, 8192],
  };
  for (const [k, allowed] of Object.entries(options)) if (!allowed.includes(c[k])) c[k] = defaults[k];
  if (!Number.isFinite(Number(c.cal)) || Number(c.cal) < -300 || Number(c.cal) > 150) c.cal = '';
  return c;
}
const field = (key, label, min, max, step = 'any') =>
  '<label class="field">' +
  label +
  '<input type="number" name="' +
  key +
  '" min="' +
  min +
  '" max="' +
  max +
  '" step="' +
  step +
  '"></label>';
const html = `
<section class="iq-explorer split">
  <div class="stack iq-view">
    <article class="card stack">
      <div class="iq-line">
        <span class="iq-title">Probe position</span>
        <span data-id="rate" class="iq-hint"></span>
      </div>
      <div data-id="path" class="iq-path"></div>
      <div data-id="warning" class="iq-hint" hidden></div>
      <div class="iq-line">
        <div class="row" data-id="views">
          <button>Spectrum</button><button>Time</button><button>I/Q</button><button>Waterfall</button>
        </div>
        <div class="row">
          <select aria-label="Window length" name="size">
            ${[64, 128, 256, 512, 1024, 2048, 4096, 8192].map((n) => '<option value="' + n + '">' + n + ' pts</option>').join('')}
          </select>
          <select aria-label="Window function" name="window">
            <option value="hann">Hann</option><option value="rect">Rectangular</option>
          </select>
        </div>
      </div>
      <div class="iq-plot">
        <canvas aria-label="Signal plot" tabindex="0"></canvas>
        <div data-id="empty" class="iq-empty" hidden>
          <div class="stack">
            <p data-id="reason"></p>
            <div class="row"><button data-id="bypass">Bypass Lab wiring</button>
              <button data-id="attach">Choose recording</button>
              <button data-id="demo">Run demo</button></div>
          </div>
        </div>
        <div class="row iq-hint">
          <span class="iq-label" data-id="legend"></span>
          <span class="iq-label iq-ref" data-id="second"></span>
          <output class="iq-readout" data-id="readout"></output>
        </div>
      </div>
      <div class="iq-metrics">
        <div><span>Mean power</span><strong data-id="power">—</strong></div>
        <div><span>Peak / mean</span><strong data-id="papr">—</strong></div>
        <div><span data-id="peakLabel">Peak bin</span><strong data-id="peak">—</strong></div>
        <div><span>Pairs processed</span><strong data-id="count">—</strong></div>
      </div>
    </article>
    <div class="card row iq-transport">
      <button data-id="play" class="primary">Pause</button>
      <button data-id="step">Step</button>
      <progress aria-label="Capture replay"></progress>
      <span data-id="elapsed" class="iq-hint"></span>
      <button data-id="stop">Stop</button>
    </div>
    <div class="iq-hint" data-id="notice" role="status"></div>
    <details class="card">
      <summary>Export probe history</summary>
      <div class="row" data-id="exports">
        <button>CF32</button><button>SC16</button><button>CSV</button>
        <button>SigMF data</button><button>SigMF metadata</button>
      </div>
      <p class="iq-hint">Up to the last 8,192 I/Q pairs, before windowing. Probe exports are new recordings, not copies of source metadata. Pause replay to export the same interval across formats.</p>
      <div data-id="originalExports" hidden>
        <p class="iq-hint">Download the original unmodified SigMF pair, including all source metadata and annotations.</p>
        <div class="row"><button data-id="originalData">Original SigMF data</button><button data-id="originalMeta">Original SigMF metadata</button></div>
      </div>
    </details>
  </div>
  <aside class="card stack iq-source">
    <h2>Source</h2>
    <label class="field">Waveform
      <select name="input">
        <option value="tone">Dual tone</option>
        <option value="tx">OFDM lab · TX</option>
        <option value="rx">OFDM lab · RX</option>
        <option value="capture">Local recording</option>
      </select>
    </label>
    <div data-id="tone" class="iq-pair">
      ${field('f1', 'Tone A · Hz', -5e8, 5e8)}${field('f2', 'Tone B · Hz', -5e8, 5e8)}
    </div>
    <div data-id="files" class="stack">
      <button data-id="choose">Choose recording</button>
      <input type="file" multiple hidden accept=".cf32,.sc16,.ci16,.npy,.csv,.sigmf-data,.sigmf-meta">
      <span class="iq-hint" data-id="fileName"></span>
      <span class="iq-hint">Little-endian SC16, CF32, NumPy, normalized I,Q CSV or both SigMF files. Select again after leaving this page.</span>
    </div>
    <span class="iq-hint" data-id="ofdm">Uses generated frames from the saved <a href="#signal">OFDM lab</a> settings, without external recordings or network attachments.</span>
    ${field('fs', 'Sample rate · S/s', 1, 1e9)}
    <label class="field">Signal path
      <select name="route">
        <option value="filter">Low-pass + gain</option>
        <option value="echo">Direct + echo</option>
        <option value="lab">Workbench RF wiring</option>
        <option value="bypass">Bypass</option>
      </select>
    </label>
    <div data-id="filter" class="stack">
      ${field('width', 'Full passband · Hz', 0.01, 1e10)}
      ${field('gain', 'Output gain · dB', -200, 120)}
      <span class="iq-hint">65-tap Hamming FIR, 32-sample group delay. Full-band settings bypass filtering.</span>
    </div>
    <div data-id="echo" class="stack">
      ${field('delay', 'Echo delay · samples', 0, 262144, 1)}
      <div class="iq-pair">${field('echo', 'Gain · dB', -200, 120)}${field('phase', 'Phase · °', -360, 360)}</div>
    </div>
    <span data-id="lab" class="iq-hint">Uses the Lab RF graph at rest. Every active TX replays the same source. Cable attenuation, sampled filters, linear gains, splitter loss and free-space gain with integer delay. No cable delay or reflections.</span>
    <details>
      <summary>Acquisition</summary>
      <div class="stack">
        <label><input type="checkbox" name="compare"> Overlay input spectrum</label>
        <label><input type="checkbox" name="stepFirst"> Pause after first block</label>
        <label><input type="checkbox" name="trigger"> Time trace · rising I trigger</label>
        <div data-id="threshold">${field('threshold', 'I threshold · FS', -1e6, 1e6)}</div>
        ${field('cal', '0 dBFS reference · dBm', -300, 150)}
        <span class="iq-hint">Optional. Enter power for a unit complex sinusoid at the reference load. Uses one fixed reference across all probes.</span>
        <div data-id="resampling">
          ${field('outputRate', 'Output rate · S/s', 0, 1e9)}
          <span class="iq-hint">0 keeps the input rate. Linear interpolation with low-pass before decimation. Range 1/32× to 8×.</span>
        </div>
      </div>
    </details>
  </aside>
</section>`;

export function mount(root, api) {
  root.innerHTML = html;
  const $ = (q) => root.querySelector(q),
    el = (k) => $('[data-id="' + k + '"]'),
    input = (k) => $('[name="' + k + '"]');
  const file = $('input[type=file]'),
    canvas = $('canvas'),
    progress = $('progress');
  const c = settings(api.read());
  let worker = null,
    reading = null,
    files = null,
    cursor = null,
    cleanup = false,
    raf = 0,
    count = 0,
    stopped = true;
  const notice = (msg, bad = false) => {
    el('notice').classList.toggle('iq-bad', bad);
    el('notice').textContent = msg;
  };
  function initialize() {
    for (const k of Object.keys(defaults)) {
      const control = input(k);
      if (!control) continue;
      if (control.type === 'checkbox') control.checked = c[k];
      else control.value = c[k];
      control.addEventListener('change', () => {
        if (
          control.type === 'number' &&
          (!control.checkValidity() || (control.value === '' && k !== 'cal'))
        ) {
          control.reportValidity();
          control.value = c[k];
          return;
        }
        c[k] =
          control.type === 'checkbox'
            ? control.checked
            : typeof defaults[k] === 'number'
              ? Number(control.value)
              : control.value;
        if (!['size', 'window', 'cal', 'compare', 'trigger', 'threshold'].includes(k)) c.probe = '';
        api.save({ ...c });
        controls();
        if (['size', 'window', 'cal', 'compare', 'trigger', 'threshold'].includes(k)) draw();
        else run();
      });
    }
    input('cal').placeholder = 'Uncalibrated';
    for (const button of el('views').children)
      button.onclick = () => {
        c.view = button.textContent;
        cursor = null;
        controls();
        api.save({ ...c });
        draw();
      };
  }
  function controls() {
    for (const button of el('views').children)
      button.setAttribute('aria-pressed', String(button.textContent === c.view));
    input('window').hidden = !['Spectrum', 'Waterfall'].includes(c.view);
    el('threshold').hidden = !c.trigger;
    input('size').hidden = c.view === 'Waterfall';
    for (const k of ['filter', 'lab', 'echo']) el(k).hidden = c.route !== k;
    el('resampling').hidden = c.route === 'lab';
    el('files').hidden = c.input !== 'capture';
    el('originalExports').hidden = c.input !== 'capture' || !files?.some(f => f.name.endsWith('.sigmf-meta'));
    el('tone').hidden = c.input !== 'tone';
    el('ofdm').hidden = ['tone', 'capture'].includes(c.input);
    input('fs').parentNode.hidden = !el('ofdm').hidden;
    el('peakLabel').textContent =
      c.view === 'Time'
        ? 'Last sample'
        : c.view === 'I/Q'
          ? 'Peak level'
          : c.view === 'Waterfall'
            ? 'Time span'
            : 'Peak bin';
  }
  function draw() {
    const view = plot(canvas, reading, c, cursor);
    for (const k of ['legend', 'second', 'readout', 'peak']) el(k).textContent = view[k] || '';
    el('second').hidden = !view.second;
    el('legend').hidden = !view.legend;
    if (!reading) return;
    const r = reading.reading;
    const calibrated = dbm(r.power, c.cal === '' ? null : Number(c.cal));
    el('power').textContent = calibrated === null ? db(r.power) + ' dBFS' : db(calibrated) + ' dBm';
    el('papr').textContent = Number.isFinite(r.power) ? db(r.peak - r.power) + ' dB' : '—';
    el('count').textContent = r.count.toLocaleString('en-US');
    el('rate').textContent = frequency(r.rate).replace('Hz', 'S/s');
  }
  function schedule() {
    if (!raf)
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!cleanup) draw();
      });
  }
  function finish(msg, bad = false) {
    worker?.terminate();
    worker = null;
    stopped = true;
    el('play').textContent = 'Replay';
    el('play').disabled = false;
    el('step').disabled = true;
    el('stop').disabled = true;
    for (const button of el('path').querySelectorAll('button')) button.disabled = true;
    if (!reading) {
      el('empty').hidden = false;
      el('reason').textContent = msg;
      el('bypass').hidden = c.route !== 'lab';
      el('attach').hidden = c.input !== 'capture';
      progress.value = 0;
    }
    notice(msg, bad);
    api.status(bad ? 'Check source' : 'Stopped');
  }
  function paintPath({ nodes, probe }) {
    el('path').replaceChildren();
    for (const n of nodes) {
      const button = document.createElement('button');
      button.textContent = n.label;
      button.dataset.node = n.id;
      button.setAttribute('aria-pressed', String(n.id === probe));
      const names = (n.inputs || []).map((id) => nodes.find((p) => p.id === id).label);
      if (names.length) {
        button.title = 'From ' + names.join(' + ');
        const arrow = document.createElement('b');
        arrow.textContent = n.inputs[0] === nodes[nodes.indexOf(n) - 1]?.id ? '→' : '↳';
        el('path').append(arrow);
      }
      button.onclick = () => {
        if (!worker) return;
        for (const b of el('path').querySelectorAll('button'))
          b.setAttribute('aria-pressed', String(button === b));
        c.probe = n.id;
        api.save({ ...c });
        worker.postMessage({ type: 'probe', id: c.probe });
      };
      el('path').append(button);
    }
  }
  function run() {
    worker?.terminate();
    worker = null;
    reading = null;
    cursor = null;
    for (const k of ['power', 'papr', 'count', 'peak', 'rate', 'elapsed']) el(k).textContent = '—';
    progress.removeAttribute('value');
    el('path').replaceChildren();
    el('warning').hidden = true;
    draw();
    el('empty').hidden = true;
    input('fs').disabled = false;
    input('fs').value = c.fs;
    if (c.input === 'capture' && !files?.length) {
      finish('Select your recording to analyze it locally.');
      el('play').disabled = true;
      progress.value = 0;
      return;
    }
    stopped = false;
    notice('Preparing samples…');
    api.status('Processing');
    el('play').textContent = 'Pause';
    el('play').disabled = true;
    el('step').disabled = true;
    el('stop').disabled = false;
    worker = new Worker(new URL('./stream-worker.mjs', import.meta.url), { type: 'module' });
    worker.onerror = (e) => finish(e.message || 'The capture worker could not start.', true);
    worker.onmessage = ({ data }) => {
      if (data.type === 'error') {
        finish(data.message, true);
        return;
      }
      if (data.type === 'route') {
        count = data.count;
        if (count) progress.max = count;
        el('fileName').textContent = data.name;
        if (c.input === 'capture' && data.fs !== c.fs) {
          input('fs').value = data.fs;
          input('fs').disabled = true;
        }
        el('play').disabled = false;
        paintPath(data);
        el('warning').textContent = data.warnings.join(' ');
        el('warning').hidden = !data.warnings.length;
        return;
      }
      if (data.type !== 'reading') return;
      reading = data;
      const { ended, running, processed } = data;
      if (count) progress.value = processed;
      else if (ended) {
        progress.max = processed;
        progress.value = processed;
      }
      el('play').textContent = ended ? 'Replay' : running ? 'Pause' : 'Resume';
      el('stop').disabled = ended;
      el('step').disabled = ended || running;
      el('elapsed').textContent = ((processed / data.source.rate) * 1000).toFixed(2) + ' ms';
      api.status(ended ? 'Complete' : running ? 'Processing' : 'Paused');
      notice(
        'Power and peak ratio cover the entire run so far. Traces use recent samples. Frequencies are baseband offsets.',
      );
      schedule();
    };
    worker.postMessage({
      type: 'start',
      c,
      files: c.input === 'capture' ? files : null,
      lab: c.route === 'lab' ? api.lab() : null,
      signal: api.get('signal'),
    });
  }
  el('play').onclick = () => {
    if (stopped || reading?.ended) run();
    else worker?.postMessage({ type: reading?.running === false ? 'resume' : 'pause' });
  };
  el('stop').onclick = () => finish('Stopped. Replay starts from the first sample.');
  el('step').onclick = () => worker?.postMessage({ type: 'step' });
  el('choose').onclick = el('attach').onclick = () => file.click();
  el('bypass').onclick = () => {
    input('route').value = 'bypass';
    input('route').dispatchEvent(new Event('change'));
  };
  el('demo').onclick = () => {
    Object.assign(c, defaults);
    for (const [k, v] of Object.entries(c)) {
      const control = input(k);
      if (!control) continue;
      if (control.type === 'checkbox') control.checked = v;
      else control.value = v;
    }
    api.save({ ...c });
    controls();
    run();
  };
  file.onchange = () => {
    if (!file.files.length) return;
    files = Array.from(file.files);
    file.value = '';
    el('fileName').textContent = files.map((f) => f.name).join(' + ');
    controls();
    run();
  };
  canvas.onpointermove = (e) => {
    cursor = e.offsetX;
    schedule();
  };
  canvas.onpointerleave = () => {
    cursor = null;
    schedule();
  };
  canvas.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    cursor = Math.max(
      48,
      Math.min(
        canvas.clientWidth - 10,
        (cursor ?? canvas.clientWidth / 2) + (e.key === 'ArrowRight' ? 1 : -1) * 10,
      ),
    );
    schedule();
  };
  for (const [i, format] of ['cf32', 'sc16', 'csv', 'sigmf-data', 'sigmf-meta'].entries()) {
    el('exports').children[i].onclick = () => {
      try {
        if (!reading?.reading.samples.length) throw Error('Run a capture first.');
        const bytes = encodeCapture(reading.reading.samples, format, reading.reading.rate);
        api.download('probe.' + format, bytes, format === 'csv' ? 'text/csv' : 'application/octet-stream');
        notice('Exported ' + reading.reading.samples.length / 2 + ' most recent I/Q pairs.');
      } catch (error) {
        notice(error.message, true);
      }
    };
  }
  for (const [id, key] of [['originalData','data'],['originalMeta','meta']]) {
    el(id).onclick = async () => {
      const selected = files;
      try {
        const source = await openCapture(selected ?? []);
        // Re-selecting recordings during validation must never export an older one.
        if (cleanup || selected !== files || c.input !== 'capture') return;
        const original = source.originalSigmf?.[key];
        if (!original) throw Error('Select a matching SigMF pair first.');
        api.download(original.name, original, 'application/octet-stream');
        notice('Exported original file unchanged: ' + original.name);
      } catch (error) {
        if (!cleanup && selected === files) notice(error.message,true);
      }
    };
  }
  const obs = new ResizeObserver(schedule);
  obs.observe(canvas);
  const theme = new MutationObserver(schedule);
  theme.observe(document.documentElement, { attributes: true });
  initialize();
  controls();
  run();
  return () => {
    cleanup = true;
    worker?.terminate();
    obs.disconnect();
    theme.disconnect();
    cancelAnimationFrame(raf);
  };
}
