import { compare, fields, profiles, units } from './hardware-model.mjs';
import { zeroErrorBound } from './assessment.mjs';
import { defaults } from './ofdm.mjs';

export const targets = {
  frequencyMHz: 2450,
  bandwidthMHz: 20,
  sampleRateMSps: 20,
  tx: 1,
  rx: 1,
  evmPct: 5,
  ber: 0.0001,
  budgetEUR: 1500,
};
const labels = { pass: 'Within limits', fail: 'Outside limits', unknown: 'Missing data' };
const explanation =
  'Checks independent published limits and values you enter. Actual host throughput, valid clock combinations, EVM and BER depend on the exact setup. Clock limits above 56 MS/s are not recommended for USRPs.';
function el(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function control(label, action) {
  const b = el('button', label);
  b.onclick = action;
  return b;
}
function number(key, value, change) {
  const label = el(
    'label',
    units[key] || { minMHz: 'Minimum · MHz', maxMHz: 'Maximum · MHz', priceEUR: 'Price · €' }[key],
    'field',
  );
  const input = el('input');
  input.type = 'number';
  input.name = key;
  input.placeholder = 'Unknown';
  input.step = ['rx', 'tx'].includes(key) ? '1' : 'any';
  input.min = '0';
  if (key === 'ber') input.max = '1';
  input.value = value ?? '';
  input.onchange = () => {
    if (input.reportValidity()) change(input.value === '' ? null : input.valueAsNumber);
  };
  label.append(input);
  return label;
}
function show(check) {
  if (check.status === 'unknown') return 'Unknown';
  return Array.isArray(check.actual) ? check.actual.join(' – ') : String(check.actual);
}
function report(requirements, devices, results) {
  const html = document.implementation.createHTMLDocument('Fluxbench · SDR comparison');
  const style = el(
    'style',
    'body{max-width:900px;margin:5% auto;font:15px/1.6 system-ui;color:#222}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px;border-bottom:1px solid #ddd}section{break-inside:avoid}',
  );
  html.head.append(style);
  html.body.append(el('h1', 'SDR comparison'), el('p', explanation));
  results.forEach((result, i) => {
    const section = el('section'),
      table = el('table'),
      title = el('tr');
    title.append(...['Requirement', 'Target', 'Device', 'Result'].map((t) => el('th', t)));
    table.append(title);
    for (const c of result.checks) {
      const row = el('tr');
      row.append(...[units[c.key], requirements[c.key], show(c), labels[c.status]].map((v) => el('td', v)));
      table.append(row);
    }
    const source = profiles.find((p) => p.id === devices[i].id)?.source;
    section.append(
      el('h2', result.name + ' · ' + labels[result.status]),
      table,
      el('p', source || 'User profile'),
      el('p', devices[i].notes || 'No measurement notes.'),
    );
    html.body.append(section);
  });
  return '<!doctype html><meta charset="utf-8">' + html.documentElement.outerHTML;
}
export function mount(root, api) {
  let worker;
  const saved = api.read();
  let req = saved.requirements ?? { ...targets };
  const devices = structuredClone(profiles);
  if (saved.devices) {
    if (!Array.isArray(saved.devices) || saved.devices.length > 24)
      throw new Error('Expected up to 24 radio profiles.');
    for (const d of saved.devices) {
      const stock = devices.find((p) => p.id === d.id);
      if (stock) {
        for (const k of ['ber', 'evmPct', 'priceEUR', 'notes']) stock[k] = d[k] ?? null;
      } else {
        if (typeof d.name !== 'string' || !d.name.trim()) throw new Error('Missing device name.');
        devices.push({ ...d, id: 'custom-' + devices.length });
      }
    }
  }
  root.innerHTML = `
    <div class="split hw">
      <section class="stack">
        <article class="card">
          <div class="row"><h2>Radio profiles</h2><button class="add">Add radio</button></div>
          <p class="muted">Expand a radio for the limits and your own measurements.</p>
          <div class="hw-list"></div>
        </article>
        <div class="card stack">
          <h3>How to read this comparison</h3>
          <p class="muted"></p>
          <p class="muted">RF quality and prices are never inferred from the model name. Enter evidence taken under matching conditions. A missing value stays unknown unless another limit already rules the device out.</p>
        </div>
      </section>
      <aside class="card stack">
        <h2>Requirements</h2>
        <div class="hw-targets"></div>
        <p class="muted">Clear a target to exclude it. OFDM uses the current sample rate and the span of occupied bins, without spectral skirts.</p>
        <button class="from">Use OFDM bandwidth</button>
        <p class="error" role="alert"></p>
      </aside>
    </div>`;
  const $ = (s) => root.querySelector(s),
    list = $('.hw-list');
  $('.card.stack p').textContent = explanation;
  let results;
  const html = control('Export report', () =>
    api.download('sdr-comparison.html', report(req, devices, results), 'text/html'),
  );
  html.className = 'primary';
  api.actions.append(html);
  function inputs() {
    $('.hw-targets').replaceChildren(
      ...fields.map((k) =>
        number(k, req[k], (v) => {
          req[k] = v;
          render(true);
        }),
      ),
    );
  }
  function editor(device, stock) {
    const box = el('div', undefined, 'hw-entry');
    const editable = stock
      ? ['priceEUR', 'evmPct', 'ber']
      : ['minMHz', 'maxMHz', 'bandwidthMHz', 'sampleRateMSps', 'tx', 'rx', 'priceEUR', 'evmPct', 'ber'];
    if (!stock) {
      const label = el('label', 'Radio name', 'field'),
        input = el('input');
      input.value = device.name;
      input.maxLength = 80;
      input.onchange = () => {
        device.name = input.value.trim() || device.name;
        render(true);
      };
      label.append(input);
      box.append(label);
    }
    for (const key of editable)
      box.append(
        number(key, device[key], (value) => {
          device[key] = value;
          render(true);
        }),
      );
    const notes = el('label', 'Conditions & source', 'field'),
      text = el('input');
    text.maxLength = 500;
    text.value = device.notes || '';
    text.placeholder = 'Setup, date or quote';
    text.onchange = () => {
      device.notes = text.value;
      render(true);
    };
    notes.append(text);
    box.append(notes);
    if (stock) {
      const a = el('a', 'Manufacturer data');
      a.href = stock.source;
      a.target = '_blank';
      a.rel = 'noreferrer';
      box.append(a);
    } else
      box.append(
        control('Remove', () => {
          devices.splice(devices.indexOf(device), 1);
          render(true);
        }),
      );
    const input = el('input');
    input.type = 'file';
    input.multiple = true;
    input.hidden = true;
    input.accept = '.sc16,.cf32,.csv,.npy,.sigmf-data,.sigmf-meta';
    const load = control('Check RX file', () => input.click());
    const feedback = el(
      'p',
      'Use a full RX capture of the seeded OFDM frame. Check radio identity and conditions before applying.',
      'muted',
    );
    feedback.style.gridColumn = '1 / -1';
    const apply = control('Use observed values', () => {});
    apply.hidden = true;
    input.onchange = () => {
      if (!input.files.length) return;
      const config = { ...defaults, ...api.get('signal') };
      worker?.terminate();
      const task = (worker = new Worker(new URL('./assessment-worker.mjs', import.meta.url), {
        type: 'module',
      }));
      task.postMessage({ config, files: Array.from(input.files) });
      input.value = '';
      apply.hidden = true;
      feedback.textContent = 'Checking RX…';
      task.onerror = () => {
        feedback.textContent = 'Cannot run capture analysis.';
      };
      task.onmessage = ({ data }) => {
        task.terminate();
        if (task !== worker) return;
        if (data.error) {
          feedback.textContent = data.error;
          return;
        }
        const m = data.metrics;
        const description =
          m.errors +
          ' errors in ' +
          m.bits +
          ' bits' +
          (m.errors === 0
            ? ' · Independent-error 95% BER upper bound ' + zeroErrorBound(m.bits).toExponential(3)
            : '');
        feedback.textContent =
          'Observed EVM ' +
          m.evm.toPrecision(4) +
          '% · BER ' +
          m.ber.toPrecision(4) +
          ' · ' +
          description +
          '. This result only describes this frame. Applying replaces EVM, BER and notes.';
        apply.hidden = false;
        apply.onclick = () => {
          device.evmPct = m.evm;
          device.ber = m.ber;
          device.notes = [
            description,
            config.sampleRate + ' S/s',
            config.fft + ' FFT',
            'seed ' + config.seed,
            data.hash ? 'CF32 SHA-256 ' + data.hash : '',
          ].join(' · ');
          render(true);
        };
      };
    };
    box.append(input, load, apply, feedback);
    return box;
  }
  function render(save, expand) {
    const opened = new Set([...list.children].filter((d) => d.open).map((d) => d.dataset.id));
    const focus = document.activeElement;
    const restore = focus?.closest('.hw-list details');
    const tabIndex = restore ? [...restore.querySelectorAll('input')].indexOf(focus) : -1;
    $('.error').textContent = '';
    try {
      results = compare(req, devices);
      if (save) api.save({ requirements: req, devices });
    } catch (error) {
      $('.error').textContent = error.message;
      results = devices.map((d) => ({ name: d.name, status: 'unknown', checks: [] }));
    }
    html.disabled = !!$('.error').textContent;
    list.replaceChildren();
    results.forEach((r, i) => {
      const device = devices[i],
        stock = profiles.find((p) => p.id === device.id);
      const detail = el('details'),
        head = el('summary'),
        title = el('span'),
        grid = el('div', undefined, 'hw-checks');
      detail.dataset.id = device.id;
      detail.open = opened.has(device.id) || expand === device;
      const issues = r.checks.filter((c) => c.status === r.status && c.status !== 'pass');
      const info = issues.length
        ? issues.map((c) => units[c.key].split(' · ')[0]).join(' · ')
        : 'Declared limits only';
      title.append(el('strong', r.name), el('small', info, 'muted'));
      head.append(title, el('span', labels[r.status], r.status));
      for (const check of r.checks) {
        const cell = el('div');
        cell.append(el('small', units[check.key], 'muted'), el('div', show(check), check.status));
        grid.append(cell);
      }
      detail.append(head, grid, el('h3', stock ? 'Your data' : 'Your profile'), editor(device, stock));
      list.append(detail);
      if (restore?.dataset.id === device.id) detail.querySelectorAll('input')[tabIndex]?.focus();
    });
    $('.add').disabled = devices.length >= 24;
    api.status(
      html.disabled
        ? 'Check values'
        : results.filter((r) => r.status === 'pass').length + ' within entered limits',
    );
  }
  $('.add').onclick = () => {
    const device = { id: crypto.randomUUID?.() ?? 'user-' + Date.now(), name: 'Custom radio' };
    devices.push(device);
    render(true, device);
    list.lastElementChild.querySelector('input').select();
  };
  $('.from').onclick = () => {
    const { sampleRate, fft, guard } = { ...defaults, ...api.get('signal') };
    const edge = Math.min(fft / 2 - 1, Math.floor(fft * (0.5 - guard)));
    req.sampleRateMSps = sampleRate / 1e6;
    req.bandwidthMHz = +((req.sampleRateMSps * (2 * edge + 1)) / fft).toPrecision(8);
    inputs();
    render(true);
  };
  inputs();
  render(false);
  return () => worker?.terminate();
}
