import { blocks, block, clock, defaults, maxNodes, sizes, validate } from './flow-core.mjs';
import { db, frequency, plot } from './stream-plot.mjs';
import { encodeCapture } from './stream-files.mjs';

export { defaults };
const width = 136,
  height = 72;
const title = (n) => blocks[n.kind][0] + ' ' + n.id.slice(1);
function detail(n, rate) {
  switch (n.kind) {
    case 'tone':
    case 'mixer':
      return frequency(n.frequency);
    case 'gain':
      return n.gain + ' dB · ' + n.phase + '°';
    case 'noise':
      return n.level + ' dBFS';
    case 'delay':
      return n.delay + ' samples';
    case 'filter':
      return frequency(n.bandwidth) + ' BW';
    case 'fir':
      return n.taps.trim().split(/[,\s]+/).length + ' taps';
    case 'capture':
      return 'I/Q file';
    case 'ofdm':
      return frequency(rate);
    case 'sum':
      return 'A + B';
    case 'product':
      return 'A × B';
    case 'fft':
      return 'Time → bins';
    case 'ifft':
      return 'Bins → time';
  }
}
function make(tag, label, cls) {
  const element = document.createElement(tag);
  if (label != null) element.textContent = label;
  if (cls) element.className = cls;
  return element;
}
function portPoint(n, port) {
  return [
    n.x + (port === 'out' ? width : 0),
    n.y + height / 2 + (port !== 'out' && n.inputs.length === 2 ? (+port === 0 ? -14 : 14) : 0),
  ];
}
function cable([x, y], [u, v]) {
  const d = Math.max(24, Math.abs(u - x) * 0.46);
  if (u < x + 4) {
    const mid = Math.abs(v - y) < height ? Math.max(y, v) + height / 2 + 24 : (y + v) / 2;
    return (
      'M' +
      x +
      ' ' +
      y +
      ' C' +
      (x + 64) +
      ' ' +
      y +
      ' ' +
      (x + 64) +
      ' ' +
      mid +
      ' ' +
      x +
      ' ' +
      mid +
      ' L' +
      u +
      ' ' +
      mid +
      ' C' +
      (u - 64) +
      ' ' +
      mid +
      ' ' +
      (u - 64) +
      ' ' +
      v +
      ' ' +
      u +
      ' ' +
      v
    );
  }
  return 'M' + x + ' ' + y + ' C' + (x + d) + ' ' + y + ' ' + (u - d) + ' ' + v + ' ' + u + ' ' + v;
}

// Display FFT data directly, with DC in the center. A second transform would
// mask the block's output and make the bin cursor meaningless.
function drawBins(canvas, r, cursor) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight,
    scale = Math.min(devicePixelRatio, 3);
  canvas.width = w * scale;
  canvas.height = h * scale;
  const c = canvas.getContext('2d'),
    css = getComputedStyle(canvas);
  c.scale(scale, scale);
  c.font = '11px ui-monospace, monospace';
  const n = r.count,
    top = Math.max(0, Math.ceil(r.peak / 10) * 10) + 10;
  const x = (i) => 44 + ((w - 56) * i) / n,
    y = (v) => 12 + (h - 44) * Math.min(1, (top - v) / 120);
  c.fillStyle = css.getPropertyValue('--muted');
  c.strokeStyle = css.getPropertyValue('--line');
  for (let i = 0; i < 5; i++) {
    const v = top - i * 30;
    c.fillText(v, 8, y(v) + 3);
    c.beginPath();
    c.moveTo(44, y(v));
    c.lineTo(w - 12, y(v));
    c.stroke();
  }
  for (const i of [0, n / 2, n]) {
    c.textAlign = i === 0 ? 'left' : i === n ? 'right' : 'center';
    c.fillText(frequency((i / n - 0.5) * r.rate), x(i), h - 8);
  }
  let best = 0,
    peak = -Infinity;
  c.strokeStyle = css.getPropertyValue('--accent');
  c.beginPath();
  for (let j = 0; j < n; j++) {
    const i = (j + n / 2) % n;
    const value = 20 * Math.log10(Math.hypot(r.samples[i * 2], r.samples[i * 2 + 1]));
    if (value > peak) {
      peak = value;
      best = j;
    }
    c.lineTo(x(j), y(value));
  }
  c.stroke();
  const j = cursor == null ? best : Math.min(n - 1, Math.max(0, Math.round(((cursor - 44) * n) / (w - 56))));
  c.strokeStyle = css.getPropertyValue('--muted');
  c.setLineDash([4, 3]);
  c.beginPath();
  c.moveTo(x(j), 12);
  c.lineTo(x(j), h - 32);
  c.stroke();
  const i = (j + n / 2) % n,
    a = r.samples[i * 2],
    b = r.samples[i * 2 + 1];
  return (
    'Bin ' +
    i +
    ' · ' +
    frequency((j / n - 0.5) * r.rate) +
    ' · ' +
    db(20 * Math.log10(Math.hypot(a, b))) +
    ' dBFS · I ' +
    a.toFixed(5) +
    ' Q ' +
    b.toFixed(5)
  );
}

