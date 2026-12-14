import { defaults, waveform } from './arrays-core.mjs';
export { defaults };
const fmt = (x) => Number(x.toPrecision(4)).toString();
const field = (key, label, min, max, step = 'any') =>
  `<label class="field">${label}<input name="${key}" required type="number" min="${min}" max="${max}" step="${step}"></label>`;
function pathRow(key, index) {
  const label = 'TX ' + ((index % 2) + 1) + ' → RX ' + (1 + (index >> 1));
  return `<span>${label}</span>${['Re', 'Im'].map((p) => `<input type="number" min="-10" max="10" step="any" name="${key + p}" aria-label="${label} ${p}" required>`).join('')}`;
}
function plot(canvas, render) {
  const { width: w, height: h } = canvas.getBoundingClientRect();
  if (!w || !h) return;
  const scale = Math.min(3, devicePixelRatio);
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d'),
    css = getComputedStyle(canvas);
  const colors = Object.fromEntries(
    ['accent', 'good', 'line', 'muted', 'bad'].map((k) => [k, css.getPropertyValue('--' + k)]),
  );
  ctx.scale(scale, scale);
  ctx.font = '12px system-ui';
  ctx.textAlign = 'center';
  const line = (x, y, a, b, color, width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(a, b);
    ctx.stroke();
  };
  render(ctx, colors, w, h, line);
}
function scatter(canvas, points, span) {
  plot(canvas, (ctx, colors, w, h, line) => {
    const size = Math.min(w, h) - 12;
    const x = (a) => w / 2 + (a * size) / (span * 2.08),
      y = (a) => h / 2 - (a * size) / (span * 2.08);
    for (let i = -3; i <= 3; i++) {
      const color = i ? colors.line : colors.muted;
      line(x((i * span) / 3), y(span), x((i * span) / 3), y(-span), color);
      line(x(span), y((i * span) / 3), x(-span), y((i * span) / 3), color);
    }
    ctx.fillStyle = colors.muted;
    ctx.fillText('I', x(span), y(0) - 7);
    ctx.fillText('Q', x(0) + 12, y(span) + 10);
    ctx.fillStyle = colors.accent;
    ctx.globalAlpha = 0.55;
    for (const [a, b] of points) {
      ctx.beginPath();
      ctx.arc(x(a), y(b), 2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}
function pattern(canvas, data, c) {
  plot(canvas, (ctx, colors, w, h, line) => {
    const peak = Math.max(10, Math.ceil(Math.log10(c.elements)) * 10);
    const x = (angle) => 40 + ((angle + 90) / 180) * (w - 62);
    const y = (gain) => 14 + ((peak - Math.max(-40, gain)) / (peak + 40)) * (h - 48);
    ctx.fillStyle = colors.muted;
    for (let t = -90; t <= 90; t += w < 490 ? 45 : 30) {
      line(x(t), y(-40), x(t), y(peak), colors.line);
      ctx.fillText(t + '°', x(t), h - 10);
    }
    for (let g = -40; g <= peak; g += 10) {
      line(x(-90), y(g), x(90), y(g), g ? colors.line : colors.muted);
      ctx.fillText(g, 18, y(g) + 4);
    }
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const [angle, gain] of data.pattern) ctx.lineTo(x(angle), y(gain));
    ctx.stroke();
    if (c.interference) line(x(c.jammerAngle), y(-40), x(c.jammerAngle), y(peak), colors.bad, 1.5);
    line(x(c.arrival), y(-40), x(c.arrival), y(data.gainDb), colors.good, 1.5);
    ctx.fillStyle = colors.good;
    ctx.beginPath();
    ctx.arc(x(c.arrival), y(data.gainDb), 4, 0, Math.PI * 2);
    ctx.fill();
  });
}
export function mount(root, api) {
  root.className = 'ar-lab split';
  root.innerHTML = `
 <section class="card stack">
   <div class="row ar-heading"><h2>Recovered streams</h2><a href="#signal">Edit OFDM</a></div>
   <div class="ar-wave muted"></div>
   <div class="ar-metrics"></div>
   <div class="ar-streams ar-pair" hidden>
      ${[1, 2].map((n) => `<article><h3>Stream ${n}</h3><span></span><canvas aria-label="Stream ${n} equalized constellation"></canvas><p class="muted"></p></article>`).join('')}
   </div>
   <div class="ar-pattern" hidden><h3>Receive array gain · dB</h3>
     <canvas aria-label="Gain versus arrival angle in degrees relative to broadside"></canvas>
     <div class="row"><span>Target</span><span>Interferer</span></div>
   </div>
   <p class="ar-scale muted" hidden></p><p class="ar-note muted" role="status"></p>
   <details class="ar-compare" hidden>
      <summary>Compare channel estimates</summary>
      <div class="stack">
        <p class="muted ar-training"></p>
        <table aria-label="Channel comparison">
          <thead><tr><th>Receiver</th><th>Known</th><th>Estimated</th></tr></thead>
          <tbody></tbody>
        </table>
        <p class="muted">Mean EVM across streams. Each block contains one OFDM payload symbol on one stream. Both receivers process the same noisy data.</p>
        <table aria-label="Transmitter measurements">
          <thead><tr><th>PA output</th><th>TX 1</th><th>TX 2</th></tr></thead>
          <tbody></tbody>
        </table>
        <p class="muted ar-spectrum"></p>
      </div>
   </details>
   <p class="error" role="alert" hidden></p>
 </section>
 <aside class="card">
   <form class="stack">
    <label class="field">Experiment<select name="mode">
       <option value="mimo">2 × 2 MIMO</option>
       <option value="beam">Linear array</option>
    </select></label>
    ${field('snr', 'SNR per input · dB', -30, 120)}
    <fieldset class="ar-mimo stack">
      <label class="field">Spatial equalizer<select name="equalizer"><option value="mmse">MMSE</option><option value="zf">Zero forcing</option></select></label>
      <label class="field">Channel for decoding<select name="channelSource"><option value="known">Known response</option><option value="estimated">Estimate from training</option></select></label>
      <details><summary>Channel matrix</summary>
      <div class="stack">
       <div class="ar-paths"><span>Path</span><span>Real</span><span>Imag.</span>${['a', 'b', 'c', 'd'].map(pathRow).join('')}</div>
       ${field('delay', 'Cross-path delay · samples', 0, 2048, 1)}
       <div class="ar-pair">${field('echoDelay', 'Echo · samples', 0, 2048, 1)}${field('echoDb', 'Level · dB', -80, 0)}</div>
       <p class="muted">An echo delay of zero disables the extra path. Combined delays must fit the cyclic prefix.</p>
      </div>
      </details>
      <details><summary>RF impairments</summary>
        <div class="stack">
          ${field('doppler', 'Doppler per TX · Hz', 0, 1e6)}
          ${field('sfo', 'Sample-clock error · ppm', -1000, 1000)}
          ${field('phaseNoise', 'Phase noise · ° RMS per sample', 0, 20)}
          <div class="ar-pair">${field('iqGain', 'Q gain · dB', -20, 20)}${field('iqPhase', 'Q phase · °', -90, 90)}</div>
          ${field('backoff', 'PA back-off · dB', 0, 60)}
          <p class="muted">Transmitters have opposite Doppler shifts. The receivers share a clock and oscillator. Zero back-off bypasses PA compression.</p>
        </div>
      </details>
    </fieldset>
    <fieldset class="ar-beam stack" hidden>
       <div class="ar-pair">${field('elementCount', 'Elements', 1, 128, 1)}${field('spacing', 'Spacing · λ', 0.01, 4)}</div>
       <div class="ar-pair">${field('steer', 'Steer · °', -90, 90)}${field('arrival', 'Arrival · °', -90, 90)}</div>
       <label class="row"><input type="checkbox" name="interference">Add an interferer</label>
       <fieldset class="ar-interferer ar-pair">${field('jammerAngle', 'Arrival 2 · °', -90, 90)}${field('jammerDb', 'Level · dBc', -60, 60)}</fieldset>
    </fieldset>
    <details><summary>Noise sequence</summary><div class="stack">${field('noiseSeed', 'Seed', 1, 4294967295, 1)}</div></details>
    <button type="submit" class="primary">Run analysis</button>
    <p class="muted ar-hint"></p>
   </form>
 </aside>`;
  const $ = (s) => root.querySelector(s),
    form = $('form'),
    signal = api.get('signal');
  if (Number.isInteger(signal.cp)) form.elements.delay.max = signal.cp;
  const config = { ...defaults },
    saved = api.read();
  for (const k in defaults) {
    const el = form.elements.namedItem(k === 'elements' ? 'elementCount' : k);
    if (typeof saved[k] === typeof defaults[k]) config[k] = saved[k];
    if (el.type === 'checkbox') el.checked = config[k];
    else el.value = config[k];
  }
  const output = document.createElement('button');
  output.textContent = 'Export results';
  api.actions.append(output);
  let task = null,
    result = null;
  const beam = () => form.elements.mode.value === 'beam';
  function options() {
    for (const [key, hidden] of [
      ['.ar-mimo', beam()],
      ['.ar-beam', !beam()],
      ['.ar-interferer', !form.elements.interference.checked],
    ]) {
      $(key).hidden = hidden;
      $(key).disabled = hidden;
    }
    $('h2').textContent = beam() ? 'Steering response' : 'Recovered streams';
    $('.ar-hint').textContent = beam()
      ? 'Angles are relative to broadside. Each sensor receives the target at unit amplitude.'
      : form.elements.channelSource.value === 'estimated'
        ? 'Two training symbols estimate all four paths. The estimate stays fixed through the frame.'
        : 'The reference channel follows each payload symbol. Expand the comparison to see training errors.';
  }
  function stop() {
    task?.terminate();
    task = null;
    root.setAttribute('aria-busy', 'false');
  }
  function clear(note) {
    stop();
    result = null;
    output.disabled = true;
    $('.ar-streams').hidden = true;
    $('.ar-scale').hidden = true;
    $('.ar-pattern').hidden = true;
    $('.ar-compare').hidden = true;
    $('.ar-metrics').replaceChildren();
    $('.ar-note').textContent = note;
    $('[role=alert]').hidden = true;
    api.status(note);
  }
  function error(message) {
    clear('');
    $('[role=alert]').textContent = message;
    $('[role=alert]').hidden = false;
    api.status('Check array settings');
  }
  function redraw() {
    if (!result) return;
    if (beam()) pattern($('.ar-pattern canvas'), result, config);
    else {
      let span = 1.5;
      for (const stream of result.streams)
        for (const [a, b] of stream.points) span = Math.max(span, Math.abs(a), Math.abs(b));
      span = Math.ceil(span * 2) / 2;
      root
        .querySelectorAll('article')
        .forEach((el, i) => scatter(el.querySelector('canvas'), result.streams[i].points, span));
      $('.ar-scale').textContent =
        'I and Q · ±' + fmt(span) + ' · ' + result.streams[0].points.length + ' points per stream';
    }
  }
  function comparison(data) {
    const { known, estimated, normalizedErrorDb, activeBins, noiseSeed } = data.comparison;
    const nullable = (x) => (x == null ? '—' : fmt(x));
    function rows(section, labels, fields) {
      section.replaceChildren();
      for (const [label, display] of fields) {
        const tr = section.insertRow();
        const header = document.createElement('th');
        header.scope = 'row';
        header.textContent = label;
        tr.append(header);
        for (const item of labels) tr.insertCell().textContent = display(item);
      }
    }
    const [receiver, transmitter] = root.querySelectorAll('.ar-compare tbody');
    rows(
      receiver,
      [known, estimated],
      [
        ['Mean EVM', (m) => fmt(m.meanEvm) + '%'],
        ['BER', (m) => fmt(m.ber)],
        ['Bit errors', (m) => m.errors + ' / ' + m.bits],
        ['BLER', (m) => fmt(m.bler)],
        ['Block errors', (m) => m.failedBlocks + ' / ' + m.blocks],
        ['Worst condition', (m) => nullable(m.condition)],
      ],
    );
    rows(transmitter, data.spectra, [
      ['PAPR · dB', (m) => fmt(m.paprDb)],
      ['Lower ACLR · dB', (m) => nullable(m.lowerDb)],
      ['Upper ACLR · dB', (m) => nullable(m.upperDb)],
    ]);
    $('.ar-training').textContent =
      (normalizedErrorDb == null ? 'No reference energy' : 'Channel NMSE ' + fmt(normalizedErrorDb) + ' dB') +
      ' · 2 training symbols · ' +
      activeBins +
      ' active bins · noise seed ' +
      noiseSeed;
    const { count, widthHz, spacingHz, blocks, fft } = data.spectra[0];
    $('.ar-spectrum').textContent =
      '4× oversampling · ' +
      count.toLocaleString('en-US') +
      ' payload samples · ' +
      blocks +
      ' Hann windows of ' +
      fft +
      ' samples · ' +
      fmt(widthHz / 1e6) +
      ' MHz width · ' +
      fmt(spacingHz / 1e6) +
      ' MHz spacing';
    $('.ar-compare').hidden = false;
  }
  function show(data) {
    result = data;
    output.disabled = false;
    const metrics = beam()
      ? [
          ['Array gain', data.streams.length ? fmt(data.gainDb) + ' dB' : 'Null'],
          ['Output SINR', data.streams.length ? fmt(data.sinrDb) + ' dB' : '—'],
          ['BER', data.streams.length ? fmt(data.ber) : '—'],
        ]
      : [
          ['Combined BER', fmt(data.ber)],
          ['Bit errors', data.errors + ' / ' + data.bits],
          ['Worst condition', data.condition == null ? 'Singular' : fmt(data.condition)],
        ];
    for (const [name, value] of metrics) {
      const label = document.createElement('span'),
        strong = document.createElement('strong');
      label.textContent = name;
      strong.textContent = value;
      label.append(strong);
      $('.ar-metrics').append(label);
    }
    $('.ar-pattern').hidden = !beam();
    $('.ar-scale').hidden = beam();
    $('.ar-streams').hidden = beam();
    $('.ar-pattern span:last-child').hidden = !config.interference;
    if (beam()) {
      const m = data.streams[0];
      $('.ar-note').textContent =
        (m
          ? fmt(m.evm) + '% EVM · ' + data.errors + ' errors in ' + data.bits + ' bits.'
          : 'The target is in a spatial null. Change the steering angle.') +
        (config.spacing > 0.5 ? ' Spacing over 0.5 λ can create grating lobes.' : '');
    } else {
      comparison(data);
      root.querySelectorAll('article').forEach((el, i) => {
        const m = data.streams[i];
        el.querySelector('span').textContent = fmt(m.evm) + '% EVM';
        el.querySelector('p').textContent = fmt(m.ber) + ' BER · ' + m.errors + ' / ' + m.bits + ' bits';
      });
      $('.ar-note').textContent =
        data.comparison.known.condition === null
          ? 'A singular channel prevents unique stream recovery.'
          : config.channelSource === 'estimated'
            ? 'Estimated from two training symbols. Compare the known response below.'
            : 'Known channel. A condition number near 1 indicates well-separated streams.';
    }
    redraw();
    api.status('Array analysis ready');
  }
  function run() {
    clear('Calculating…');
    options();
    if (!form.reportValidity() || !form.elements.mode.value) {
      error('Check array settings.');
      return;
    }
    try {
      const cfg = waveform(signal);
      $('.ar-wave').textContent = [
        cfg.modulation === 2 ? 'BPSK' : cfg.modulation === 4 ? 'QPSK' : cfg.modulation + '-QAM',
        cfg.fft + ' FFT',
        cfg.cp + ' CP',
        cfg.symbols + ' symbols',
        cfg.code === 'none' ? 'Uncoded' : cfg.code.toUpperCase() + ' · ' + cfg.decoding,
        cfg.sampleRate / 1e6 + ' MS/s',
      ].join(' · ');
      root.setAttribute('aria-busy', 'true');
      const worker = (task = new Worker(new URL('./arrays-worker.mjs', import.meta.url), { type: 'module' }));
      task.onmessage = ({ data }) => {
        if (task !== worker) return;
        stop();
        if (data.error) error(data.error);
        else show(data.result);
      };
      task.onerror = () => {
        if (task === worker) error('Unable to run array analysis.');
      };
      task.postMessage({ config, signal });
    } catch (e) {
      error(e.message);
    }
  }
  function save() {
    for (const k in defaults) {
      const el = form.elements.namedItem(k === 'elements' ? 'elementCount' : k);
      if (el.matches(':disabled')) continue;
      config[k] =
        el.type === 'checkbox' ? el.checked : typeof defaults[k] === 'number' ? Number(el.value) : el.value;
    }
    api.save(config);
  }
  form.addEventListener(
    'invalid',
    (e) => {
      const panel = e.target.closest('details');
      if (panel) panel.open = true;
    },
    true,
  );
  form.oninput = () => clear('Run to update');
  form.onchange = () => {
    options();
    if (form.reportValidity()) {
      save();
      run();
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    save();
    run();
  };
  output.onclick = () =>
    api.download(
      'arrays.json',
      JSON.stringify({ schemaVersion: 1, config, waveform: waveform(signal), result }, null, 2),
      'application/json',
    );
  const resize = new ResizeObserver(redraw);
  resize.observe($('.ar-streams'));
  resize.observe($('.ar-pattern'));
  const theme = new MutationObserver(redraw);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  run();
  return () => {
    stop();
    resize.disconnect();
    theme.disconnect();
  };
}
