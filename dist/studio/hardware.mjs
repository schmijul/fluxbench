import { bomCSV, hostPayload, lowestCost, summarizeEvidence } from './hardware-planning.mjs';
import { compare, fields, profiles, units } from './hardware-model.mjs';
import { zeroErrorBound } from './assessment.mjs';
import { defaults } from './ofdm.mjs';
import { create, encode } from './project.mjs';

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
const maxRadios = 26;
const money = (v) => (v == null ? 'Quote missing' : '€' + v.toFixed(2));
const compact = (v) => Number(v.toPrecision(5));
function displayValue(check) {
  if (check.key === 'budgetEUR' || typeof check.actual !== 'number') return show(check);
  const x = check.actual;
  return x > 0 && x < 0.001 ? x.toExponential(3) : String(compact(x));
}
function outcome(results) {
  const best = lowestCost(results);
  return best
    ? 'Lowest cost by entered limits · ' + best.name + ' · ' + money(best.bom.totalEUR)
    : 'No complete quote within the requested limits yet.';
}
const explanation =
  'Price ranking uses entered limits. Verify measurement sources and uncertainty before purchase. Actual host throughput, valid clock combinations, EVM and BER depend on the exact setup. Clock limits above 56 MS/s are not recommended for USRPs.';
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
    units[key] ||
      {
        minMHz: 'Minimum · MHz',
        maxMHz: 'Maximum · MHz',
        priceEUR: 'Radio · €',
        unitEUR: 'Unit · €',
        quantity: 'Quantity',
      }[key],
    'field',
  );
  const input = el('input');
  input.type = 'number';
  input.name = key;
  input.placeholder = 'Unknown';
  input.step = ['rx', 'tx', 'quantity'].includes(key) ? '1' : 'any';
  if (key === 'quantity') input.required = true;
  input.min = key === 'quantity' ? '1' : '0';
  if (key === 'ber') input.max = '1';
  input.value = value ?? '';
  input.onchange = () => {
    if (!input.reportValidity()) {
      // Keep the displayed field and the last accepted comparison in sync.
      input.value = value ?? '';
      return;
    }
    value = input.value === '' ? null : input.valueAsNumber;
    change(value);
  };
  label.append(input);
  return label;
}
function show(check) {
  if (check.status === 'unknown') return 'Unknown';
  if (check.key === 'budgetEUR') return money(check.actual);
  return Array.isArray(check.actual) ? check.actual.join(' – ') : String(check.actual);
}
function report(requirements, devices, results) {
  const html = document.implementation.createHTMLDocument('Fluxbench · SDR comparison');
  html.documentElement.lang = 'en';
  const style = el(
    'style',
    'body{max-width:900px;margin:5% auto;font:15px/1.6 system-ui;color:#222}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px;border-bottom:1px solid #ddd}section{break-inside:avoid}body{overflow-wrap:anywhere}pre{white-space:pre-wrap}',
  );
  const meta = el('meta');
  meta.setAttribute('charset', 'utf-8');
  html.head.prepend(meta);
  html.head.append(style);
  html.body.append(el('h1', 'SDR comparison'), el('p', outcome(results)), el('p', explanation));
  if (requirements.sampleBytes)
    html.body.append(
      el('p', 'Shared transport · ' + requirements.sampleBytes + ' bytes per complex sample, payload only.'),
    );
  results.forEach((result, i) => {
    const section = el('section'),
      table = el('table'),
      title = el('tr');
    title.append(...['Requirement', 'Target', 'Device', 'Result', 'Source'].map((t) => el('th', t)));
    table.append(title);
    for (const c of result.checks) {
      const row = el('tr');
      row.append(...[units[c.key], c.required, show(c), labels[c.status], c.source].map((v) => el('td', v)));
      table.append(row);
    }
    const source = profiles.find((p) => p.id === devices[i].id)?.source;
    section.append(
      el('h2', result.name + ' · ' + labels[result.status]),
      table,
      el('p', source || 'User profile'),
      el('p', provenance(devices[i], result)),
      el('p', devices[i].notes || 'No measurement notes.'),
    );
    section.append(el('h3', 'Selected bill of materials · ' + money(result.bom.totalEUR)));
    for (const p of result.bom.lines)
      section.append(
        el(
          'p',
          (p.group ? p.group + ' · ' : '') +
            p.quantity +
            ' × ' +
            p.name +
            ' @ ' +
            money(p.unitEUR) +
            ' = ' +
            money(p.totalEUR),
        ),
      );
    if (devices[i].evidence) {
      const details = el('details');
      details.append(
        el('summary', 'RX observations & calibration'),
        el('pre', JSON.stringify(devices[i].evidence, null, 2)),
      );
      section.append(details);
    }
    html.body.append(section);
  });
  return '<!doctype html>' + html.documentElement.outerHTML;
}
function provenance(device, result) {
  const e = device.evidence,
    values = result.evidence;
  const stock = profiles.find((p) => p.id === device.id);
  const source = stock ? stock.sourceLabel ?? 'Manufacturer limits' : 'User limits';
  const clock = device.clockMHz == null ? '' : ' · ' + device.clockMHz + ' MHz fixed clock';
  const origin = source + clock + ' · Quotes and host capacity supplied by user.';
  if (!e || !values) return origin + ' EVM and BER use entered point values, without uncertainty.';
  const rx = e.receiver;
  return [
    origin,
    'RX profile ' + e.serial + ' · ' + values.origin,
    ...(values.power
      ? [
          values.powerSource +
            ' input power ' +
            compact(values.power.minDbm) +
            ' to ' +
            compact(values.power.maxDbm) +
            ' dBm ± ' +
            compact(values.power.expandedDb) +
            ' dB (k = 2) · ' +
            values.power.reference,
        ]
      : []),
    new Date(e.recordedAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
    e.setup,
    rx.backend +
      ' · ' +
      rx.frequencyHz / 1e6 +
      ' MHz · ' +
      rx.sampleRate / 1e6 +
      ' MS/s · ' +
      rx.gainDb +
      ' dB gain',
    'OFDM ' +
      e.waveform.fft +
      ' FFT · ' +
      e.waveform.modulation +
      ' states · ' +
      values.occupiedMHz +
      ' MHz occupied',
    e.frames.length +
      ' observations · EVM ' +
      compact(values.mean) +
      ' ± ' +
      compact(values.expanded) +
      '% (k = 2) vs simulated ' +
      compact(values.reference) +
      '%',
    values.errors +
      ' errors in ' +
      values.bits +
      ' bits · 95% independent BER upper bound ' +
      compact(values.ber),
    values.compatible
      ? 'RX quality only. Limits use upper values. Verify waveform, gain and setup.'
      : 'Check center, sample rate, occupied bandwidth and channel counts. RX quality unavailable.',
  ].join(' · ');
}

export function mount(root, api) {
  let worker, pending;
  const saved = api.read();
  let req = saved.requirements ?? { ...targets };
  const devices = structuredClone(profiles);
  if (saved.devices) {
    if (!Array.isArray(saved.devices) || saved.devices.length > maxRadios)
      throw new Error('Expected up to ' + maxRadios + ' radio profiles.');
    for (const d of saved.devices) {
      if (
        d.parts != null &&
        (!Array.isArray(d.parts) || d.parts.length > 64 || d.parts.some((p) => !p || typeof p !== 'object'))
      )
        throw Error('Invalid bill of materials.');
      const stock = profiles.some((p) => p.id === d.id) && devices.find((p) => p.id === d.id);
      if (stock) {
        for (const k of [
          'ber',
          'evmPct',
          'noiseFigureDb',
          'dynamicRangeDb',
          'priceEUR',
          'notes',
          'hostMBps',
          'clockMHz',
          'parts',
          'evidence',
        ])
          if (Object.hasOwn(d, k)) stock[k] = d[k] ?? null;
      } else {
        if (typeof d.name !== 'string' || !d.name.trim()) throw new Error('Missing device name.');
        const id = typeof d.id === 'string' && d.id.trim() ? d.id : 'custom-' + devices.length;
        if (devices.some((p) => p.id === id)) throw Error('Duplicate radio ID.');
        devices.push({ ...d, id });
      }
    }
  }
  root.innerHTML = `
    <div class="split hw">
      <section class="stack">
        <article class="card">
          <div class="row"><h2>Radio profiles</h2><button class="add">Add radio</button></div>
          <p class="muted">Expand a radio for its limits, measured performance and kit price.</p>
          <p class="hw-best" role="status"></p><div class="hw-list"></div>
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
        <details class="hw-rf"><summary>Noise and dynamic range</summary><div class="hw-quality"></div></details>
        <p class="muted">Clear a target to exclude it. OFDM uses the current sample rate and the span of occupied bins, without spectral skirts.</p>
        <button class="from">Use OFDM bandwidth</button>
        <details class="hw-transport">
          <summary>Host transport</summary>
          <label class="field">Shared link format
            <select name="sampleBytes">
              <option value="">Skip check</option>
              <option value="2">SC8 · 2 B per IQ</option>
              <option value="4">SC16 · 4 B per IQ</option>
              <option value="8">CF32 · 8 B per IQ</option>
            </select>
          </label>
          <p class="hw-payload muted"></p>
        </details>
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
  const csv = control('Export BOM', () => api.download('radio-kits.csv', bomCSV(results), 'text/csv'));
  api.actions.append(html, csv);
  const format = $('.hw-transport select');
  format.value = req.sampleBytes ?? '';
  $('.hw-transport').open = !!req.sampleBytes;
  format.onchange = () => {
    if (format.value) req.sampleBytes = Number(format.value);
    else delete req.sampleBytes;
    render(true);
  };
  function inputs() {
    const optional = ['noiseFigureDb', 'dynamicRangeDb'];
    const target = (k) =>
      number(k, req[k], (v) => {
        req[k] = v;
        render(true);
      });
    $('.hw-targets').replaceChildren(...fields.filter((k) => !optional.includes(k)).map(target));
    $('.hw-quality').replaceChildren(...optional.map(target));
    if (optional.some((k) => req[k] != null)) $('.hw-quality').parentElement.open = true;
  }
  function kitEditor(device, result) {
    const group = el('details', undefined, 'hw-kit');
    group.append(el('summary', 'Kit & clock · ' + money(result.bom?.totalEUR)));
    const settings = el('div', undefined, 'hw-entry');
    for (const k of ['hostMBps', 'clockMHz'])
      settings.append(
        number(k, device[k], (v) => {
          device[k] = v;
          render(true);
        }),
      );
    group.append(
      settings,
      el(
        'p',
        'Enter measured sustained payload for the chosen link. Specify a fixed clock only when the rate must divide it exactly.',
        'muted',
      ),
    );
    const parts = device.parts ?? [];
    const add = control('Add part', () => {
      device.parts = [...parts, { name: 'Part ' + (parts.length + 1), quantity: 1, unitEUR: null }];
      render(true);
      [...list.children]
        .find((d) => d.dataset.id === device.id)
        ?.querySelector('.hw-part:last-of-type input')
        ?.select();
    });
    add.disabled = parts.length >= 64;
    const bar = el('div', undefined, 'row');
    bar.append(el('h3', 'Bill of materials'), add);
    group.append(bar);
    if (parts.length)
      group.append(
        el(
          'p',
          'Each line is required. Give interchangeable lines the same group to select the lowest priced option. Compare complete line costs.',
          'muted',
        ),
      );
    for (const p of parts) {
      const row = el('div', undefined, 'hw-part');
      for (const k of ['name', 'group']) {
        const label = el('label', k === 'name' ? 'Part or quote' : 'Group', 'field');
        const input = el('input');
        input.value = p[k] ?? '';
        input.maxLength = k === 'name' ? 120 : 64;
        input.placeholder = k === 'name' ? 'Part' : 'Optional';
        input.onchange = () => {
          p[k] = input.value.trim();
          render(true);
        };
        label.append(input);
        row.append(label);
      }
      for (const k of ['quantity', 'unitEUR'])
        row.append(
          number(k, p[k], (v) => {
            p[k] = v;
            render(true);
          }),
        );
      const remove = control('×', () => {
        parts.splice(parts.indexOf(p), 1);
        render(true);
      });
      remove.setAttribute('aria-label', 'Remove ' + p.name);
      row.append(remove);
      group.append(row);
    }
    if (parts.length && result.bom)
      group.append(
        el(
          'p',
          'Selected · ' +
            result.bom.lines.map((p) => p.quantity + ' × ' + p.name + ' · ' + money(p.totalEUR)).join(' / '),
          'muted',
        ),
      );
    return group;
  }
  function editor(device, stock, result) {
    const box = el('div', undefined, 'hw-entry');
    const editable = stock
      ? ['priceEUR', 'evmPct', 'ber', 'noiseFigureDb', 'dynamicRangeDb']
      : [
          'minMHz',
          'maxMHz',
          'bandwidthMHz',
          'sampleRateMSps',
          'tx',
          'rx',
          'priceEUR',
          'evmPct',
          'ber',
          'noiseFigureDb',
          'dynamicRangeDb',
        ];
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
    for (const key of editable) {
      if (device.evidence && (key === 'evmPct' || key === 'ber')) continue;
      box.append(
        number(key, device[key], (value) => {
          device[key] = value;
          render(true);
        }),
      );
    }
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
      const a = el('a', stock.sourceLabel ?? 'Manufacturer data');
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
    function beginReading() {
      if (pending) pending.textContent = 'Previous check canceled.';
      worker?.terminate();
      pending = feedback;
      apply.hidden = true;
    }
    input.onchange = () => {
      if (!input.files.length) return;
      beginReading();
      apply.textContent = 'Use observed values';
      const config = { ...defaults, ...api.get('signal') };
      const task = (worker = new Worker(new URL('./assessment-worker.mjs', import.meta.url), {
        type: 'module',
      }));
      task.postMessage({ config, files: Array.from(input.files) });
      input.value = '';
      apply.hidden = true;
      feedback.textContent = 'Checking RX…';
      task.onerror = () => {
        if (worker !== task) return;
        pending = null;
        feedback.textContent = 'Cannot run capture analysis.';
      };
      task.onmessage = ({ data }) => {
        task.terminate();
        if (task !== worker) return;
        pending = null;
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
          delete device.evidence;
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
    const profile = el('input');
    profile.type = 'file';
    profile.accept = '.json';
    profile.hidden = true;
    const importProfile = control('Import RX profile', () => profile.click());
    importProfile.title = 'Python capture_profile · ' + device.id;
    profile.onchange = async () => {
      const file = profile.files[0];
      if (!file) return;
      profile.value = '';
      beginReading();
      worker = null;
      importProfile.disabled = true;
      try {
        if (file.size > 65536) throw Error('RX profile exceeds 64 KiB.');
        const content = await file.text();
        if (pending !== feedback || worker !== null) return;
        const e = JSON.parse(content);
        // Apply the same structural checks now that a saved project must pass later.
        encode({ ...create(), modules: { hardware: { evidence: e } } });
        const values = summarizeEvidence(e, device.id, req);
        feedback.textContent = provenance({ ...device, evidence: e }, { evidence: values });
        apply.textContent = 'Use RX profile';
        apply.hidden = false;
        apply.onclick = () => {
          device.evidence = e;
          delete device.evmPct;
          delete device.ber;
          render(true);
        };
      } catch (error) {
        if (pending === feedback && worker === null) feedback.textContent = error.message;
      } finally {
        if (pending === feedback && worker === null) pending = null;
        importProfile.disabled = false;
      }
    };
    box.append(input, profile);
    if (!device.evidence) box.append(load);
    box.append(importProfile, apply);
    if (device.evidence) {
      const values = result.evidence;
      const removeProfile = control('Clear RX profile', () => {
        delete device.evidence;
        render(true);
      });
      box.append(removeProfile);
      feedback.textContent = values
        ? values.compatible
          ? 'RX quality only. Limits use upper values across ' + device.evidence.frames.length + ' captures.'
          : 'RX conditions differ. Check the center, sample rate, occupied bandwidth and channel counts.'
        : 'Check profile and target settings.';
      if (values) {
        const details = el('details', undefined, 'hw-provenance');
        details.append(
          el('summary', 'Measurement details'),
          el('p', provenance(device, result), 'muted'),
          el(
            'p',
            'The BER bound assumes independent bit errors. Coding and bursts can invalidate this estimate.',
            'muted',
          ),
        );
        box.append(details);
        if (!values.compatible) {
          const rx = device.evidence.receiver;
          const use = control('Use RX conditions', () => {
            req.frequencyMHz = rx.frequencyHz / 1e6;
            req.sampleRateMSps = rx.sampleRate / 1e6;
            req.bandwidthMHz = values.occupiedMHz;
            inputs();
            render(true);
          });
          use.title = 'Set center, occupied bandwidth and sample rate. Keep channel counts.';
          box.append(use);
        }
      }
    } else {
      feedback.textContent +=
        ' Import repeated observations with radio ID ' + device.id + ' to include uncertainty.';
    }
    box.append(feedback);
    return box;
  }
  function render(save, expand) {
    worker?.terminate();
    pending = worker = null;
    const opened = new Set([...list.children].filter((d) => d.open).map((d) => d.dataset.id));
    const kits = new Set(
      [...list.children].filter((d) => d.querySelector('.hw-kit')?.open).map((d) => d.dataset.id),
    );
    const focus = document.activeElement;
    const restore = focus?.closest('.hw-list > details');
    const tabIndex = restore ? [...restore.querySelectorAll('input')].indexOf(focus) : -1;
    $('.error').textContent = '';
    $('.hw-payload').textContent =
      'Use sustained aggregate payload for simultaneous TX and RX. Allow for protocol overhead in the measured capacity.';
    try {
      results = compare(req, devices);
      if (req.sampleBytes)
        $('.hw-payload').textContent =
          compact(hostPayload(req)) + ' MB/s required. ' + $('.hw-payload').textContent;
      if (save) api.save({ requirements: req, devices });
    } catch (error) {
      $('.error').textContent = error.message;
      results = devices.map((d) => ({ name: d.name, status: 'unknown', checks: [] }));
    }
    csv.disabled = html.disabled = !!$('.error').textContent;
    $('.hw-best').textContent = html.disabled ? $('.error').textContent : outcome(results);
    $('.hw-best').classList.toggle('hw-priced', !!lowestCost(results));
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
        : r.bom?.totalEUR != null
          ? money(r.bom.totalEUR) + ' · Kit total'
          : 'Declared limits only';
      title.append(
        el('strong', r.name),
        el('small', info + ' · RX: ' + (r.origin || 'Missing evidence'), 'muted'),
      );
      head.append(title, el('span', labels[r.status], r.status));
      for (const check of r.checks) {
        const cell = el('div');
        const reading = el('div', displayValue(check), check.status);
        reading.title = show(check) + ' · ' + labels[check.status] + ' · ' + check.source;
        cell.append(el('small', units[check.key], 'muted'), reading);
        grid.append(cell);
      }
      const kit = kitEditor(device, r);
      kit.open = kits.has(device.id);
      detail.append(
        head,
        grid,
        el('h3', stock ? 'Your data' : 'Your profile'),
        editor(device, stock, r),
        kit,
      );
      list.append(detail);
      if (restore?.dataset.id === device.id) detail.querySelectorAll('input')[tabIndex]?.focus();
    });
    $('.add').disabled = devices.length >= maxRadios;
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
