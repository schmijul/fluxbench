import { defaults, checkModel } from './receiver-core.mjs';
import { defaults as ofdm } from './ofdm.mjs';
import { fileButton } from './file-button.mjs';
import { readCapture } from './stream-files.mjs';
export { defaults };

function scatter(canvas, points, span) {
  const ctx = canvas.getContext('2d'),
    style = getComputedStyle(canvas);
  const mid = canvas.width / 2;
  ctx.clearRect(0, 0, 2 * mid, 2 * mid);
  ctx.strokeStyle = style.getPropertyValue('--line');
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const d = (i * mid) / 4;
    ctx.moveTo(d, 0);
    ctx.lineTo(d, 2 * mid);
    ctx.moveTo(0, d);
    ctx.lineTo(2 * mid, d);
  }
  ctx.stroke();
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = style.getPropertyValue('--accent');
  for (const [a, b] of points) {
    ctx.beginPath();
    ctx.arc(mid + (a * mid) / span, mid - (b * mid) / span, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
const fmt = (x) => Number(x.toPrecision(4)).toString();
export function mount(root, api) {
  const settings = { ...defaults, ...api.read() };
  const signal = api.get('signal');
  root.className = 'rx-lab split';
  root.innerHTML = `<section class="card stack">
    <div class="rx-plots">${['Standard receiver', 'Neural equalizer']
      .map(
        (name, i) => `<article>
    <h3>${name}</h3><div class="rx-score"></div>
    <canvas width="680" height="680" aria-label="${name} constellation"></canvas>
    <div class="muted rx-bits"></div></article>`,
      )
      .join('')}</div>
    <p class="muted rx-note" role="status"></p><p class="error" role="alert" hidden></p>
  </section>
  <aside class="card stack">
  <h2>Experiment</h2>
  <form class="stack">
    <label class="field">Training source<select name="source"><option value="example">I/Q imbalance</option><option value="project">Current OFDM settings</option></select></label>
    <label class="field">Epochs<input name="epochs" type="number" min="1" max="60" required></label>
    <label class="field">Test seed<input name="testSeed" type="number" min="1" max="4294967295" required></label>
    <p class="muted rx-source"></p>
    <button class="primary" type="submit">Train &amp; compare</button>
  </form>
  <details><summary>Test a model or capture</summary><div class="stack">
    <p class="muted">Load saved weights or keep the last trained model. Use an uncoded test frame with the selected test seed.</p>
    <label class="field">Weights · JSON<input type="file" accept=".json" class="rx-load"></label>
    <label class="field">Test frame · optional<input type="file" class="rx-iq" multiple></label>
    <button class="rx-test">Test without training</button>
    <p class="muted">Use CF32, SC16 or a SigMF pair. Training always uses a simulated frame.</p>
  </div></details>
  </aside>`;
  api.actions.innerHTML = '<button disabled>Export model</button>';
  const download = api.actions.firstChild;
  const $ = (s) => root.querySelector(s),
    form = $('form'),
    note = $('.rx-note'),
    error = $('[role=alert]');
  fileButton($('.rx-load'));
  fileButton($('.rx-iq'));
  let job,
    model,
    result,
    revision = 0;
  function describe() {
    $('.rx-source').textContent =
      form.elements.source.value === 'example'
        ? '64-QAM · 30 dB SNR · 2.5 dB gain mismatch · 9° phase error. Training seed 42.'
        : 'Training seed ' +
          (signal.seed ?? ofdm.seed) +
          '. Use uncoded frames of up to 8,192 FFT bins in the OFDM lab.';
  }
  for (const key of Object.keys(defaults)) form.elements[key].value = settings[key];
  describe();
  function stop() {
    revision++;
    job?.terminate();
    job = null;
    root.setAttribute('aria-busy', 'false');
    form.querySelector('button').textContent = 'Train & compare';
    $('.rx-test').disabled = false;
  }
  function fail(e) {
    stop();
    error.textContent = e.message;
    error.hidden = false;
    note.textContent = result ? 'Showing previous results.' : '';
    api.status('Check experiment');
  }
  function draw() {
    if (!result) return;
    const span =
      Math.max(1.5, ...result.before.flat().map(Math.abs), ...result.after.flat().map(Math.abs)) * 1.05;
    root.querySelectorAll('article').forEach((el, i) => {
      const m = i ? result.corrected : result.baseline;
      el.querySelector('.rx-score').textContent = fmt(m.evm) + '% EVM';
      el.querySelector('.rx-bits').textContent = fmt(m.ber) + ' BER · ' + m.errors + ' / ' + m.bits + ' bits';
      scatter(el.querySelector('canvas'), i ? result.after : result.before, span);
    });
  }
  async function run(test) {
    if (!form.reportValidity()) return;
    if (job) {
      stop();
      note.textContent = 'Cancelled';
      api.status('Cancelled');
      return;
    }
    const task = ++revision;
    error.hidden = true;
    root.setAttribute('aria-busy', 'true');
    form.querySelector('button').textContent = 'Cancel';
    $('.rx-test').disabled = true;
    try {
      const file = $('.rx-load').files[0];
      if (test && file?.size > 32000) throw Error('Model JSON exceeds 32 kB.');
      const saved = test ? checkModel(file ? JSON.parse(await file.text()) : model) : null;
      const files = Array.from($('.rx-iq').files);
      const capture = test && files.length ? await readCapture(files, 65536) : null;
      if (task !== revision) return;
      const rate = (settings.source === 'project' ? signal.sampleRate : null) ?? ofdm.sampleRate;
      if (capture?.sampleRate && capture.sampleRate !== rate)
        throw Error('Capture sample rate differs from the experiment.');
      job = new Worker(new URL('./receiver-worker.mjs', import.meta.url), { type: 'module' });
      job.onerror = (e) => fail(Error(e.message || 'Receiver worker failed.'));
      job.onmessage = ({ data }) => {
        if (task !== revision) return;
        if (data.error) return fail(Error(data.error));
        if (data.epoch) {
          note.textContent = 'Epoch ' + data.epoch + ' · ' + fmt(data.evm) + '% training EVM';
          return;
        }
        result = data.result;
        model = result.model;
        download.disabled = false;
        draw();
        note.textContent =
          (capture ? 'Recorded' : 'Simulated') +
          ' test frame · seed ' +
          result.testSeed +
          ' · trained on seed ' +
          result.trainSeed +
          ' · ' +
          result.before.length +
          ' data points · same I/Q scale';
        api.status('Comparison ready');
        stop();
      };
      job.postMessage({ settings, signal, model: saved, capture: capture?.samples });
    } catch (e) {
      if (task === revision) fail(e);
    }
  }
  form.onchange = () => {
    stop();
    for (const key of Object.keys(defaults)) {
      const field = form.elements[key];
      settings[key] = field.type === 'number' ? field.valueAsNumber : field.value;
    }
    describe();
    if (form.checkValidity()) api.save(settings);
    note.textContent = 'Settings changed. Run again to update the comparison.';
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    run(false);
  };
  $('.rx-test').onclick = () => run(true);
  download.onclick = () =>
    api.download('fluxbench-equalizer.json', JSON.stringify(model, null, 2), 'application/json');
  const observer = new MutationObserver(draw);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  run(false);
  return () => {
    stop();
    observer.disconnect();
  };
}
