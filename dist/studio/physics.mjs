import { mountFullWave } from './physics-fullwave.mjs';
import { touchstone } from './physics-board.mjs';
import { fmt, chart, thermalMap, potentialMap } from './physics-plot.mjs';

export const defaults = {
  mode: 'harmonic',
  freq: 915,
  rs: 50,
  rl: 50,
  peak: 2,
  g2: 3,
  g3: 12,
  cap: 1,
  order: 9,
  excitation: 'am',
  beat: 0.5,
  depth: 65,
  width: 1.55,
  height: 0.8,
  length: 36,
  er: 4.2,
  tangent: 0.017,
  copper: 35,
  route: null,
  boardW: 60,
  boardH: 40,
  boardT: 1.6,
  patch: 6,
  ambient: 25,
  limit: 105,
  conductivity: 8,
  convection: 12,
  capacity: 1.8,
  junction: 8,
  time: 300,
  power: 1,
  heater: 'custom',
  topology: 'single',
  bridge: 25,
  rl2: 75,
  cap2: 2,
  quadratic2: 1,
  cubic2: 6,
  boardModel: 'plate',
  coreK: 0.3,
  tcr: 3900,
  viaCount: 4,
  secondPower: 0.2,
  fieldMHz: 2400,
  coupon: null,
};
const names = {
  freq: 'Carrier · MHz',
  rs: 'Source · Ω',
  rl: 'Load · Ω',
  peak: 'Drive · V peak',
  g2: 'g₂ · mA/V²',
  g3: 'g₃ · mA/V³',
  cap: 'Shunt C · pF',
  order: 'Harmonics',
  excitation: 'Waveform',
  beat: 'Modulation · MHz',
  depth: 'AM depth · %',
  width: 'Trace width · mm',
  length: 'Path length · mm',
  height: 'To plane · mm',
  er: 'Relative ε',
  tangent: 'Loss tangent',
  copper: 'Copper · µm',
  boardW: 'Width · mm',
  boardH: 'Height · mm',
  boardT: 'Thickness · mm',
  patch: 'Source side · mm',
  ambient: 'Ambient · °C',
  limit: 'Limit · °C',
  conductivity: 'In-plane · W/mK',
  convection: 'Per face · W/m²K',
  capacity: 'Heat · MJ/m³K',
  junction: 'Junction · K/W',
  time: 'Duration · s',
  power: 'Dissipation · W',
  heater: 'Heat source',
  topology: 'Topology',
  bridge: 'Coupling · Ω',
  rl2: 'Load 2 · Ω',
  cap2: 'C₂ · pF',
  quadratic2: 'g₂ B · mA/V²',
  cubic2: 'g₃ B · mA/V³',
  boardModel: 'Board model',
  coreK: 'Core · W/mK',
  tcr: 'TCR · ppm/K',
  viaCount: 'Vias at A',
  secondPower: 'Power B · W',
  fieldMHz: 'Centre · MHz',
};
const menus = {
  excitation: { am: 'AM tone', ofdm: 'OFDM lab · current settings' },
  topology: { single: 'Single load', pair: 'Two coupled loads' },
  boardModel: { plate: 'Uniform plate', layers: 'Copper / core / copper' },
  heater: { custom: 'Fixed power', load: 'Harmonic balance · load power' },
};
const modes = {
  harmonic: [
    'Harmonic balance',
    'Load response',
    'topology freq peak rs rl cap order',
    'g2 g3',
    'A sinusoidal source drives a parallel R–C load with additional current g₂v² + g₃v³. The residual checks current balance beyond the selected harmonic order.',
  ],
  envelope: [
    'Envelope',
    'Envelope magnitude',
    'excitation beat depth freq peak',
    'rs rl cap g3',
    'A single carrier with cubic compression and capacitor memory. The envelope model omits quadratic current and higher harmonics.',
  ],
  line: [
    'Microstrip',
    'Trace potential',
    'freq length width height er copper',
    'tangent',
    'A 2D electrostatic solution with a thin strip and an ideal return plane. Copper thickness affects loss only. The 50 Ω sweep includes impedance steps and estimated skin and dielectric loss.',
  ],
  fields: ['3D fields'],
  thermal: [
    'Thermal',
    'Warm-up',
    'boardModel heater power time ambient limit',
    'boardW boardH boardT patch conductivity convection capacity junction',
    'A square heat source at the centre of a uniform plate. Both faces cool by convection. Junction temperature includes a static junction-to-board resistance.',
  ],
};
const exportData = {
  harmonic: [
    'harmonics.csv',
    'Frequency_Hz,Peak_V,Phase_deg,Relative_dBc',
    (r) => r.harmonics.map((h) => [h.hz, h.peak, h.angle, h.relative]),
  ],
  envelope: ['envelope.csv', 'Time_us,Source_V,Output_V,I_V,Q_V', (r) => r.samples],
  thermal: ['warmup.csv', 'Time_s,Patch_C,Junction_C', (r) => r.warmup],
  line: [
    'network.csv',
    'Frequency_Hz,S11_re,S11_im,S21_re,S21_im,S12_re,S12_im,S22_re,S22_im',
    (r) => r.sweep,
  ],
};
function metrics(c, r) {
  if (c.mode === 'harmonic')
    return [
      ['Fundamental', r.fundamental, 'V pk'],
      ['THD', c.order > 1 ? r.thd : null, '%'],
      ['Load power', 1e3 * r.dissipation, 'mW'],
      ['KCL residual', r.truncation, '%'],
    ];
  if (c.mode === 'envelope')
    return [
      ['Fitted gain', r.gain, 'dB'],
      ['Residual EVM', r.distortion, '%'],
      ['Power in R', 1e3 * r.p1, 'mW'],
      ['Sample rate', r.fs * 1e-6, 'MS/s'],
    ];
  if (c.mode === 'thermal' && c.boardModel === 'layers')
    return [
      ['Peak junction', r.temperature, '°C'],
      ['Steady state', r.steady, '°C'],
      ['Steady load', r.steadyPower, 'W'],
      ['Heat imbalance', r.balanceError, 'W'],
    ];
  if (c.mode === 'thermal')
    return [
      ['Junction', r.temperature, '°C'],
      ['Steady state', r.steady, '°C'],
      ['Thermal R', r.resistance, 'K/W'],
      ['Power limit', r.maxPower, 'W'],
    ];
  const s = r.sweep[50];
  return [
    [r.sections > 1 ? 'First section' : 'Impedance', r.impedance, 'Ω'],
    ['Delay', r.delay * 1e12, 'ps'],
    ['S₁₁', 20 * Math.log10(Math.hypot(s[1], s[2])), 'dB'],
    ['S₂₁', 20 * Math.log10(Math.hypot(s[3], s[4])), 'dB'],
  ];
}
const table = (heads, rows) =>
  '<div class="ph-table"><table><thead><tr>' +
  heads.map((h) => '<th>' + h + '</th>').join('') +
  '</tr></thead><tbody>' +
  rows.map((r) => '<tr>' + r.map((v) => '<td>' + v + '</td>').join('') + '</tr>').join('') +
  '</tbody></table></div>';

