import {
  defaults,
  deviceLabel,
  portGroup,
  deviceFiles,
  parseTouchstone,
  sweepNetwork,
  db,
  exportTouchstone,
  maxFile,
  matchInput,
} from './network-core.mjs';

const names = { line: 'Line', L: 'Inductor', C: 'Capacitor', R: 'Resistor', pad: 'Pad', file: 'Touchstone' };
const units = { line: 'mm', L: 'nH', C: 'pF', R: 'Ω', pad: 'dB' };
const copy = (x) => JSON.parse(JSON.stringify(x));
function fmt(x, n = 2) {
  if (x == null || Number.isNaN(x)) return '—';
  if (!Number.isFinite(x)) return x < 0 ? '−∞' : '∞';
  if (Math.abs(x) > 1e8) return x.toExponential(2);
  return Number(x.toFixed(n)).toString();
}
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const options = (list, current) =>
  list
    .map(
      ([id, text]) =>
        `<option value="${id}" ${String(id) === String(current) ? 'selected' : ''}>${text}</option>`,
    )
    .join('');
const number = (key, label, value, min = 0, max = '') =>
  `<label class="field">${label}<input type="number" step="any" min="${min}" max="${max}" data-key="${key}" value="${esc(value)}"></label>`;
const paths = ['S11', 'S21', 'S12', 'S22'];
const xy = ([r, i]) => [130 + r * 106, 130 - i * 106];
const point = ([x, y]) => x.toFixed(2) + ',' + y.toFixed(2);
const pin = ([x, y], color = 'var(--accent)') =>
  `<circle cx="${x}" cy="${y}" r="5" stroke="var(--panel)" stroke-width="2" fill="${color}"/>`;
function trace(values, color = 'var(--accent)') {
  let d = '',
    pen = 'M';
  for (const z of values) {
    if (z) {
      d += pen + point(z);
      pen = 'L';
    } else pen = 'M';
  }
  return `<path d="${d}" stroke="${color}" stroke-width="2" stroke-linejoin="round" fill="none" vector-effect="non-scaling-stroke"/>`;
}
function smithGrid() {
  let grid = '<path d="M24 130h212"/>';
  for (const v of [0.2, 0.5, 1, 2, 5]) {
    const x = 130 + (106 * v) / (1 + v);
    grid += `<circle cx="${x}" cy="130" r="${106 / (1 + v)}"/>`;
    for (const sign of [-1, 1]) grid += `<circle cx="236" cy="${130 + (sign * 106) / v}" r="${106 / v}"/>`;
  }
  return `<defs><clipPath id="net-clip"><circle cx="130" cy="130" r="106"/></clipPath></defs>
    <g stroke="var(--line)" fill="none" clip-path="url(#net-clip)">${grid}</g>
    <circle cx="130" cy="130" r="106" fill="none" stroke="var(--muted)" stroke-opacity=".5"/>
    <circle cx="130" cy="130" r="2" fill="var(--muted)"/>
    <text x="12" y="134">0</text><text x="240" y="134">∞</text>
    <text x="130" y="15" text-anchor="middle">+j</text><text x="130" y="253" text-anchor="middle">−j</text>`;
}
function graph(rows, view, param, index) {
  const phase = view === 'phase',
    delay = view === 'delay';
  const traces = view === 'pair' ? [0, 1] : [param];
  const values = traces.map((i) =>
    rows.map((r) => {
      if (delay) return r.delay;
      const z = r.s[i];
      if (phase) return Math.hypot(...z) ? (Math.atan2(z[1], z[0]) * 180) / Math.PI : null;
      return Math.max(db(z), -120);
    }),
  );
  const valid = values.flat().filter(Number.isFinite);
  let min = 0,
    max = 1;
  if (phase) {
    min = -180;
    max = 180;
  } else if (valid.length) {
    const step = delay ? Math.max(0.001, (Math.max(...valid) - Math.min(...valid)) / 8) : 5;
    min = Math.floor(Math.min(...valid) / step) * step;
    max = Math.ceil(Math.max(...valid) / step) * step;
    if (min === max) {
      min -= step;
      max += step;
    }
  }
  const x = (i) => (rows.length === 1 ? 290 : 58 + (i * 464) / (rows.length - 1));
  const y = (v) => 22 + (190 * (max - v)) / (max - min);
  let grid = '';
  for (let i = 0; i < 5; i++) {
    const t = i / 4,
      value = max - (max - min) * t;
    const hz = rows[0].hz + (rows.at(-1).hz - rows[0].hz) * t;
    grid += `<path d="M58 ${y(value)}h464" stroke="var(--line)"/>
      <text x="48" y="${y(value) + 4}" text-anchor="end">${fmt(value, delay ? 4 : 2)}</text>`;
    if (rows.length > 1 || i === 2)
      grid += `<text x="${58 + t * 464}" y="234" text-anchor="middle">${fmt(hz / 1e6, 3)}</text>`;
  }
  let curves = '';
  values.forEach((v, i) => {
    const color = i ? 'var(--good)' : 'var(--accent)';
    const coords = [];
    v.forEach((value, k) => {
      if (phase && k && Math.abs(value - v[k - 1]) > 180) coords.push(null);
      coords.push(value == null ? null : [x(k), y(value)]);
    });
    curves += trace(coords, color);
    if (v[index] != null) curves += pin([x(index), y(v[index])], color);
  });
  const unit = delay ? 'ns' : phase ? '°' : 'dB';
  return `<svg role="img" aria-label="Frequency response in ${unit}. Select a point to move the marker" viewBox="0 0 558 260" data-plot="response">
    ${grid}<text x="48" y="10" text-anchor="end">${unit}</text><text x="290" y="255" text-anchor="middle">MHz</text>
    <path d="M${x(index)} 22v190" stroke="var(--muted)" stroke-dasharray="4 4"/>${curves}</svg>
    <div class="net-legend">${traces.map((p, i) => `<span>${paths[p]} ${fmt(values[i][index], delay ? 4 : 2)} ${unit}</span>`).join('')}</div>`;
}