export function mount(root, api) {
  const flow = structuredClone({ ...defaults, ...api.read() });
  validate(flow);
  const signal = api.get('signal');
  const files = {};
  let active = null,
    gesture = null,
    pending = null,
    zoom = 1,
    autoFit = true,
    worker,
    running = false,
    awaiting = false,
    overview = false,
    timer,
    reading,
    cursor = null;
  const $ = (selector) => root.querySelector(selector);
  const node = (id) => flow.nodes.find((n) => n.id === id);
  const selected = () => node(flow.probe);
  root.className = 'stack flow';
  api.actions.innerHTML =
    '<button data-empty>New flow</button><button class="primary" data-add aria-keyshortcuts="A">+ Add block</button>';
  root.innerHTML = `
    <div class="split">
      <section class="card flow-diagram">
        <div class="row"><h2>Signal path</h2>
          <div class="row flow-zoom">
            <button aria-label="Zoom out" data-less>−</button>
            <button data-fit title="Fit all blocks">Fit</button>
            <button aria-label="Zoom in" data-more>+</button>
          </div>
        </div>
        <div class="flow-scroll" tabindex="0" aria-label="DSP diagram">
          <div class="flow-size"><div class="flow-plane"><svg aria-hidden="true"></svg><div class="flow-blocks"></div></div></div>
          <button class="flow-start" hidden>Add a source</button>
        </div>
        <div class="flow-hint muted" role="status"></div>
      </section>
      <aside class="card stack">
        <div class="row"><h2 data-title></h2><button data-delete>Remove</button></div>
        <div class="stack flow-fields"></div>
        <details><summary>Simulation</summary>
          <div class="stack">
            <label class="field">Sample rate (Hz)<input data-rate type="number" min="1" max="1000000000" step="any"></label>
            <label class="field">Samples<select data-count></select></label>
            <p class="muted" data-clock hidden>OFDM TX sets the clock for this flow.</p>
          </div>
        </details>
      </aside>
    </div>
    <section class="card stack flow-probe">
      <div class="row"><h2 data-probe>Probe</h2><span data-power class="muted"></span>
        <div class="row flow-options">
          <button data-restart title="Go to the first block of samples" hidden>Restart</button>
          <button data-run title="Advance consecutive simulation windows at up to 10 frames per second" disabled>Run</button>
          <select aria-label="Probe view" data-view><option>Spectrum</option><option>Time</option><option>I/Q</option><option>Waterfall</option></select>
          <button data-export="csv">CSV</button><button data-export="cf32">CF32</button>
        </div>
      </div>
      <p data-result role="status"></p><canvas aria-label="Complex output samples"></canvas>
      <div class="row"><output></output><small class="muted" data-note></small></div>
    </section>
    <dialog aria-label="Add block"><div class="stack">
      <div class="row"><h2>Add block</h2><button class="dismiss" aria-label="Close">×</button></div>
      <input type="search" aria-label="Find block" placeholder="Find a source or operation…" autofocus>
      <div class="flow-choices"></div>
    </div></dialog>`;
  const add = api.actions.querySelector('[data-add]'),
    empty = api.actions.querySelector('[data-empty]');
  const plane = $('.flow-plane'),
    scroll = $('.flow-scroll'),
    tiles = $('.flow-blocks'),
    svg = $('svg');
  const dialog = $('dialog'),
    search = $('input[type=search]'),
    choices = $('.flow-choices');
  const canvas = $('canvas'),
    view = $('[data-view]'),
    output = $('output'),
    result = $('[data-result]');
  const hint = $('.flow-hint'),
    run = $('[data-run]'),
    restart = $('[data-restart]');
  function pause() {
    clearTimeout(timer);
    running = false;
    run.textContent = 'Run';
  }
  function advance() {
    if (!running || !worker || awaiting) return;
    if (document.hidden) timer = setTimeout(advance, 250);
    else {
      awaiting = true;
      worker.postMessage({});
    }
  }
  run.onclick = () => {
    if (running) pause();
    else if (worker) {
      running = true;
      run.textContent = 'Pause';
      advance();
    }
  };
  restart.onclick = () => probe();

  function message(text, error = false) {
    hint.classList.toggle('error', error);
    hint.textContent =
      text ||
      (scroll.clientWidth < 500
        ? 'Swipe to pan. Tap two ports to connect.'
        : 'Drag blocks to move. Join two ports to connect. Press A to add.');
  }
  function draw() {
    if (!reading || !canvas.clientWidth) return;
    if (reading.domain === 'bins') {
      output.textContent = drawBins(canvas, reading, cursor);
    } else {
      const data = plot(
        canvas,
        { reading },
        { view: view.value, size: view.value === 'Time' ? 128 : reading.count, window: 'hann', cal: '' },
        cursor,
      );
      output.textContent = (view.value === 'Time' ? 'I (purple) · Q (green) · ' : '') + data.readout;
    }
  }
  function showResult(value, reason = '', isError = false) {
    reading = value;
    result.textContent = reason;
    result.classList.toggle('error', isError);
    result.hidden = !reason;
    view.hidden = reading?.domain === 'bins';
    canvas.hidden = !reading;
    output.textContent = '';
    for (const button of root.querySelectorAll('[data-export]')) button.disabled = !reading;
    $('[data-power]').textContent = reading
      ? db(reading.power) +
        ' dBFS · ' +
        reading.count +
        (reading.domain === 'bins' ? ' bins' : ' samples') +
        ' · ' +
        frequency(reading.rate)
      : '';
    run.disabled = !reading || reading.end;
    restart.hidden = !reading?.start;
    $('[data-note]').textContent =
      reading?.note ||
      (reading ? 'Samples ' + (reading.start + 1) + '–' + (reading.start + reading.count) : '');
    draw();
  }
  function probe() {
    pause();
    worker?.terminate();
    worker = null;
    cursor = null;
    const n = selected();
    $('[data-probe]').textContent = n ? 'Probe · ' + title(n) : 'Probe';
    if (!n) {
      showResult(null, 'Select a block to see its output.');
      return;
    }
    showResult(null, 'Computing…');
    try {
      const task = new Worker(new URL('./flow-worker.mjs', import.meta.url), { type: 'module' });
      worker = task;
      const done = ({ result, error }) => {
        if (task !== worker) return;
        awaiting = false;
        if (error || result.end) {
          worker.terminate();
          worker = null;
          pause();
        }
        showResult(result, error, Boolean(error));
        if (running) timer = setTimeout(advance, 100);
      };
      task.onmessage = (e) => done(e.data);
      task.onerror = (e) => done({ error: e.message || 'Could not start DSP worker.' });
      task.postMessage({ flow, signal, files });
    } catch (e) {
      worker?.terminate();
      worker = null;
      showResult(null, e.message, true);
    }
  }
  for (const button of root.querySelectorAll('[data-export]')) {
    button.onclick = () => {
      if (!reading) return;
      const ext = button.dataset.export;
      api.download(
        'flow-' + reading.id + '-' + reading.domain + '.' + ext,
        encodeCapture(reading.samples, ext),
        ext === 'csv' ? 'text/csv' : 'application/octet-stream',
      );
    };
  }
  canvas.onpointermove = (e) => {
    cursor = e.offsetX;
    draw();
  };
  canvas.onpointerleave = () => {
    cursor = null;
    draw();
  };
  view.onchange = draw;

  function layout() {
    const w = Math.max(300, ...flow.nodes.map((n) => n.x + width + 40)),
      h = Math.max(244, ...flow.nodes.map((n) => n.y + height + 40));
    if (autoFit)
      zoom = Math.max(
        overview ? 0.01 : scroll.clientWidth < 500 ? 0.8 : 0.55,
        Math.min(1, (scroll.clientWidth - 2) / w, (scroll.clientHeight - 2) / h),
      );
    const sw = Math.max(scroll.clientWidth, w * zoom),
      sh = Math.max(scroll.clientHeight, h * zoom);
    Object.assign($('.flow-size').style, { width: sw + 'px', height: sh + 'px' });
    Object.assign(plane.style, {
      width: w + 'px',
      height: h + 'px',
      left: (sw - w * zoom) / 2 + 'px',
      top: (sh - h * zoom) / 2 + 'px',
      transform: 'scale(' + zoom + ')',
    });
    $('[data-fit]').textContent = autoFit ? 'Fit' : Math.round(zoom * 100) + '%';
  }
  function position(n, el) {
    el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
  }
  function wires(preview) {
    svg.replaceChildren();
    function line(start, end, cls) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', cable(start, end));
      path.setAttribute('class', cls);
      svg.append(path);
    }
    for (const n of flow.nodes)
      n.inputs.forEach((input, i) => {
        if (input)
          line(
            portPoint(node(input), 'out'),
            portPoint(n, i),
            n.id === flow.probe || input === flow.probe ? 'lit' : '',
          );
      });
    if (preview && pending) {
      const fixed = portPoint(node(pending.id), pending.port);
      if (pending.port === 'out') line(fixed, preview, 'preview');
      else line(preview, fixed, 'preview');
    }
  }
  function arm(next = null) {
    pending = next;
    for (const port of tiles.querySelectorAll('.flow-port')) {
      port.classList.toggle(
        'pending',
        pending?.id === port.parentElement.dataset.id && pending?.port === port.dataset.port,
      );
    }
    message(
      next ? 'Select an ' + (next.port === 'out' ? 'input' : 'output') + ' to connect. Escape cancels.' : '',
    );
    wires();
  }
  function diagram() {
    tiles.replaceChildren();
    $('.flow-start').hidden = !!flow.nodes.length;
    empty.disabled = !flow.nodes.length;
    add.disabled = flow.nodes.length >= maxNodes;
    const rate = clock(flow, signal);
    for (const n of flow.nodes) {
      const tile = make('div', null, 'flow-tile');
      tile.dataset.id = n.id;
      position(n, tile);
      const button = make('button', title(n), 'flow-body');
      button.append(make('small', detail(n, rate)));
      button.setAttribute('aria-pressed', String(n.id === flow.probe));
      button.onclick = () => select(n.id);
      tile.append(button);
      function port(key) {
        const p = make('button', null, 'flow-port');
        p.dataset.port = key;
        p.style.top = portPoint(n, key)[1] - n.y + 'px';
        p.title = title(n) + (key === 'out' ? ' output' : ' input ' + (+key + 1));
        p.setAttribute('aria-label', p.title);
        p.classList.toggle(
          'connected',
          key === 'out' ? flow.nodes.some((b) => b.inputs.includes(n.id)) : !!n.inputs[key],
        );
        p.onclick = () => choosePort({ id: n.id, port: key });
        tile.append(p);
      }
      n.inputs.forEach((_, i) => port(String(i)));
      port('out');
      tiles.append(tile);
    }
    layout();
    arm();
  }
  function select(id) {
    arm();
    if (flow.probe === id) return;
    flow.probe = id;
    for (const b of tiles.querySelectorAll('.flow-body'))
      b.setAttribute('aria-pressed', String(b.parentElement.dataset.id === id));
    wires();
    inspect();
    api.save(flow);
    probe();
  }
  function commit() {
    // Preserve inspector focus across changes, including Tab and keyboard edits.
    const fields = '.flow-fields input, .flow-fields select';
    const index = [...root.querySelectorAll(fields)].indexOf(document.activeElement);
    diagram();
    inspect();
    if (index >= 0) root.querySelectorAll(fields)[index]?.focus({ preventScroll: true });
    api.save(flow);
    probe();
  }
  function change(obj, key, value, field) {
    const old = obj[key];
    obj[key] = value;
    try {
      validate(flow);
    } catch (e) {
      obj[key] = old;
      if (field) field.value = old ?? '';
      message(e.message, true);
      return false;
    }
    commit();
    return true;
  }
  function choosePort(next) {
    if (!pending) return arm(next);
    if (pending.id === next.id && pending.port === next.port) return arm();
    if ((pending.port === 'out') === (next.port === 'out')) return arm(next);
    const [from, to] = pending.port === 'out' ? [pending, next] : [next, pending];
    arm();
    const previous = flow.probe;
    flow.probe = to.id;
    if (!change(node(to.id).inputs, +to.port, from.id)) flow.probe = previous;
  }
  function inspect() {
    const n = selected(),
      fields = $('.flow-fields');
    $('[data-title]').textContent = n ? title(n) : 'Block';
    $('[data-delete]').hidden = !n;
    fields.replaceChildren();
    function field(name, input) {
      const label = make('label', name, 'field');
      label.append(input);
      fields.append(label);
    }
    if (n) {
      n.inputs.forEach((input, i) => {
        const list = make('select');
        list.append(new Option('Disconnected', ''));
        for (const other of flow.nodes) if (n !== other) list.append(new Option(title(other), other.id));
        list.value = input ?? '';
        list.onchange = () => change(n.inputs, i, list.value || null, list);
        field('Input' + (n.inputs.length === 1 ? '' : ' ' + (i + 1)), list);
      });
      for (const [key, [label, , min, max, int]] of Object.entries(blocks[n.kind][3])) {
        const input = make('input');
        input.name = key;
        if (key !== 'taps') Object.assign(input, { type: 'number', step: int ? 1 : 'any', min, max });
        input.value = n[key];
        input.onchange = () => change(n, key, key === 'taps' ? input.value : input.valueAsNumber, input);
        field(label, input);
      }
      if (n.kind === 'capture') {
        const input = make('input');
        input.type = 'file';
        input.accept = '.cf32,.sc16,.ci16,.csv,.npy,.sigmf-data,.sigmf-meta';
        input.multiple = true;
        input.hidden = true;
        input.onchange = () => {
          if (!input.files.length) return;
          files[n.id] = Array.from(input.files);
          inspect();
          probe();
        };
        const choose = make('button', files[n.id] ? 'Replace recording…' : 'Open I/Q file…');
        choose.onclick = () => input.click();
        fields.append(choose, input);
        if (files[n.id]) fields.append(make('small', files[n.id].map((f) => f.name).join(' + ')));
        fields.append(
          make(
            'small',
            'SC16, CF32, CSV, NPY or a SigMF pair. Check the sample rate below. Reselect files after leaving this tool.',
            'muted',
          ),
        );
      } else if (n.kind === 'ofdm') {
        const link = make('a', 'Edit frame in OFDM lab ↗');
        link.href = '#signal';
        fields.append(link);
      } else if (n.kind === 'fft' || n.kind === 'ifft')
        fields.append(make('small', blocks[n.kind][1] + ' · DC first', 'muted'));
    } else fields.append(make('p', 'Add a source to start your signal path.', 'muted'));
    $('[data-rate]').value = clock(flow, signal);
    $('[data-rate]').disabled = flow.nodes.some((n) => n.kind === 'ofdm');
    $('[data-clock]').hidden = !$('[data-rate]').disabled;
    $('[data-count]').value = flow.count;
  }
  for (const size of sizes) $('[data-count]').append(new Option(String(size), size));
  $('[data-rate]').onchange = (e) => change(flow, 'rate', e.target.valueAsNumber, e.target);
  $('[data-count]').onchange = (e) => change(flow, 'count', +e.target.value, e.target);

  function insert(kind) {
    if (flow.nodes.length >= maxNodes) return;
    dialog.close();
    const target = selected();
    let id = 1;
    while (node('b' + id)) id++;
    const n = block(kind, 'b' + id, target ? Math.min(8000, target.x + 188) : 32, target ? target.y : 72);
    if (target && n.inputs.length) n.inputs[0] = target.id;
    while (flow.nodes.some((b) => Math.abs(b.x - n.x) < width + 24 && Math.abs(b.y - n.y) < height + 16)) {
      n.y += 104;
      if (n.y > 8040) {
        n.y = 32;
        n.x = (n.x + 188) % 7936;
      }
    }
    flow.nodes.push(n);
    flow.probe = n.id;
    commit();
    focusSelected();
  }
  function focusSelected() {
    const b = tiles.querySelector('[aria-pressed="true"]');
    b?.focus({ preventScroll: true });
    b?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function list() {
    choices.replaceChildren();
    for (const [kind, [name, note]] of Object.entries(blocks)) {
      if (!(name + ' ' + note).toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const button = make('button', name);
      button.append(make('small', note, 'muted'));
      button.onclick = () => insert(kind);
      choices.append(button);
    }
    if (!choices.childElementCount) choices.textContent = 'No matching blocks.';
  }
  search.oninput = list;
  dialog.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target === search) {
      e.preventDefault();
      choices.firstElementChild?.click();
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const items = [search, ...choices.children],
        i = items.indexOf(e.target);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  };
  $('.dismiss').onclick = () => dialog.close();
  add.onclick = $('.flow-start').onclick = () => {
    arm();
    search.value = '';
    list();
    dialog.showModal();
    search.focus();
  };
  empty.onclick = () => {
    for (const id of Object.keys(files)) delete files[id];
    flow.nodes = [];
    flow.probe = null;
    commit();
  };
  $('[data-delete]').onclick = () => {
    if (!selected()) return;
    const id = flow.probe,
      fallback = selected().inputs.find(Boolean);
    delete files[id];
    flow.nodes = flow.nodes.filter((n) => n.id !== id);
    for (const n of flow.nodes) n.inputs = n.inputs.map((i) => (i === id ? null : i));
    flow.probe = fallback ?? flow.nodes.at(-1)?.id ?? null;
    commit();
    focusSelected();
  };
  $('[data-fit]').onclick = () => {
    autoFit = true;
    overview = true;
    layout();
    scroll.scrollTo(0, 0);
  };
  function zoomBy(factor) {
    autoFit = false;
    zoom = Math.max(0.35, Math.min(2, zoom * factor));
    layout();
    tiles.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('[data-less]').onclick = () => zoomBy(1 / 1.2);
  $('[data-more]').onclick = () => zoomBy(1.2);
  function keydown(e) {
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      document.querySelector('dialog[open]') ||
      e.target.matches('input,textarea,select,[contenteditable]')
    )
      return;
    if (e.key.toLowerCase() === 'a' && !e.repeat) {
      e.preventDefault();
      add.click();
    }
    if (e.key === 'Escape') arm();
    if (
      e.target.matches('.flow-body') &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
    ) {
      e.preventDefault();
      const n = node(e.target.parentElement.dataset.id);
      const axis = ['ArrowUp', 'ArrowDown'].includes(e.key) ? 'y' : 'x';
      const step = e.shiftKey ? 32 : 4;
      n[axis] = Math.max(
        24,
        Math.min(8192, n[axis] + (['ArrowUp', 'ArrowLeft'].includes(e.key) ? -step : step)),
      );
      position(n, e.target.parentElement);
      layout();
      wires();
      e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      api.save(flow);
    }
    if (e.key === 'Delete' && e.target.matches('.flow-body')) {
      e.preventDefault();
      select(e.target.parentElement.dataset.id);
      $('[data-delete]').click();
    }
  }
  document.addEventListener('keydown', keydown);
  function point(e) {
    const r = plane.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  }
  plane.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary || gesture) return;
    const button = e.target.closest('button');
    if (!button) {
      arm();
      return;
    }
    const tile = button.parentElement,
      n = node(tile.dataset.id);
    gesture = { button, tile, n, x: n.x, y: n.y, origin: point(e), id: e.pointerId };
    button.setPointerCapture(e.pointerId);
  };
  plane.onpointermove = (e) => {
    if (!gesture || gesture.id !== e.pointerId) return;
    const g = gesture,
      p = point(e),
      dx = p[0] - g.origin[0],
      dy = p[1] - g.origin[1];
    if (!g.moved && Math.hypot(dx, dy) * zoom < 4) return;
    if (!g.moved) {
      const port = g.button.dataset.port;
      g.moved = true;
      arm(port ? { id: g.n.id, port } : null);
    }
    if (g.button.dataset.port) wires(p);
    else {
      const snap = (x) => Math.max(24, Math.min(8192, Math.round(x / 4) * 4));
      g.n.x = snap(g.x + dx);
      g.n.y = snap(g.y + dy);
      position(g.n, g.tile);
      wires();
    }
  };
  function finish(e) {
    const g = gesture;
    if (!g || g.id !== e.pointerId) return;
    gesture = null;
    if (!g.moved) return;
    // A drag is followed by a synthetic click on the captured button.
    g.button.addEventListener('click', (event) => event.stopImmediatePropagation(), {
      capture: true,
      once: true,
      signal: AbortSignal.timeout(100),
    });
    if (g.button.dataset.port) {
      const drop = document.elementFromPoint(e.clientX, e.clientY)?.closest('.flow-port');
      if (drop && e.type === 'pointerup')
        choosePort({ id: drop.parentElement.dataset.id, port: drop.dataset.port });
      else arm();
    } else {
      if (e.type === 'pointercancel') {
        g.n.x = g.x;
        g.n.y = g.y;
        position(g.n, g.tile);
      } else api.save(flow);
      layout();
      wires();
    }
  }
  plane.onpointerup = plane.onpointercancel = finish;
  const resize = new ResizeObserver(() => {
    layout();
    draw();
  });
  resize.observe(scroll);
  resize.observe($('.flow-probe'));
  const theme = new MutationObserver(draw);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  diagram();
  inspect();
  probe();
  return () => {
    pause();
    worker?.terminate();
    worker = null;
    resize.disconnect();
    theme.disconnect();
    document.removeEventListener('keydown', keydown);
  };
}