function details(c, r) {
  if (c.mode === 'harmonic') {
    const values = r.harmonics
      .slice(1)
      .map((v, i) => [i + 1, fmt(v.peak * 1e3), fmt(v.angle), fmt(v.relative)]);
    return (
      '<p>DC offset ' +
      fmt(r.dc * 1e3) +
      ' mV · ' +
      r.iterations +
      ' Newton steps</p>' +
      (r.loads.length === 2
        ? '<p>Load A ' +
          fmt(r.loads[0] * 1000) +
          ' mW · load B ' +
          fmt(r.loads[1] * 1000) +
          ' mW · coupling ' +
          fmt(r.bridgePower * 1000) +
          ' mW · power balance error ' +
          fmt(r.balanceError) +
          ' W</p>'
        : '') +
      (r.truncation > 1
        ? '<p class="error">Increase the harmonic order. The residual exceeds 1% of the drive current.</p>'
        : '') +
      '<details><summary>Harmonic levels</summary>' +
      table(['Order', 'mV pk', 'Phase °', 'dBc'], values) +
      '</details>'
    );
  }
  if (c.mode === 'line') {
    const size = Math.max(c.height, c.route ? Math.max(...c.route.sections.map((s) => s.width)) : c.width);
    const wavelength = 299792.458 / (1.5 * c.freq * Math.sqrt(c.er));
    const caution =
      size > wavelength / 10
        ? '<p class="error">Cross-section exceeds λ/10 at the top of the sweep. Check dispersion and radiation with a full-wave model.</p>'
        : '';
    return (
      caution +
      '<p>' +
      fmt(r.ind * 1e9) +
      ' nH · ' +
      fmt(r.cap * 1e12) +
      ' pF · ' +
      fmt(r.dc * 1e3) +
      ' mΩ DC · ' +
      fmt(r.degrees) +
      '° electrical length</p><p>Ground 0 V · strip 1 V · ' +
      (r.sections > 1 ? 'first section · ' : '') +
      'effective ε ' +
      fmt(r.eff) +
      '. The cross-section is scaled to fit.</p><h3>Transmission and reflection</h3>'
    );
  }
  if (c.mode === 'thermal') {
    const exceeded = r.steady > c.limit;
    return (
      '<p class="' +
      (exceeded ? 'error' : '') +
      '">' +
      fmt(r.power) +
      ' W · ' +
      (exceeded ? 'Over limit at equilibrium by ' : 'Steady-state margin ') +
      fmt(Math.abs(c.limit - r.steady)) +
      ' °C</p>' +
      (r.loads
        ? table(
            ['Source', 'Power · W', 'Patch · °C', 'Junction · °C'],
            r.loads.map((s, i) => [i ? 'B' : 'A', fmt(s.watts), fmt(s.board), fmt(s.junction)]),
          ) +
          '<p>Solver residual ' +
          fmt(r.residual) +
          ' W · energy error ' +
          fmt(r.energyError) +
          ' J</p>'
        : '') +
      '<h3>Board temperature at ' +
      fmt(c.time) +
      ' s</h3><canvas class="ph-map" aria-label="Board temperature map"></canvas><p>Coolest ' +
      fmt(Math.min(...r.map)) +
      ' °C · hottest ' +
      fmt(r.boardPeak) +
      ' °C · scaled to fit</p>'
    );
  }
  if (!r.received)
    return '<p>EVM measures the deviation from a constant complex gain fitted to this waveform.</p>';
  const rows = [r.reference, r.received].map((s, i) => [
    i ? 'With load' : 'Bypass',
    fmt(s.evm) + '%',
    fmt(s.ber),
    fmt(s.errors),
  ]);
  return (
    '<h3>OFDM receiver</h3><div class="ph-compare">' +
    table(['Path', 'RX EVM', 'BER', 'Errors'], rows) +
    '</div>' +
    (r.adjacent
      ? '<p>Combined adjacent bands · ' +
        fmt(r.adjacent.input) +
        ' dBc before, ' +
        fmt(r.adjacent.output) +
        ' dBc after. Each band is ' +
        fmt(r.adjacent.bandwidth / 1e6) +
        ' MHz wide.</p>'
      : '<p>To compare spectral regrowth, reduce occupied bandwidth below one third of the sample rate and use up to 4,096 FFT bins.</p>') +
    '<p>The drive sets the RMS magnitude of the complex envelope. The load precedes the OFDM front end. Both paths use the same seeded noise at the same absolute level.</p>'
  );
}
export function mount(root, api) {
  const c = { ...defaults, ...api.read() };
  if (!Object.hasOwn(modes, c.mode) || typeof c.mode !== 'string') throw Error('Unknown physical model.');
  for (const [key, value] of Object.entries(names)) {
    if (
      menus[key] ? typeof c[key] !== 'string' || !Object.hasOwn(menus[key], c[key]) : !Number.isFinite(c[key])
    )
      throw Error('Invalid ' + value + ' setting.');
  }
  const $ = (s) => root.querySelector(s);
  root.className = 'ph stack';
  root.innerHTML = `
 <div class="ph-nav" role="group" aria-label="Physical model">${Object.entries(modes)
   .map(([m, [label]]) => '<button type="button" data-physics="' + m + '">' + label + '</button>')
   .join('')}</div>
 <div class="split ph-3d" hidden></div>
 <div class="split ph-standard">
  <article class="card stack">
   <p role="alert" class="error" hidden></p>
   <div class="ph-result stack" hidden>
    <div class="ph-metrics"></div>
    <div class="ph-title row"><h2></h2><span></span></div>
    <canvas class="ph-chart"></canvas>
    <div class="ph-details stack"></div>
    <div class="ph-sweep stack" hidden><canvas></canvas></div>
    <div class="ph-readout"></div>
   </div>
   <p class="muted ph-notes"></p>
  </article>
  <aside class="card stack">
   <form class="stack"></form>
   <div class="ph-import stack" hidden>
    <button class="ph-match">Find 50 Ω width</button>
    <button class="ph-kicad">Import KiCad tracks…</button>
    <input type="file" accept=".kicad_pcb" hidden>
    <label class="field" hidden>Route<select></select></label>
    <p class="muted"></p><button class="ph-detach">Edit as a straight line</button>
   </div>
  </aside>
 </div>`;
  api.actions.innerHTML =
    '<button class="ph-csv" disabled>Export CSV</button><button class="ph-s2p" hidden>Touchstone</button>';
  const csv = api.actions.querySelector('.ph-csv'),
    s2p = api.actions.querySelector('.ph-s2p');
  let fullwave,
    task,
    result,
    routes = [],
    alive = true;
  const form = $('form'),
    alert = $('[role=alert]'),
    plot = $('.ph-chart'),
    output = $('.ph-result'),
    route = $('.ph-import select');
  function fields(list) {
    return (
      '<div class="ph-fields">' +
      list
        .split(' ')
        .map((key) => {
          if (
            (key === 'power' && c.heater === 'load') ||
            (c.route && ['width', 'length'].includes(key)) ||
            (c.excitation === 'ofdm' && ['beat', 'depth'].includes(key))
          )
            return '';
          const name =
            key === 'peak' && c.mode === 'envelope' && c.excitation === 'ofdm' ? 'Drive · V RMS' : names[key];
          const input = menus[key]
            ? '<select name="' +
              key +
              '">' +
              Object.entries(menus[key])
                .map(
                  ([k, v]) =>
                    '<option value="' + k + '" ' + (c[key] === k ? 'selected' : '') + '>' + v + '</option>',
                )
                .join('') +
              '</select>'
            : '<input type="number" step="' +
              (key === 'order' ? 1 : 'any') +
              '" required name="' +
              key +
              '" value="' +
              c[key] +
              '">';
          return '<label class="field ' + (menus[key] ? 'ph-wide' : '') + '">' + name + input + '</label>';
        })
        .join('') +
      '</div>'
    );
  }
  function controls() {
    let [, , primary, more, info] = modes[c.mode];
    for (const button of root.querySelectorAll('[data-physics]'))
      button.setAttribute('aria-pressed', String(c.mode === button.dataset.physics));
    fullwave?.();
    fullwave = null;
    $('.ph-standard').hidden = csv.hidden = c.mode === 'fields';
    $('.ph-3d').hidden = c.mode !== 'fields';
    if (c.mode === 'fields') {
      s2p.hidden = true;
      fullwave = mountFullWave($('.ph-3d'), c, api);
      return;
    }
    if (c.mode === 'harmonic' && c.topology === 'pair') {
      more += ' bridge rl2 cap2 quadratic2 cubic2';
      info =
        'Two nonlinear R–C shunts coupled by a series resistor. Output voltage is measured across load B. Power includes both shunts and the coupling resistor.';
    }
    if (c.mode === 'thermal' && c.boardModel === 'layers') {
      if (c.heater === 'custom') primary += ' secondPower';
      more = 'boardW boardH boardT patch coreK convection capacity junction copper viaCount tcr';
      info =
        'Two square heat sources on top copper, with vias at A. Core thickness excludes copper. TCR models constant-current dissipation relative to ambient. Set it to zero for fixed watts.';
    }
    form.innerHTML =
      fields(primary) +
      '<details><summary>Model parameters</summary>' +
      fields(more) +
      '</details><button class="primary">Run analysis</button>';
    $('.ph-notes').textContent = info;
    const line = c.mode === 'line';
    s2p.hidden = $('.ph-import').hidden = !line;
    route.parentElement.hidden = routes.length < 2;
    $('.ph-detach').hidden = !c.route;
    $('.ph-match').hidden = !!c.route;
    importNotes();
  }
  function importNotes(length) {
    $('.ph-import p').textContent = c.route
      ? 'Imported ' +
        c.route.label +
        ' · ' +
        (length ? fmt(length) + ' mm total · ' : '') +
        c.route.sections?.length +
        ' section' +
        (c.route.sections?.length === 1 ? '' : 's') +
        '. Verify stack-up and ground plane. Bends are treated as straight lines.'
      : 'Single-path outer tracks only. Set the substrate and plane distance above.';
  }
  function draw() {
    if (!result || !alive || !plot.offsetWidth) return;
    const r = result,
      readout = $('.ph-readout');
    if (c.mode === 'line') {
      potentialMap(plot, r);
      const db = (a, b) => Math.max(-120, 20 * Math.log10(Math.hypot(a, b)));
      chart(
        $('.ph-sweep canvas'),
        readout,
        r.sweep.map(([f, a, b, x, y]) => [f / 1e6, db(a, b), db(x, y)]),
        'MHz',
        ['S₁₁', 'S₂₁'],
        'dB',
      );
    } else if (c.mode === 'thermal') {
      chart(plot, readout, r.warmup, 's', r.loads ? ['A', 'B'] : ['Patch', 'Junction'], '°C');
      thermalMap($('.ph-map'), r);
    } else if (c.mode === 'harmonic') chart(plot, readout, r.wave, 'ns', ['Source', 'Load'], 'V');
    else chart(plot, readout, r.samples, 'µs', ['Source', 'Load'], 'V');
  }
  function show(r) {
    result = r;
    csv.disabled = s2p.disabled = false;
    output.hidden = false;
    output.removeAttribute('aria-busy');
    $('.ph-metrics').innerHTML = metrics(c, r)
      .map(
        ([label, v, u]) =>
          '<div><span>' + label + '</span><strong>' + fmt(v) + ' <small>' + u + '</small></strong></div>',
      )
      .join('');
    $('.ph-title h2').textContent = modes[c.mode][1];
    const legend =
      c.mode === 'thermal'
        ? r.loads
          ? ['A', 'B']
          : ['Patch', 'Junction']
        : c.mode === 'line'
          ? []
          : ['Source', 'Load'];
    $('.ph-title span').innerHTML = legend.map((l) => '<span>' + l + '</span>').join('');
    plot.setAttribute('aria-label', modes[c.mode][1]);
    plot.onpointermove = null;
    $('.ph-details').innerHTML = details(c, r);
    $('.ph-sweep').hidden = c.mode !== 'line';
    if (c.mode === 'line') importNotes(r.length);
    if (c.mode !== 'line') $('.ph-details').before($('.ph-readout'));
    else $('.ph-sweep').after($('.ph-readout'));
    draw();
    api.status('Analysis complete');
  }
  function fail(message) {
    output.hidden = true;
    csv.disabled = s2p.disabled = true;
    alert.hidden = false;
    alert.textContent = message;
    api.status('Check settings');
  }
  function run(board, match = false) {
    task?.terminate();
    result = null;
    task = null;
    if (c.mode === 'fields') return;
    alert.hidden = true;
    if (output.dataset.model !== c.mode) output.hidden = true;
    output.dataset.model = c.mode;
    output.setAttribute('aria-busy', 'true');
    csv.disabled = s2p.disabled = true;
    api.status('Solving…');
    const w = (task = new Worker(new URL('./physics-worker.mjs', import.meta.url), { type: 'module' }));
    w.onerror = () => {
      if (task === w) fail('The solver failed to start.');
      w.terminate();
    };
    w.onmessage = ({ data }) => {
      w.terminate();
      if (task !== w || !alive) return;
      if (data.error) return fail(data.error);
      if (data.width) {
        c.width = data.width;
        controls();
        api.save(c);
      }
      if (data.routes) {
        routes = data.routes;
        route.replaceChildren(...routes.map(({ label }, i) => new Option(label, i)));
        choose(0);
      } else show(data.result);
    };
    w.postMessage({ config: c, signal: api.get('signal'), board, match });
  }
  function choose(i) {
    c.route = routes[i] || null;
    controls();
    api.save(c);
    run();
  }
  root.querySelectorAll('[data-physics]').forEach(
    (button) =>
      (button.onclick = () => {
        c.mode = button.dataset.physics;
        controls();
        api.save(c);
        run();
      }),
  );
  form.oninput = () => {
    task?.terminate();
    task = null;
    output.setAttribute('aria-busy', 'true');
    csv.disabled = s2p.disabled = true;
    api.status('Apply changes to update results');
  };
  form.onchange = (e) => {
    if (!e.target.checkValidity()) {
      task?.terminate();
      task = null;
      result = null;
      output.hidden = true;
      csv.disabled = s2p.disabled = true;
      return fail('Complete the highlighted field.');
    }
    const key = e.target.name;
    c[key] = menus[key] ? e.target.value : e.target.valueAsNumber;
    if (menus[key]) controls();
    api.save(c);
    if (form.checkValidity()) run();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    run();
  };
  const picker = $('.ph-import input');
  $('.ph-match').onclick = () => run(undefined, true);
  $('.ph-kicad').onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file) return;
    try {
      if (file.size > 2e6) throw Error('Choose a board up to 2 MB.');
      const prior = task;
      const text = await file.text();
      if (alive && task === prior) run(text);
    } catch (e) {
      if (alive) fail(e.message);
    }
  };
  route.onchange = () => choose(Number(route.value));
  $('.ph-detach').onclick = () => {
    if (result) {
      c.width = c.route.sections[0].width;
      c.length = result.length;
    }
    routes = [];
    choose(-1);
  };
  csv.onclick = () => {
    const [file, header, rows] = exportData[c.mode];
    if (c.mode === 'thermal' && result.loads)
      return api.download(
        file,
        ['Time_s,Junction_A_C,Junction_B_C', ...rows(result).map((row) => row.join(','))].join('\n') + '\n',
        'text/csv',
      );
    api.download(file, [header, ...rows(result).map((row) => row.join(','))].join('\n') + '\n', 'text/csv');
  };
  s2p.onclick = () => api.download('microstrip.s2p', touchstone(result));
  const observer = new ResizeObserver(draw);
  observer.observe(plot);
  const themeObserver = new MutationObserver(draw);
  themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  controls();
  run();
  return () => {
    alive = false;
    fullwave?.();
    task?.terminate();
    observer.disconnect();
    themeObserver.disconnect();
  };
}