function symbols(s) {
  const shunt = s.shunt ?? s.type === 'C';
  const line = '<path d="M0 16h12m24 0h12"/>';
  const content = {
    L: '<path d="M12 16a4 5 0 0 1 8 0a4 5 0 0 1 8 0a4 5 0 0 1 8 0"/>',
    C: '<path d="M12 16h9m0 -9v18m6 -18v18m0 -9h9"/>',
    R: '<path d="M12 16l2 -6 4 12 4 -12 4 12 4 -12 4 12 2 -6"/>',
    line: '<path d="M12 16h24M12 11h24M12 21h24"/>',
    pad: '<path d="M12 9h24v14H12zM17 16h14"/>',
    file: '<path d="M12 7h24v18H12zM16 20h4l3 -8h3l3 8h3"/>',
  };
  return `<svg viewBox="0 0 48 32" width="48" height="32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
     ${shunt ? '<path d="M0 2h48M16 30h16"/><g transform="translate(24,16) scale(.8,.58) rotate(90) translate(-24,-16)">' : ''}
     ${line}${content[s.type]}${shunt ? '</g>' : ''}</svg>`;
}

export function mount(root, api) {
  let config = copy({ ...defaults, ...api.read() });
  let active = 0,
    param = 0,
    view = 'pair',
    rows = [],
    mark = 0,
    alive = true,
    replace = false,
    expanded = false;
  const $ = (q) => root.querySelector(q);
  const action = document.createElement('div');
  action.className = 'row';
  action.innerHTML =
    '<button data-cmd="export">Export .s2p</button><button class="primary" data-cmd="import">Import Touchstone</button>';
  api.actions.append(action);
  root.innerHTML = `<div class="net-app stack">
    <input type="file" hidden id="net-input"><input type="file" hidden id="net-attach">
    <div role="alert" class="net-error" hidden></div>
    <div class="net-plots">
      <section class="card">
        <div class="row"><h3>Frequency response</h3>
        <select aria-label="Response" id="net-view"></select>
        <select aria-label="Parameter" id="net-param"></select></div>
        <div class="net-response"></div>
      </section>
      <section class="card"><div class="row"><h3>Smith chart</h3><span class="muted" id="net-imp"></span></div>
        <div class="net-smith"></div>
      </section>
      <section class="card net-marker">
        <div class="row"><h3>Marker</h3><span class="muted">MHz</span></div>
        <input aria-label="Marker frequency in MHz" type="number" step="any" id="net-f">
        <input aria-label="Marker position" type="range" min="0" id="net-index">
        <dl></dl>
      </section>
    </div>
    <section class="card net-chain">
      <div class="row"><h3>Signal path</h3>
        <button data-cmd="match" title="Prepend an ideal single-frequency LC match">Match at marker</button>
        <button data-cmd="span">Sweep settings</button>
        <select aria-label="Add stage" id="net-add"><option value="">+ Add stage</option>${options(Object.entries(names))}</select>
      </div>
      <div id="net-span" class="row" hidden></div>
      <div id="net-list"></div>
      <div id="net-edit" class="row"></div>
      <details><summary>Model &amp; limits</summary>
      <p>Linear small-signal model. Stages run left to right with a matched termination, unless the last device is a one-port load. The Smith chart displays S11 inside the unit circle. Group delay uses adjacent phase differences. Increase resolution to keep phase steps below 180°. Magnitude plots floor at −120 dB. The return loss display caps at 120 dB. Marker snaps to the nearest sweep point.</p>
      <p>Import Touchstone replaces the path. To append, drop a .sNp file here or use Add stage. Match at marker inserts an ideal L-section at the input and optimizes only the selected frequency. Supports full S data, RI, MA and DB with a single real reference impedance in Touchstone v1 and v2. Complex values interpolate linearly within their data range. Unselected ports default to the file reference. Port connections can override these loads or join ports across files. All stages adapt to the sweep impedance. Invert a fixture to de-embed it in cascade. No fixture or measurement uncertainty is included.</p>
      <button data-cmd="csv">Export sweep CSV</button> <button data-cmd="reset">Restore example</button></details>
    </section>
  </div>`;
  const error = (message) => {
    $('.net-error').hidden = !message;
    $('.net-error').textContent = message;
  };
  const path = () => config.stages[active];
  function preview() {
    const r = rows[mark];
    if (!r) return;
    const { z, il, rl, vswr, k, delta, delay } = r;
    $('#net-f').value = +(r.hz / 1e6).toPrecision(12);
    $('#net-index').value = mark;
    $('.net-response').innerHTML = graph(rows, view, param, mark);
    $('#net-imp').textContent = 'S11 · ' + config.z0 + ' Ω';
    const smith = rows.map(({ s }) => xy(s[0]));
    $('.net-smith').innerHTML =
      `<svg role="img" aria-label="S11 Smith chart. Select the trace to move the marker" viewBox="0 0 260 260" data-plot="smith">${smithGrid()}
      <g clip-path="url(#net-clip)">${trace(smith)}${pin(smith[mark])}</g></svg>
      <div class="net-legend">Zin ${!z ? '∞' : fmt(z[0]) + (z[1] < 0 ? ' − j' : ' + j') + fmt(Math.abs(z[1]))} Ω</div>`;
    const fields = [
      ['Return loss', (rl > 120 ? '≥ 120' : fmt(rl)) + ' dB'],
      ['VSWR', fmt(vswr)],
    ];
    if (r.s.length === 4)
      fields.push(
        ['Insertion loss', fmt(il) + ' dB'],
        ['Group delay', delay == null ? '—' : fmt(delay, 4) + ' ns'],
        ['Rollett K', fmt(k, 6)],
        ['|Δ|', fmt(delta, 4)],
      );
    $('.net-marker dl').innerHTML = fields
      .map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`)
      .join('');
  }
  function restoreMarker(mhz) {
    const pos =
      rows.length === 1 ? 0 : ((mhz - config.start) * (rows.length - 1)) / (config.stop - config.start);
    mark = Math.min(rows.length - 1, Math.max(0, Math.round(pos) || 0));
    config.marker = rows[mark].hz / 1e6;
    preview();
  }
  function connections(s, devices, ports) {
    const links = s.connections ?? [],
      input = s.input ?? 1,
      output = s.output ?? 2;
    const available = ports
      .map(({ label }, i) => [i + 1, label])
      .filter(([id]) => id !== input && id !== output);
    const devicesList =
      devices.length === 1
        ? ''
        : deviceFiles(s)
            .map(
              (file, i) =>
                '<span>' + deviceLabel(i) + ' · ' + esc(file.name) + ' · ' + devices[i].z0 + ' Ω</span>',
            )
            .join('');
    const fields = available
      .map(([port, label]) => {
        const item = links.find((e) => e.port === port || (e.kind === 'link' && e.target === port));
        const connection =
          item?.kind === 'link'
            ? 'to' + (item.port === port ? item.target : item.port)
            : (item?.kind ?? 'matched');
        const opts = [
          ['matched', 'Matched · ' + ports[port - 1].z0 + ' Ω'],
          ['open', 'Open'],
          ['short', 'Short'],
          ['load', 'Load · R + jX'],
        ];
        for (const [id, title] of available) {
          if (
            id === port ||
            links.some((e) => e !== item && (e.port === id || (e.kind === 'link' && e.target === id)))
          )
            continue;
          opts.push(['to' + id, 'Link to ' + title]);
        }
        return (
          '<div class="row"><label class="field">Port ' +
          label +
          '<select data-port="' +
          port +
          '">' +
          options(opts, connection) +
          '</select></label>' +
          (connection === 'load'
            ? ['resistance', 'reactance']
                .map(
                  (key, i) =>
                    '<label class="field">' +
                    (i ? 'X' : 'R') +
                    ' · Ω<input type="number" step="any" data-port="' +
                    port +
                    '" data-load="' +
                    key +
                    '" value="' +
                    esc(item[key]) +
                    '"></label>',
                )
                .join('')
            : '') +
          '</div>'
        );
      })
      .join('');
    return (
      '<details class="net-ports" ' +
      (expanded ? 'open' : '') +
      '><summary>Port connections' +
      (links.length ? ' · ' + links.length : '') +
      '</summary><div class="stack">' +
      (devicesList ? '<div class="net-devices">' + devicesList + '</div>' : '') +
      '<div class="net-terminations">' +
      fields +
      '</div><div class="row">' +
      (ports.length < 32 ? '<button data-cmd="attach">Add Touchstone to group</button>' : '') +
      (devices.length > 1
        ? '<button data-cmd="detach">Remove ' + deviceLabel(devices.length - 1) + '</button>'
        : '') +
      (links.length ? '<button data-cmd="clearLinks">Match spare ports</button>' : '') +
      '</div><p>Each port accepts one connection. Links are ideal. Loads use constant complex impedance across the sweep. Newly added files start matched.</p></div></details>'
    );
  }
  function inspector() {
    const offset = $('#net-list').scrollLeft;
    $('#net-span').innerHTML =
      number('start', 'Start · MHz', config.start) +
      number('stop', 'Stop · MHz', config.stop) +
      number('count', 'Points', config.count, 2, 4001) +
      number('z0', 'Reference · Ω', config.z0) +
      '<button data-cmd="range">Fit files</button>';
    $('#net-list').innerHTML =
      '<span>In</span>' +
      config.stages
        .map((s, i) => {
          const label = s.type === 'file' ? s.name : fmt(s.value, 6) + ' ' + units[s.type];
          return `<button data-stage="${i}" aria-pressed="${active === i}" title="${esc(label)}">${symbols(s)}<span>${s.inverse ? 'Inv · ' : ''}${esc(label)}</span></button>`;
        })
        .join('') +
      '<span>' +
      (rows[0].s.length === 1 ? 'Load' : 'Out') +
      '</span>';
    $('#net-list').scrollLeft = offset;
    const s = path();
    const edit = $('#net-edit');
    edit.hidden = !s;
    if (!s) return;
    let fields = '',
      extra = '',
      load = false;
    if (s.type === 'file') {
      const group = portGroup(s),
        file = group.devices[0],
        ports = group.ports.map(({ label }, i) => [i + 1, label]);
      load = ports.length === 1;
      extra = connections(s, group.devices, group.ports);
      fields = `<span class="muted">${fmt(file.rows[0].hz / 1e6, 6)}–${fmt(file.rows.at(-1).hz / 1e6, 6)} MHz · ${file.z0} Ω</span>`;
      if (group.devices.length > 1)
        fields = '<span class="muted">' + group.devices.length + ' files · ' + ports.length + ' ports</span>';
      if (ports.length > 1)
        fields += ['input', 'output']
          .map(
            (key, i) =>
              `<label class="field">Port ${i ? 'out' : 'in'}<select data-key="${key}">${options(ports, s[key] ?? i + 1)}</select></label>`,
          )
          .join('');
    } else {
      fields = number('value', names[s.type] + ' · ' + units[s.type], s.value);
      if (s.type === 'line')
        fields +=
          number('ohms', 'Z · Ω', s.ohms) +
          number('velocity', 'Velocity factor', s.velocity, 0, 1) +
          number('loss', 'Loss · dB/m', s.loss);
      if (['R', 'C', 'L'].includes(s.type))
        fields += `<label class="field">Connection<select data-key="shunt">${options(
          [
            [0, 'Series'],
            [1, 'Shunt'],
          ],
          +(s.shunt ?? s.type === 'C'),
        )}</select></label>`;
    }
    edit.innerHTML =
      fields +
      `<label class="row"><input type="checkbox" data-key="inverse" ${load ? 'disabled' : ''} ${s.inverse ? 'checked' : ''}> Invert</label>
      <div class="row net-moves"><button aria-label="Move earlier" data-cmd="back" ${active ? '' : 'disabled'}>←</button><button aria-label="Move later" data-cmd="forward" ${active < config.stages.length - 1 ? '' : 'disabled'}>→</button><button data-cmd="remove">Remove</button></div>` +
      extra;
    if (extra) {
      const details = edit.querySelector('.net-ports');
      details.ontoggle = () => {
        if (details.isConnected) expanded = details.open;
      };
    }
  }
  function render() {
    const ports = rows[0].s.length;
    if (ports === 1) {
      param = 0;
      if (!['phase', 'db'].includes(view)) view = 'db';
    }
    $('#net-view').innerHTML = options(
      ports === 1
        ? [
            ['db', 'Magnitude'],
            ['phase', 'Phase'],
          ]
        : [
            ['pair', 'S11 + S21'],
            ['db', 'Magnitude'],
            ['phase', 'Phase'],
            ['delay', 'Group delay'],
          ],
      view,
    );
    $('#net-param').hidden = ports === 1 || view === 'pair' || view === 'delay';
    $('#net-param').innerHTML = options(
      paths.map((s, i) => [i, s]),
      param,
    );
    $('#net-index').max = rows.length - 1;
    $('#net-index').disabled = rows.length === 1;
    action.querySelector('[data-cmd=export]').textContent = 'Export .s' + Math.sqrt(ports) + 'p';
    inspector();
    restoreMarker(config.marker);
  }
  function change(fn) {
    const previous = copy(config),
      oldActive = active;
    error('');
    try {
      fn();
      rows = sweepNetwork(config);
    } catch (e) {
      config = previous;
      active = oldActive;
      error(e.message);
      render();
      return;
    }
    render();
    if (active !== oldActive || previous.stages.length !== config.stages.length) {
      const strip = $('#net-list'),
        selected = strip.querySelector('[aria-pressed=true]');
      if (selected) {
        const rect = selected.getBoundingClientRect(),
          parent = strip.getBoundingClientRect();
        strip.scrollLeft +=
          Math.max(0, rect.right - parent.right + 8) + Math.min(0, rect.left - parent.left - 8);
      }
    }
    api.save(copy(config));
  }
  function fit() {
    const files = config.stages
      .filter((s) => s.type === 'file')
      .flatMap(deviceFiles)
      .map((s) => parseTouchstone(s.name, s.data));
    if (!files.length) throw Error('Import a Touchstone file to fit the sweep.');
    config.start = Math.max(...files.map((f) => f.rows[0].hz)) / 1e6;
    config.stop = Math.min(...files.map((f) => f.rows.at(-1).hz)) / 1e6;
    if (config.start > config.stop) throw Error('Files have no shared frequency range.');
    config.marker = (config.start + config.stop) / 2;
  }
  async function load(file, replacePath = false, attachTo = null) {
    if (!file) return;
    try {
      if (file.size > maxFile) throw Error('Choose a Touchstone file of at most 600 kB.');
      const data = await file.text();
      if (!alive) return;
      const parsed = parseTouchstone(file.name, data);
      if (attachTo && path() !== attachTo) throw Error('Select the file stage again.');
      change(() => {
        if (attachTo) {
          (attachTo.devices ??= []).push({ name: file.name, data });
          expanded = true;
          fit();
          return;
        }
        expanded = false;
        if (replacePath) config.stages = [];
        const terminated = !replacePath && rows[0].s.length === 1;
        if (terminated && parsed.n === 1)
          throw Error('The path already has a load. Remove it or link the new load to a spare port.');
        if (!config.stages.length) config.z0 = parsed.z0;
        active = config.stages.length - Number(terminated);
        config.stages.splice(active, 0, { type: 'file', data, name: file.name });
        fit();
      });
    } catch (e) {
      error(e.message);
    }
  }
  function click(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const { stage, cmd } = button.dataset;
    if (stage != null) {
      expanded = false;
      active = Number(stage);
      inspector();
      $('#net-list [aria-pressed=true]').focus({ preventScroll: true });
      return;
    }
    if (cmd === 'span') $('#net-span').hidden = !$('#net-span').hidden;
    if (cmd === 'csv') {
      const header =
        'Hz,S11_dB,S21_dB,S12_dB,S22_dB,Zin_real_ohm,Zin_imag_ohm,RL_dB,VSWR,IL_dB,delay_ns,K,delta_mag';
      const data = rows.map(({ hz, s, z, rl, vswr, il, delay, k, delta }) =>
        [
          hz,
          ...paths.map((_, i) => (s[i] ? db(s[i]) : null)),
          z?.[0],
          z?.[1],
          rl,
          vswr,
          il,
          delay,
          k,
          delta,
        ].join(','),
      );
      api.download('network-sweep.csv', [header, ...data].join('\n') + '\n', 'text/csv');
    }
    if (cmd === 'export')
      api.download(
        'fluxbench.s' + Math.sqrt(rows[0].s.length) + 'p',
        exportTouchstone(rows, config.z0),
        'text/plain',
      );
    if (cmd === 'import') {
      replace = true;
      $('#net-input').click();
    }
    if (cmd === 'attach') $('#net-attach').click();
    if (cmd === 'clearLinks')
      change(() => {
        delete path().connections;
      });
    if (cmd === 'detach')
      change(() => {
        const s = path();
        s.devices.pop();
        const n = portGroup(s).ports.length;
        s.connections = (s.connections ?? []).filter(
          (entry) => entry.port <= n && (entry.kind !== 'link' || entry.target <= n),
        );
        if ((s.input ?? 1) > n || (s.output ?? 2) > n) {
          delete s.input;
          delete s.output;
          s.connections = s.connections.filter(
            (entry) => entry.port > 2 && (entry.kind !== 'link' || entry.target > 2),
          );
        }
        if (n === 1) delete s.inverse;
        fit();
      });
    if (cmd === 'match')
      change(() => {
        const stages = matchInput(rows[mark], config.z0);
        if (!stages.length) throw Error('The input is already matched at the marker.');
        config.stages.unshift(...stages);
        active = 0;
      });
    if (cmd === 'range') change(fit);
    if (cmd === 'remove')
      change(() => {
        config.stages.splice(active, 1);
        active = Math.max(0, active - 1);
      });
    if (cmd === 'reset')
      change(() => {
        config = copy(defaults);
        active = 0;
      });
    if (['back', 'forward'].includes(cmd))
      change(() => {
        const index = active + (cmd === 'back' ? -1 : 1);
        const s = config.stages.splice(active, 1)[0];
        config.stages.splice(index, 0, s);
        active = index;
      });
  }
  function input({ target: t }) {
    const k = t.dataset.key;
    if (t.id === 'net-index') {
      config.marker = rows[mark].hz / 1e6;
      api.save(copy(config));
    }
    if (t.id === 'net-f') {
      if (!t.value || +t.value < config.start || +t.value > config.stop) {
        error('Choose a marker within the sweep.');
        preview();
        return;
      }
      error('');
      restoreMarker(+t.value);
      api.save(copy(config));
    }
    if (t.id === 'net-attach') {
      load(t.files[0], false, path());
      t.value = '';
    }
    if (t.dataset.port) {
      expanded = true;
      change(() => {
        const s = path(),
          port = +t.dataset.port,
          key = t.dataset.load;
        if (key) {
          if (!t.value) throw Error('Enter a load value.');
          s.connections.find((e) => e.port === port)[key] = t.valueAsNumber;
          return;
        }
        const links = (s.connections ?? []).filter(
          (e) => e.port !== port && (e.kind !== 'link' || e.target !== port),
        );
        if (t.value.startsWith('to')) links.push({ port, kind: 'link', target: +t.value.slice(2) });
        else if (t.value === 'load')
          links.push({ port, kind: 'load', resistance: portGroup(s).ports[port - 1].z0, reactance: 0 });
        else if (t.value !== 'matched') links.push({ port, kind: t.value });
        s.connections = links;
      });
    }
    if (t.id === 'net-input') {
      load(t.files[0], replace);
      t.value = '';
    }
    if (t.id === 'net-view') {
      view = t.value;
      if (view === 'delay') param = 1;
      render();
    }
    if (t.id === 'net-param') {
      param = +t.value;
      preview();
    }
    if (t.id === 'net-add') {
      const type = t.value;
      t.value = '';
      if (type === 'file') {
        replace = false;
        expanded = false;
        $('#net-input').click();
      } else if (type)
        change(() => {
          const stage =
            type === 'line' ? copy(defaults.stages[0]) : { type, value: { C: 1, L: 2, R: 50, pad: 3 }[type] };
          active = config.stages.length - (rows[0].s.length === 1 ? 1 : 0);
          config.stages.splice(active, 0, stage);
        });
    }
    if (k)
      change(() => {
        if (!t.value && t.type === 'number') throw Error('Enter a value.');
        const obj = t.closest('#net-span') ? config : path();
        if (k === 'input' && +t.value === (obj.output ?? 2)) obj.output = obj.input ?? 1;
        if (k === 'output' && +t.value === (obj.input ?? 1)) obj.input = obj.output ?? 2;
        obj[k] = k === 'inverse' ? t.checked : k === 'shunt' ? !!+t.value : +t.value;
      });
  }
  function plotClick(e) {
    const svg = e.target.closest('svg[data-plot]');
    if (!svg) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    let index = Math.min(rows.length - 1, Math.max(0, Math.round(((p.x - 58) / 464) * (rows.length - 1))));
    if (svg.dataset.plot === 'smith') {
      let best = Infinity;
      rows.forEach(({ s }, i) => {
        const [x, y] = xy(s[0]),
          distance = Math.hypot(p.x - x, p.y - y);
        if (distance < best) {
          best = distance;
          index = i;
        }
      });
    }
    restoreMarker(rows[index].hz / 1e6);
    api.save(copy(config));
  }
  try {
    rows = sweepNetwork(config);
    render();
  } catch (e) {
    error('Cannot display saved network. ' + e.message + ' Showing the example.');
    config = copy(defaults);
    rows = sweepNetwork(config);
    render();
  }
  const app = $('.net-app');
  $('#net-index').oninput = (e) => {
    mark = +e.target.value;
    preview();
  };
  app.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.type === 'number') e.target.blur();
  });
  app.addEventListener('change', input);
  app.addEventListener('click', click);
  app.addEventListener('click', plotClick);
  action.addEventListener('click', click);
  app.ondragover = (e) => e.preventDefault();
  app.ondrop = (e) => {
    e.preventDefault();
    load(e.dataTransfer.files[0]);
  };
  return () => {
    alive = false;
    action.remove();
  };
}
