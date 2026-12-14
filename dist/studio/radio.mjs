import { isLink } from './radio-link.mjs';
import { mountSession } from './radio-session.mjs';
import { defaults } from './radio-core.mjs';
import { rates, wlanReference } from './radio-wlan.mjs';
import { readCapture, encodeCapture } from './stream-files.mjs';

export { defaults };
const number = (key, title, min, max, step = 1) =>
  `<label class="field">${title}<input type="number" name="${key}" min="${min}" max="${max}" step="${step}" required></label>`;
const check = (key, title) => `<label class="row"><input type="checkbox" name="${key}">${title}</label>`;
const power = (n) => Number(n.toPrecision(4));
function scatter(ctx, w, h, measurement, nr, colors) {
  const { accent, good, line, muted } = colors,
    side = Math.min(w - 42, h - 32);
  const scale = side / 3.2;
  const x = (v) => w / 2 + v * scale,
    y = (v) => h / 2 - v * scale;
  ctx.fillStyle = muted;
  for (const v of [-1, 0, 1]) {
    ctx.strokeStyle = v === 0 ? muted : line;
    ctx.beginPath();
    ctx.moveTo(x(v), y(-1.6));
    ctx.lineTo(x(v), y(1.6));
    ctx.moveTo(x(-1.6), y(v));
    ctx.lineTo(x(1.6), y(v));
    ctx.stroke();
    if (v) {
      ctx.fillText(v, x(v), y(-1.6) + 14);
      ctx.fillText(v, x(-1.6) - 12, y(v) + 3);
    }
  }
  ctx.fillText('I', x(1.6) + 12, y(0) + 3);
  ctx.fillText('Q', x(0), y(1.6) - 5);
  const ref = wlanReference(
    measurement.modulation === 64 ? 48 : measurement.modulation === 16 ? 24 : nr ? 12 : measurement.rate,
  );
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.6;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x(-1.6), y(1.6), side, side);
  ctx.clip();
  for (const [a, b] of measurement.constellation) {
    ctx.beginPath();
    ctx.arc(x(a), y(b), 2, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = good;
  ctx.lineWidth = 1.5;
  for (const [a, b] of ref) {
    ctx.beginPath();
    ctx.arc(x(a), y(b), 4.5, 0, 2 * Math.PI);
    ctx.stroke();
  }
}
// Nominal allocation for the recovered header, independent of received power.
function allocation(ctx, w, h, m, nr, colors) {
  const colorsByType = [colors.line, colors.accent, colors.good, '#cf9046'];
  const columns = m.prbs ? 14 : nr ? 4 : 3 + Math.min(16, m.symbols),
    rows = m.prbs || (nr ? 60 : 64);
  const left = 34,
    top = 18,
    dx = (w - left - 3) / columns,
    dy = (h - 46) / rows;
  ctx.fillStyle = colors.muted;
  ctx.fillText(m.prbs ? m.prbs - 1 : nr ? '239' : '+31', 15, top + 7);
  ctx.fillText(nr ? '0' : '−32', 15, top + dy * rows);
  for (let j = 0; j < columns; j++) {
    if (nr || j < 4 || (j - 2) % 4 === 0) {
      ctx.fillStyle = colors.muted;
      ctx.fillText(nr ? j : j < 3 ? ['S', 'L', 'H'][j] : j - 2, left + dx * (j + 0.5), h - 9);
    }
    for (let i = 0; i < rows; i++) {
      if (m.prbs) {
        const pilot = j === 2 || j === 11;
        ctx.fillStyle = colorsByType[pilot ? 3 : 1];
        ctx.fillRect(left + j * dx, top + (rows - i - 1) * dy, dx - 1.6, Math.max(1, dy - 0.55));
      } else if (nr) {
        const k = i * 4;
        // Four adjacent subcarriers per row, divided between data and DM-RS.
        const sync = (j === 0 || j === 2) && k >= 56 && k < 183;
        const data = j === 1 || j === 3 || (j === 2 && (k < 48 || k >= 192));
        ctx.fillStyle = colorsByType[sync ? 2 : data ? 1 : 0];
        ctx.fillRect(left + j * dx, top + (rows - i - 1) * dy, dx - 2, dy - 0.65);
        if (data) {
          ctx.fillStyle = colorsByType[3];
          ctx.fillRect(
            left + j * dx + ((dx - 2) * (m.pci % 4)) / 4,
            top + (rows - i - 1) * dy,
            (dx - 2) / 4,
            dy - 0.65,
          );
        }
      } else {
        const k = i - 32;
        const active = k && Math.abs(k) <= 26;
        const type = !active
          ? 0
          : j === 0
            ? k % 4 === 0
              ? 2
              : 0
            : j === 1
              ? 2
              : [7, 21].includes(Math.abs(k))
                ? 3
                : 1;
        ctx.fillStyle = colorsByType[type];
        ctx.fillRect(left + j * dx, top + (rows - i - 1) * dy, dx - 1.3, dy - 0.6);
      }
    }
  }
}
function draw(canvas, fn, measurement, nr) {
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 3);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d'),
    style = getComputedStyle(canvas);
  ctx.scale(scale, scale);
  ctx.font = '11px system-ui';
  ctx.textAlign = 'center';
  const colors = Object.fromEntries(
    ['accent', 'good', 'line', 'muted'].map((key) => [key, style.getPropertyValue('--' + key)]),
  );
  fn(ctx, w, h, measurement, nr, colors);
}
export function mount(root, api) {
  let dispose;
  function changeView() {
    dispose?.();
    api.actions.replaceChildren();
    if (api.read().mode === 'sa') {
      dispose = mountSession(root, api, () => {
        const saved = api.read();
        const previous = saved.frameMode;
        api.save({ ...saved, mode: previous === 'nr' || isLink(previous) ? previous : 'wlan' });
        changeView();
      });
    } else dispose = mountFrames(root, api, changeView);
  }
  changeView();
  return () => dispose?.();
}
function mountFrames(root, api, changeView) {
  root.className = 'rd split';
  root.innerHTML = `
 <section class="stack">
   <div class="card rd-result stack">
    <div class="row rd-heading"><h2 class="rd-verdict" role="status">Decoding…</h2><span class="rd-meta muted"></span></div>
    <div class="rd-metrics"></div>
    <div class="rd-message"></div>
   </div>
   <div class="rd-charts">
     <div class="card"><h3>Equalized constellation</h3><canvas aria-label="Received I/Q points and reference symbols"></canvas>
      <p class="rd-key muted"><span>Received</span><span>Reference</span></p>
     </div>
     <div class="card"><h3>Resource map</h3><canvas aria-label="Nominal allocation by OFDM symbol and subcarrier"></canvas>
      <p class="rd-key muted"><span>Data</span><span>Training</span><span>Pilots</span></p>
     </div>
   </div>
   <p class="rd-description muted"></p>
   <div class="row"><span class="rd-source muted"></span>
     <select class="rd-output" aria-label="Export samples"><option value="rx">RX samples</option><option value="tx">TX samples</option></select>
     <button class="rd-save" disabled>Save CF32</button>
     <button class="rd-bytes" hidden>Save payload</button>
   </div>
 </section>
 <aside class="card stack">
   <label class="field">Waveform<select id="rd-mode" name="mode">
     <option value="wlan">802.11a · 20 MHz</option><option value="nr">5G NR · SS/PBCH</option>
     <option value="nr-pdsch">5G NR · PDSCH</option><option value="nr-pusch">5G NR · PUSCH</option>
     <option value="sa">5G session</option>
   </select></label>
   <form class="stack">
    <fieldset class="rd-wlan stack">
      <label class="field">Data rate<select name="rate">${rates.map((r) => `<option value="${r}">${r} Mb/s</option>`).join('')}</select></label>
      <label class="field">Test payload<textarea name="message" rows="2" maxlength="4091"></textarea></label>
    </fieldset>
    <fieldset class="rd-cell stack" hidden>
      ${number('pci', 'Physical cell ID', 0, 1007)}
    </fieldset>
    <fieldset class="rd-grant stack" hidden>
      <div class="rd-pair">
        <label class="field">Bandwidth<select name="bandwidth"><option value="5">5 MHz</option><option value="20">20 MHz</option></select></label>
        ${number('mcs', 'MCS', 0, 28)}
      </div>
      <label class="field">Test data · optional<textarea name="data" rows="2" maxlength="10497" placeholder="Seeded binary payload"></textarea></label>
      <details><summary>Known grant</summary><div class="stack">
        <div class="rd-pair">${number('rnti', 'C-RNTI', 1, 65519)}${number('slot', 'Slot', 0, 9)}</div>
        <div class="rd-pair">${number('rv', 'RV', 0, 3)}${number('blocks', 'Blocks', 1, 16)}</div>
        <p class="muted">Full band · 15 kHz spacing · normal prefix. DM-RS in symbols 2 and 11. Test data is zero-padded. Blank input generates a new payload per block.</p>
      </div></details>
    </fieldset>
    <fieldset class="rd-nr stack" hidden>
      <div class="rd-pair">${number('index', 'SSB index', 0, 7)}${number('sfn', 'Frame number', 0, 1023)}</div>
      ${check('secondHalf', 'Second half-frame')}
    </fieldset>
    <div class="rd-pair">${number('snr', 'SNR · dB', -20, 150, 'any')}${number('offset', 'Offset · Hz', -10000000, 10000000, 'any')}</div>
    <details><summary>Channel settings</summary><div class="stack">
      ${number('delay', 'Leading samples', 0, 2048)}
      ${number('seed', 'Noise seed', 1, 4294967295)}
      ${check('echo', 'Add a 4-sample echo')}
    </div></details>
    <button class="primary">Run frame</button>
   </form>
   <button class="rd-return" hidden>Use generated frame</button>
   <p class="rd-hint muted"></p>
   <input type="file" class="rd-pick" accept=".cf32,.sc16,.ci16,.npy,.csv,.sigmf-data,.sigmf-meta" multiple hidden>
 </aside>`;
  const $ = (s) => root.querySelector(s),
    form = $('form'),
    mode = $('#rd-mode');
  const open = document.createElement('button');
  open.textContent = 'Open I/Q…';
  api.actions.append(open);
  const config = { ...defaults },
    saved = api.read();
  for (const key in defaults) {
    const el = $('[name=' + key + ']');
    if (typeof saved[key] === typeof defaults[key]) config[key] = saved[key];
    if (el.type === 'checkbox') el.checked = config[key];
    else el.value = config[key];
  }
  let capture = null,
    result = null,
    task = null,
    turn = 0;
  const shared = () => isLink(mode.value);
  const nr = () => mode.value === 'nr' || shared();
  function options() {
    for (const [op, hidden] of [
      ['.rd-wlan', nr()],
      ['.rd-cell', !nr()],
      ['.rd-grant', !shared()],
      ['.rd-nr', mode.value !== 'nr'],
    ]) {
      $(op).hidden = hidden;
      $(op).disabled = hidden;
    }
    $('.rd-hint').textContent =
      (shared()
        ? (config.bandwidth === 20 ? '30.72' : '7.68') +
          ' MS/s · One full CP-OFDM slot per block. Set the known grant before opening an RX recording.'
        : nr()
          ? '3.84 MS/s · 15 kHz spacing. Center the SS block at DC.'
          : '20 MS/s · Non-HT OFDM. Include the short and long training fields.') +
      ' Place the frame within the first 2,048 samples.';
    $('.rd-description').textContent =
      (shared()
        ? 'Each row represents one PRB. Amber columns carry DM-RS on even tones. Plots and downloads show the first block.'
        : nr()
          ? 'FR1 case A · Eight possible SSB indices. Each row groups four tones.'
          : 'S, L and H mark short training, long training and the header. Up to 16 payload symbols shown.') +
      ' EVM uses the nearest constellation points.';
    form.hidden = !!capture;
    $('.rd-return').hidden = !capture;
  }
  function redraw() {
    if (!result?.measurement) return;
    const [points, grid] = root.querySelectorAll('canvas');
    draw(points, scatter, result.measurement, nr());
    draw(grid, allocation, result.measurement, nr());
  }
  function clear(msg, failed = false) {
    result = null;
    $('.rd-verdict').textContent = msg;
    $('.rd-verdict').dataset.state = failed ? 'fail' : 'waiting';
    $('.rd-save').disabled = true;
    $('.rd-bytes').hidden = true;
    $('.rd-charts').hidden = true;
    for (const key of ['meta', 'source', 'metrics', 'message']) $('.rd-' + key).textContent = '';
    api.status(failed ? 'Check the recording or channel settings.' : msg);
  }
  function blockSummary(s) {
    return (
      s.blockErrors +
      ' / ' +
      s.blocks +
      ' blocks failed · BLER ' +
      power(s.bler) +
      (s.bits
        ? ' · ' +
          s.bitErrors +
          ' / ' +
          s.bits.toLocaleString('en-US') +
          ' decoded bits in error · BER ' +
          power(s.ber)
        : ' · BER unavailable')
    );
  }
  function show(data) {
    const m = data.measurement;
    clear(data.failure || 'Decoded', !!data.failure);
    result = data;
    if (!data.rx) return;
    $('.rd-output').value = 'rx';
    $('.rd-output').lastElementChild.disabled = !data.tx;
    $('.rd-save').disabled = false;
    $('.rd-source').textContent =
      (capture ? capture.name : 'Simulation') + ' · ' + data.sampleRate / 1e6 + ' MS/s';
    if (!m) {
      if (data.statistics) $('.rd-message').textContent = blockSummary(data.statistics);
      return;
    }
    const verdict = (nr() ? 'CRC' : 'FCS') + (m.valid ? ' passed' : ' failed');
    $('.rd-verdict').textContent = verdict;
    $('.rd-verdict').dataset.state = m.valid ? 'pass' : 'fail';
    $('.rd-meta').textContent = shared()
      ? m.prbs +
        ' PRBs · ' +
        (m.modulation === 4 ? 'QPSK' : m.modulation + '-QAM') +
        ' · ' +
        m.tbs.toLocaleString('en-US') +
        ' bits'
      : nr()
        ? 'SS/PBCH · 4 symbols'
        : m.rate + ' Mb/s · ' + m.length + ' B PSDU';
    const metrics = [
      ['RMS EVM', power(m.evm) + '%'],
      ['Est. offset', Math.round(m.offset) + ' Hz'],
      ['Frame start', m.start + ' samples'],
    ];
    for (const [key, value] of metrics) {
      const label = document.createElement('span'),
        strong = document.createElement('strong');
      label.textContent = key;
      strong.textContent = value;
      label.append(strong);
      $('.rd-metrics').append(label);
    }
    let msg;
    if (shared()) {
      msg =
        'LDPC BG' +
        m.baseGraph +
        ' · Z = ' +
        m.lifting +
        ' · ' +
        m.segments +
        ' segment' +
        (m.segments === 1 ? '' : 's') +
        ' · ' +
        m.iterations +
        ' iteration' +
        (m.iterations === 1 ? '' : 's') +
        (m.converged ? '' : ' · parity did not converge') +
        '\n' +
        blockSummary(data.statistics);
      if (!m.valid) msg += '\nFirst payload discarded.';
      $('.rd-bytes').hidden = !m.valid;
    } else if (nr()) {
      msg =
        'PCI ' +
        m.pci +
        ' · SSB ' +
        m.index +
        (m.valid
          ? ' · SFN ' +
            m.sfn +
            ' · ' +
            (m.secondHalf ? 'Second' : 'First') +
            ' half · BCH 0x' +
            m.mib.toString(16).padStart(6, '0')
          : ' · BCH discarded');
    } else {
      msg = m.valid
        ? 'Payload · ' +
          (new TextDecoder().decode(m.payload.slice(0, 200)) || '(empty)') +
          (m.payload.length > 200 ? '…' : '')
        : 'Payload discarded. Check SNR and carrier offset.';
      $('.rd-bytes').hidden = !m.valid || !m.payload.length;
    }
    $('.rd-message').textContent = msg;
    $('.rd-charts').hidden = false;
    redraw();
    api.status(verdict);
  }
  function stop() {
    turn++;
    task?.terminate();
    task = null;
  }
  function run() {
    stop();
    options();
    if (!mode.value || (!capture && !form.reportValidity())) {
      clear('Check frame settings', true);
      return;
    }
    clear('Decoding…');
    try {
      task = new Worker(new URL('./radio-worker.mjs', import.meta.url), { type: 'module' });
      task.onmessage = ({ data }) => {
        stop();
        show(data);
      };
      task.onerror = () => {
        stop();
        clear('Could not run the receiver.', true);
      };
      task.postMessage({ config, capture });
    } catch (e) {
      stop();
      clear(e.message, true);
    }
  }
  function save() {
    for (const key of Object.keys(defaults)) {
      const el = $('[name=' + key + ']');
      if (el.matches(':disabled')) continue;
      config[key] =
        el.type === 'checkbox' ? el.checked : typeof defaults[key] === 'number' ? Number(el.value) : el.value;
    }
    api.save({ ...api.read(), ...config });
  }
  mode.onchange = () => {
    capture = null;
    if (mode.value === 'sa') {
      api.save({ ...api.read(), ...config, frameMode: config.mode, mode: 'sa' });
      changeView();
      return;
    }
    config.mode = mode.value;
    api.save({ ...api.read(), ...config });
    run();
  };
  form.addEventListener(
    'invalid',
    (e) => {
      const panel = e.target.closest('details');
      if (panel) panel.open = true;
    },
    true,
  );
  form.oninput = () => {
    stop();
    clear('Run to update');
  };
  form.onchange = () => {
    if (form.checkValidity()) save();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    save();
    run();
  };
  $('.rd-return').onclick = () => {
    capture = null;
    run();
  };
  open.onclick = () => $('.rd-pick').click();
  $('.rd-pick').onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    stop();
    const current = turn;
    capture = null;
    options();
    clear('Reading samples…');
    try {
      const input = await readCapture(files, 262144);
      if (current !== turn) return;
      capture = input;
      run();
    } catch (e) {
      if (current === turn) clear(e.message, true);
    }
  };
  $('.rd-save').onclick = () => {
    const lane = $('.rd-output').value;
    api.download(mode.value + '-' + lane + '.cf32', encodeCapture(result[lane]), 'application/octet-stream');
  };
  $('.rd-bytes').onclick = () =>
    api.download(mode.value + '-payload.bin', result.measurement.payload, 'application/octet-stream');
  const observer = new ResizeObserver(redraw);
  observer.observe($('.rd-charts'));
  const theme = new MutationObserver(redraw);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  run();
  return () => {
    stop();
    observer.disconnect();
    theme.disconnect();
  };
}
