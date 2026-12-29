import { runJob } from './jobs.mjs';
import { inspect, maxParts, previewParts, referenceLadder, wireBus, modelOptions, modelSign } from './circuit-models.mjs';
import { importXML, exportXML, billOfMaterials, maxXmlBytes } from './circuit-kicad.mjs';
import { compareTraces } from './circuit-compare.mjs';
import { kinds, parseValue, normalize, nets, modes, deck, parseDeck, migrateCircuitSources, hasLC } from './circuit-solver.mjs';

const examples = {
  buffer: ['Op-amp follower', 'V1 in 0 1 AC 1\nO1 out 0 in out 10k\nR1 out 0 1k', 'op'],
  regulator: ['3.3 V regulator', 'V1 in 0 5\nU1 out 0 in 3.3\nR1 out 0 100', 'op'],
  ladder: ['1,001 parts · Local', null, 'op'],
  npn: ['NPN common emitter', 'V1 in 0 5\nR1 in out 1k\nV2 base 0 0.65', 'op'],
  mos: ['NMOS load', 'V1 in 0 5\nR1 in out 1k\nV2 gate 0 1.5', 'op'],
  rc: ['RC low-pass', 'V1 in 0 1 AC 1\nR1 in out 1k\nC1 out 0 100n', 'ac'],
  hp: ['RC high-pass', 'V1 in 0 1 AC 1\nC1 in out 100n\nR1 out 0 1k', 'ac'],
  divider: ['Voltage divider', 'V1 in 0 5 AC 5\nR1 in out 10k\nR2 out 0 10k', 'op'],
  led: ['LED bias', 'V1 in 0 5\nR1 in out 330\nC1 out 0 1n', 'op'],
  rlc: ['RLC low-pass', 'V1 in 0 1 AC 1\nR1 in mid 12\nL1 mid out 1m\nC1 out 0 100n', 'ac'],
};
function preset(name = 'rc') {
  const [, src, mode] = examples[name];
  if (name === 'ladder') return { parts: parseDeck(referenceLadder()), probe: 'n500', mode };
  const parts = parseDeck(src);
  if (name === 'led') Object.assign(parts[2], { id: 'D1', value: 2, model: undefined });
  parts.forEach((p, i) => {
    const up = i === 0 || i === parts.length - 1;
    Object.assign(p, { x: 100 + (420 * i) / (parts.length - 1), y: up ? 134 : 84, vertical: up });
  });
  if (name === 'npn' || name === 'mos') {
    const npn = name === 'npn';
    parts[2].x = 260;
    parts[2].y = 254;
    parts.push({
      id: npn ? 'Q1' : 'M1',
      a: 'out',
      b: '0',
      c: npn ? 'base' : 'gate',
      value: npn ? 100 : 1,
      x: 520,
      y: 204,
      vertical: true,
    });
  }
  if (name === 'buffer' || name === 'regulator') {
    Object.assign(parts[1], { x: 326, y: 148, vertical: true });
    Object.assign(parts[2], { x: 520, y: 148, vertical: true });
  }
  return { parts: normalize(parts), probe: 'out', mode };
}
const symbols = {
  O: 'M-50 0H-22V-22L22 0L-22 22V0M22 0H50M-16 50V26H-8M-12 22v8M16 50V26H8',
  U: 'M-50 0H-24M24 0H50M-24 -20H24V20H-24ZM0 20V50M-12 0H-4M-8 -4V4M5 0H13',
  E: 'M-50 0H-22L0 19L22 0L0 -19L-22 0M22 0H50M-12 0h8M-8 -4v8M8 -4v8M-16 50V26H-8M-12 22v8M16 50V26H8',
  Q: 'M-50 0H-24L-7 12M-14 12H14M7 12L24 0H50M16 1L24 0L20 7M0 12V50',
  M: 'M-50 0H-14V10M-19 10H19M-17 16H17M14 10V0H50M0 16V50',
  R: 'M-50 0H-27l4 -8 9 16 9 -16 10 16 9 -16 9 16 4 -8H50',
  C: 'M-50 0H-5M-5 -16v32M5 -16v32M5 0H50',
  L: 'M-50 0H-28a7 9 0 0 1 14 0a7 9 0 0 1 14 0a7 9 0 0 1 14 0a7 9 0 0 1 14 0H50',
  V: 'M-50 0H-20A20 20 0 1 0 20 0A20 20 0 1 0 -20 0M20 0H50M-13 0h10M-8 -5v10M8 -5v10',
  I: 'M-50 0H-20A20 20 0 1 0 20 0A20 20 0 1 0 -20 0M20 0H50M-10 0H10L3 -6M10 0L3 6',
  D: 'M-50 0H-11V-14L11 0L-11 14V0M11 -14V14M11 0H50',
};
// A1 fixture v1 (docs/spice.md). Simulated assumptions only.
const fullDiode = { value: 2.52e-9, emission: 1.752, rs: .568, cjo: 3e-12, m: .4, tt: 4e-9, bv: 100, ibv: 1e-4 };
const diodeFields = Object.keys(fullDiode).filter(k => k !== 'value');
const fullModel = p => p.model === 'fb-d-full-1';
const modelLabels = { 'fb-d-full-1': 'Full diode (ngspice)', 'fb-d-is-custom-1': 'Shockley diode (IS, N, RS)', 'fb-q-1': 'NPN', 'fb-q-pnp-1': 'PNP', 'fb-m-1': 'NMOS', 'fb-m-pmos-1': 'PMOS', 'fb-d-1': 'Legacy diode / LED (Vf)', 'fb-d-is-n1-1': 'Shockley diode (IS, N=1)', 'fb-d-is-n2-1': 'Shockley diode (IS, N=2)' };
const text = (el, v) => {
  el.textContent = v;
  return el;
};
const option = (el, value, label) => el.add(new Option(label, value));
const format = (n) => Number(n.toPrecision(4)).toString();
function eng(n) {
  if (n === 0) return '0';
  const i = Math.min(4, Math.max(-5, Math.floor(Math.log10(Math.abs(+n.toPrecision(4))) / 3)));
  return format(n / 10 ** (3 * i)) + ['f', 'p', 'n', 'µ', 'm', '', 'k', 'meg', 'G', 'T'][i + 5];
}
function terminal(p, key) {
  if (key === 'c' || key === 'd') {
    const shift = p.d ? (key === 'c' ? -16 : 16) : 0;
    return {
      x: p.x + (p.vertical ? -50 : shift),
      y: p.y + (p.vertical ? shift : 50),
      key,
      id: p.id,
      net: p[key],
    };
  }
  const shift = key === 'a' ? -50 : 50;
  return { x: p.x + (p.vertical ? 0 : shift), y: p.y + (p.vertical ? shift : 0), key, id: p.id, net: p[key] };
}
// Only normalized identifiers, enumerated kinds and bounded numbers reach SVG.
function drawing(parts, selected, from, probe) {
  const points = parts.flatMap((p) => ['a', 'b', 'c', 'd'].filter((k) => p[k]).map((k) => terminal(p, k)));
  const width = Math.max(620, ...parts.map((p) => p.x + 155)),
    height = Math.max(260, ...parts.map((p) => p.y + 120));
  let wires = '',
    devices = '',
    pins = '';
  for (const name of new Set(points.map((p) => p.net))) {
    const group = points.filter((p) => p.net === name);
    const connected = [group[0]],
      other = group.slice(1);
    while (other.length) {
      let best = Infinity,
        src,
        dst;
      for (const s of connected)
        for (const d of other) {
          const dist = Math.abs(s.x - d.x) + Math.abs(s.y - d.y);
          if (dist < best) {
            src = s;
            dst = d;
            best = dist;
          }
        }
      connected.push(dst);
      other.splice(other.indexOf(dst), 1);
      const mid = (src.x + dst.x) / 2;
      wires +=
        '<path class="' +
        (name === probe ? 'cc-active' : '') +
        '" d="M' +
        src.x +
        ' ' +
        src.y +
        'H' +
        mid +
        'V' +
        dst.y +
        'H' +
        dst.x +
        '"/>';
    }
    const p = group[0];
    if (name === '0') wires += '<path d="M' + p.x + ' ' + p.y + 'v18h-14h28m-23 5h18m-13 5h8"/>';
  }
  for (const p of parts) {
    const t = p.id[0],
      x = p.vertical ? 32 : 0,
      y = p.vertical ? -3 : -36;
    devices +=
      '<g class="cc-device ' +
      (selected === p.id ? 'cc-active' : '') +
      '" tabindex="0" role="button" aria-label="Edit ' +
      p.id +
      '" data-id="' +
      p.id +
      '" transform="translate(' +
      p.x +
      ' ' +
      p.y +
      ')">' +
      '<g transform="rotate(' +
      (p.vertical ? 90 : 0) +
      ')"><rect x="-38" y="-28" width="76" height="56" rx="8"/><path d="' +
      (p.model === 'fb-q-pnp-1' ? 'M-50 0H-24L-7 12M-14 12H14M7 12L24 0H50M14 3L7 12L18 11M0 12V50' : symbols[t]) +
      '"/></g>' +
      '<text text-anchor="' +
      (p.vertical ? 'start' : 'middle') +
      '" x="' +
      x +
      '" y="' +
      y +
      '">' +
      p.id + (modelSign(p.model) < 0 ? ' ' + modelLabels[p.model] : '') +
      '<tspan x="' +
      x +
      '" dy="18">' +
      eng(p.value) +
      ' ' +
      (fullModel(p) || p.model?.startsWith('fb-d-is-') ? 'A' : kinds[t][1].split(' ')[0]) +
      '</tspan></text></g>';
  }
  for (const p of points) {
    pins +=
      '<g transform="translate(' +
      p.x +
      ' ' +
      p.y +
      ')" class="cc-pin ' +
      (p.net === probe ? 'cc-active' : '') +
      '" tabindex="0" role="button" aria-label="' +
      p.id +
      ' ' +
      p.key +
      ' net ' +
      p.net +
      '" data-id="' +
      p.id +
      '" data-pin="' +
      p.key +
      '"><circle r="13" fill="transparent" stroke="none"/><circle r="' +
      (from?.id === p.id && from.key === p.key ? 8 : 4) +
      '"/><text text-anchor="middle" y="-12">' +
      p.net +
      '</text></g>';
  }
  return (
    '<svg viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" style="max-width:' +
    width * 1.25 +
    'px;min-width:' +
    (width <= 680 ? 0 : width * 0.78) +
    'px">' +
    wires +
    devices +
    pins +
    '</svg>'
  );
}

export const defaults = {
  acSourceVersion: 2,
  start: 10,
  stop: 1e6,
  duration: 0.001,
  waveform: 'sine',
  frequency: 1000,
  tolerance: 5,
  hz: 1e3,
  target: 0.5,
  low: 0,
  high: 5,
  ppm: 100,
  pin: 7,
  feedback: 0,
  lowThreshold: 1.5,
  highThreshold: 3,
  ...preset(),
};
export function mount(root, api) {
  let state = structuredClone(defaults);
  let selected,
    from,
    worker,
    timer,
    comparison,
    drag,
    browserResult,
    sheet = '*',
    nativeView = false;
  const wrapper = document.createElement('div');
  root.append(wrapper);
  wrapper.className = 'cc split';
  wrapper.innerHTML = `
    <div class="stack cc-column">
      <section class="card cc-diagram">
        <div class="row"><select aria-label="Component type" data-part></select><button data-add>+ Add</button>
          <span class="cc-spacer"></span><select data-example aria-label="Load example"><option value="">Examples</option></select></div>
        <div class="row cc-pages" data-pages hidden>
          <select data-scope aria-label="Sheet"></select>
          <span class="cc-spacer"></span><button data-prev aria-label="Previous page">‹</button>
          <span data-page></span><button data-next aria-label="Next page">›</button>
        </div>
        <div class="cc-board" data-board></div>
        <div class="cc-hint" data-tip></div>
        <details data-diagnostics hidden><summary></summary><p></p></details>
      </section>
      <section class="card">
        <div class="row"><select data-mode aria-label="Analysis"></select><span class="cc-spacer"></span><label>Probe <select data-probe aria-label="Measurement net"></select></label><button data-csv>CSV</button></div>
        <div data-result class="cc-result"></div>
      </section>
    </div>
    <div class="stack cc-column">
      <section class="card stack">
        <div class="row"><h3>Component</h3><span class="cc-spacer"></span><select data-current aria-label="Selected component"></select></div>
        <div data-edit class="stack">
          <label class="field" data-modelrow>Model<select data-model aria-label="Semiconductor model"></select></label>
          <label class="field" data-emissionrow>Emission coefficient N<input data-emission autocomplete="off"></label>
          <label class="field" data-rsrow>Series resistance (Ω)<input data-rs autocomplete="off"></label>
          <label class="field" data-cjorow>Zero-bias capacitance CJO (F)<input data-cjo autocomplete="off"></label>
          <label class="field" data-mrow>Grading coefficient M<input data-m autocomplete="off"></label>
          <label class="field" data-ttrow>Transit time TT (s)<input data-tt autocomplete="off"></label>
          <label class="field" data-bvrow>Breakdown voltage BV (V)<input data-bv autocomplete="off"></label>
          <label class="field" data-ibvrow>Breakdown current IBV (A)<input data-ibv autocomplete="off"></label>
          <label class="field" data-kprow>KP (A/V²)<input data-kp autocomplete="off"></label>
          <label class="field"><span data-unit></span><input data-value autocomplete="off"></label>
          <label class="field" data-acrow><span data-acunit></span><input data-ac autocomplete="off"></label>
          <div class="cc-pair"><label class="field">From<input data-a list="cc-nets" maxlength="14"></label><label class="field">To<input data-b list="cc-nets" maxlength="14"></label></div>
          <div class="cc-pair" data-controls><label class="field"><span data-ctitle></span><input data-c list="cc-nets" maxlength="14"></label><label class="field">Control −<input data-d list="cc-nets" maxlength="14"></label></div>
          <datalist id="cc-nets"></datalist>
          <p data-partnote></p>
          <details class="cc-group"><summary>Sheets and buses</summary>
            <div class="stack">
              <label class="field">Sheet path<input data-sheet maxlength="135" placeholder="XAMP/X1 or blank for root"></label>
              <p>Group this part under a sheet. Named nets stay connected across pages and sheets.</p>
              <label class="field">Parts in order<input data-members placeholder="R1, R2, R3"></label>
              <div class="cc-pair"><label class="field">Terminal<select data-key><option value="a">A · From</option><option value="b">B · To</option><option value="c">C · Input</option><option value="d">D · Control −</option></select></label>
              <label class="field">Bus<input data-range placeholder="data[0:2]"></label></div>
              <p>Each terminal moves to its own named net, e.g. data_0, data_1 and data_2.</p>
              <button data-bus>Connect bus</button>
            </div>
          </details>
          <div class="row"><button data-rotate>Rotate</button><button data-delete>Remove</button></div>
        </div>
        <p data-error role="alert" hidden></p>
      </section>
      <section class="card stack">
        <h3>Analysis settings</h3>
        <div data-settings class="stack"></div>
        <p data-engine></p>
        <button data-check disabled>Run with ngspice</button><div data-checkresult aria-live="polite" hidden></div>
      </section>
    </div>`;
  const $ = (name) => wrapper.querySelector('[data-' + name + ']');
  const actions = document.createElement('div');
  actions.className = 'row';
  actions.innerHTML =
    '<input hidden type="file" accept=".cir,.net,.sp,.txt,.xml"><button title="Open SPICE or KiCad XML">Import netlist</button><div class="row"><select aria-label="Export format"><option value="spice">SPICE · .cir</option><option value="xml">KiCad · XML</option><option value="bom">Bill of materials · CSV</option></select><button>Export</button></div>';
  api.actions.append(actions);
  const [file, upload, exportArea] = actions.children;
  const [formatPicker, exportBtn] = exportArea.children;
  upload.onclick = () => file.click();
  file.onchange = async () => {
    try {
      const data = file.files[0];
      if (!data) return;
      if (data.size > maxXmlBytes) throw Error('Use a netlist up to 4 MiB for XML or 2 MiB for SPICE.');
      const source = await data.text();
      const parts = source.trimStart().startsWith('<') ? importXML(source) : parseDeck(source);
      if (!parts.length) throw Error('No circuit found.');
      if (!actions.isConnected) return;
      sheet = '*';
      selected = parts[0].id;
      state.parts = parts;
      state.mode = 'op';
      save();
    } catch (e) {
      error(e.message);
    } finally {
      file.value = '';
    }
  };
  exportBtn.onclick = () => {
    try {
      error();
      if (formatPicker.value === 'bom')
        api.download('circuit-bom.csv', billOfMaterials(state.parts), 'text/csv');
      else if (formatPicker.value === 'xml')
        api.download('circuit.xml', exportXML(state.parts), 'application/xml');
      else api.download('circuit.cir', deck(state.parts), 'text/plain');
    } catch (e) {
      error(e.message);
    }
  };
  function error(message = '') {
    $('error').hidden = !message;
    text($('error'), message);
  }
  for (const [k, [name]] of Object.entries(kinds)) option($('part'), k, name);
  $('part').value = 'R';
  for (const [k, [name]] of Object.entries(examples)) option($('example'), k, name);
  for (const [k, name] of Object.entries(modes)) option($('mode'), k, name);
  const current = () => state.parts.find((p) => p.id === selected);
  function save() {
    from = null;
    error();
    // render() resolves the selected probe and drive after adding/removing a part.
    // Persist those resolved IDs as well so standalone Python runs match the UI.
    render();
    api.save(structuredClone(state));
  }
  function pageView() {
    const group = sheet === '*' ? state.parts : state.parts.filter((p) => (p.sheet || '') === sheet);
    const page = Math.floor(
      Math.max(
        0,
        group.findIndex((p) => p.id === selected),
      ) / previewParts,
    );
    return { group, page };
  }
  function selectPart(id) {
    selected = id;
    from = null;
    draw();
    edit();
    $('board').scrollTop = 0;
  }
  function changePage(step) {
    const { group, page } = pageView();
    const part = group[(page + step) * previewParts];
    if (part) selectPart(part.id);
  }
  $('next').onclick = () => changePage(1);
  $('prev').onclick = () => changePage(-1);
  $('scope').onchange = (e) => {
    sheet = e.target.value;
    selectPart(pageView().group[0]?.id);
  };
  $('sheet').onchange = (e) => {
    try {
      const input = e.target.value.trim();
      const p = current();
      const next = normalize([{ ...p, sheet: input || undefined }])[0];
      if (next.sheet) p.sheet = next.sheet;
      else delete p.sheet;
      sheet = '*';
      save();
    } catch (err) {
      e.target.value = current().sheet || '';
      error(err.message);
    }
  };
  $('bus').onclick = () => {
    try {
      state.parts = wireBus(state.parts, $('members').value, $('key').value, $('range').value);
      save();
    } catch (err) {
      error(err.message);
    }
  };
  function draw() {
    const { group, page } = pageView();
    const shown = group.slice(page * previewParts, (page + 1) * previewParts);
    const pages = Math.ceil(group.length / previewParts);
    $('pages').hidden = pages <= 1 && $('scope').hidden;
    $('prev').disabled = page === 0;
    $('next').disabled = page + 1 >= pages;
    text(
      $('page'),
      (pages > 1 ? page + 1 + ' / ' + pages + ' · ' : '') + group.length.toLocaleString('en-US') + ' parts',
    );
    $('board').innerHTML = drawing(shown, selected, from, state.probe);
    text(
      $('tip'),
      from
        ? 'Choose another terminal to move it to net ' + from.net + ', or click the first again to cancel.'
        : 'Drag a part to move it. Select a terminal to probe, then another to connect. Only matching labels share a net.',
    );
  }
  function edit() {
    const p = current();
    $('current').value = selected || '';
    $('edit').hidden = !p;
    if (!p) return;
    const opts = modelOptions(p.id[0]);
    $('modelrow').hidden = opts.length === 1;
    $('model').replaceChildren();
    for (const id of opts) option($('model'), id, modelLabels[id] || id);
    $('model').value = p.model;
    $('model').onchange = () => {
      try {
        const newModel = $('model').value;
        const value = p.id[0] === 'D' ? (newModel === 'fb-d-1' ? 2 : 1e-14) : p.value;
        const next = { ...p, model: newModel, value };
        if (fullModel(next)) Object.assign(next, fullDiode);
        else if (fullModel(p)) for (const field of diodeFields) delete next[field];
        const updated = normalize([next])[0];
        for (const field of diodeFields) delete p[field];
        Object.assign(p, updated);
        save();
      } catch (e) { error(e.message); $('model').value = p.model; }
    };
    for (const field of diodeFields) {
      $(field + 'row').hidden = !fullModel(p) &&
        !(p.model === 'fb-d-is-custom-1' && ['emission', 'rs'].includes(field));
      $(field).value = p[field] ?? '';
      $(field).onchange = () => {
        try { Object.assign(p, normalize([{ ...p, [field]: $(field).value }])[0]); save(); }
        catch (e) { error(e.message); $(field).value = p[field]; }
      };
    }
    $('kprow').hidden = p.id[0] !== 'M';
    $('kp').value = p.kp ?? 0.01;
    $('kp').onchange = () => {
      try { const next = normalize([{ ...p, kp: $('kp').value }])[0]; delete p.kp; Object.assign(p, next); save(); }
      catch(e) { error(e.message); $('kp').value = p.kp ?? 0.01; }
    };
    text($('unit'), fullModel(p) || p.model?.startsWith('fb-d-is-') ? 'Saturation current · A' : (modelLabels[p.model] || kinds[p.id[0]][0]) + ' · ' + kinds[p.id[0]][1]);
    $('acrow').hidden = !'VI'.includes(p.id[0]);
    text($('acunit'), 'Signed AC amplitude · ' + (p.id[0] === 'V' ? 'V' : 'A'));
    $('ac').value = p.ac ?? 0;
    $('ac').onchange = () => {
      try { Object.assign(p, normalize([{ ...p, ac: $('ac').value }])[0]); save(); }
      catch(e) { error(e.message); $('ac').value = p.ac ?? 0; }
    };
    $('sheet').value = p.sheet || '';
    const kind = p.id[0];
    const notes = {
      O: 'From output to common. Control + and − are high impedance inputs. Soft ±10 V limit, ideal bandwidth. Supply current omitted.',
      U: 'From output to common. Input supplies the load current. Ideal regulation with 0.3 V dropout. No quiescent load or current limit.',
      D: fullModel(p) ? 'Anode to cathode. Defaults are simulated 1N4148 assumptions. Use local ngspice.' : p.model === 'fb-d-1' ? 'From anode to cathode. Enter forward voltage at 10 mA, N = 2.' : 'Shockley model. Enter saturation current IS in A. Use the custom model for series resistance. Breakdown is unsupported.',
      Q: 'Collector → emitter. Ebers–Moll, saturation current 10 fA, reverse gain 1. No parasitics.',
      M: 'Drain → source. Square law; positive threshold magnitude, channel-oriented voltage only, no body diode.',
      E: 'Ideal voltage-controlled voltage source. Output = gain × differential input. No supply or bandwidth limits.',
    };
    text(
      $('partnote'),
      p.model +
        ' · ' +
        (notes[kind] || 'The first terminal is on the left or top. Use a new name to split a net.'),
    );
    $('controls').hidden = !p.c;
    $('d').parentNode.hidden = !p.d;
    text($('ctitle'), kind === 'Q' ? 'Base' : kind === 'M' ? 'Gate' : kind === 'U' ? 'Input' : 'Control +');
    for (const k of ['a', 'b', 'c', 'd', 'value']) {
      const el = $(k);
      el.value = p[k] ?? '';
      el.onchange = () => {
        try {
          const next = normalize([{ ...p, [k]: el.value.trim() }])[0];
          Object.assign(p, next);
          save();
        } catch (e) {
          error(e.message);
          el.value = p[k];
        }
      };
    }
  }
  $('example').onchange = (e) => {
    if (!e.target.value) return;
    Object.assign(state, preset(e.target.value), { start: 10, stop: 1e6 });
    sheet = '*';
    selected = 'R1';
    e.target.value = '';
    save();
  };
  $('add').onclick = () => {
    if (state.parts.length >= maxParts) return error('Use up to ' + maxParts + ' parts.');
    const k = $('part').value;
    let i = 1;
    const ids = new Set(state.parts.map((p) => p.id));
    while (ids.has(k + i)) i++;
    selected = k + i;
    const [part] = normalize([
      {
        id: selected,
        sheet: sheet === '*' ? undefined : sheet || undefined,
        a: 'n' + selected.toLowerCase(),
        b: '0',
        c: 'in',
        d: '0',
        value: kinds[k][2],
      },
    ]);
    const occupied = pageView().group;
    const tail = occupied.slice(occupied.length - (occupied.length % previewParts));
    for (let m = 0; m < previewParts; m++) {
      part.x = 100 + (m % 4) * 140;
      part.y = 120 + Math.floor(m / 4) * 180;
      if (!tail.some((p) => Math.abs(p.x - part.x) < 125 && Math.abs(p.y - part.y) < 140)) break;
    }
    state.parts.push(part);
    save();
    $('board')
      .querySelector('[data-id="' + selected + '"]')
      ?.scrollIntoView({ block: 'nearest' });
    $('a').focus({ preventScroll: true });
    $('a').select();
  };
  $('rotate').onclick = () => {
    current().vertical = !current().vertical;
    save();
  };
  $('delete').onclick = () => {
    state.parts = state.parts.filter((p) => p.id !== selected);
    selected = null;
    save();
  };
  $('current').onchange = (e) => {
    const p = state.parts.find((p) => p.id === e.target.value);
    if (sheet !== '*' && sheet !== (p.sheet || '')) sheet = $('scope').value = '*';
    selectPart(p.id);
  };
  $('mode').onchange = (e) => {
    state.mode = e.target.value;
    if (state.mode === 'gpio') state.duration = 3;
    if (state.mode === 'step') state.duration = 0.001;
    if (state.mode === 'transient') state.duration = state.frequency > 0 ? 1 / state.frequency : 0.001;
    save();
  };
  $('probe').onchange = (e) => {
    state.probe = e.target.value;
    save();
  };
  function activate(el) {
    const part = state.parts.find((p) => p.id === el.dataset.id);
    const key = el.dataset.pin;
    if (!key) {
      selected = part.id;
      from = null;
      edit();
      draw();
      return;
    }
    if (from) {
      if (part[key] !== from.net) {
        part[key] = from.net;
        save();
      } else {
        from = null;
        draw();
      }
      return;
    }
    from = terminal(part, key);
    if (from.net !== '0' && from.net !== state.probe) {
      state.probe = from.net;
      api.save(structuredClone(state));
      render();
    } else draw();
  }
  const board = $('board');
  board.onkeydown = (e) => {
    const el = e.target.closest('[data-id]');
    if (e.key === 'Escape') {
      from = null;
      draw();
    }
    if (el && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      activate(el);
    }
  };
  board.onpointerdown = (e) => {
    const el = e.target.closest('[data-id]');
    if (!el || e.button !== 0) return;
    if (el.dataset.pin) return activate(el);
    const p = state.parts.find((p) => p.id === el.dataset.id);
    board.setPointerCapture(e.pointerId);
    drag = { p, x: p.x, y: p.y, startX: e.clientX, startY: e.clientY, scale: el.getScreenCTM().a };
    activate(el);
  };
  board.onpointermove = (e) => {
    if (!drag) return;
    const snap = (num) => Math.min(1500, Math.max(60, Math.round(num / 10) * 10));
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
    drag.p.x = snap(drag.x + (e.clientX - drag.startX) / drag.scale);
    drag.p.y = snap(drag.y + (e.clientY - drag.startY) / drag.scale);
    draw();
  };
  board.onlostpointercapture =
    board.onpointerup =
    board.onpointercancel =
      () => {
        if (drag && (drag.x !== drag.p.x || drag.y !== drag.p.y)) save();
        drag = null;
      };
  function setNativeView(on) {
    nativeView = on;
    text(
      $('check'),
      on && browserResult && !browserResult.error ? 'Show browser result' : 'Run with ngspice',
    );
  }
  $('check').onclick = async () => {
    const result = $('checkresult');
    if (comparison) {
      comparison.abort();
      comparison = null;
      setNativeView(nativeView);
      text(result, 'Cancelled');
      return;
    }
    if (nativeView && browserResult && !browserResult.error) {
      setNativeView(false);
      result.hidden = true;
      show(browserResult);
      return;
    }
    result.hidden = false;
    text(result, 'Checking local solver…');
    text($('check'), 'Cancel');
    const c = (comparison = new AbortController());
    try {
      const data = await runJob('ngspice', state, {
        signal: c.signal,
        onProgress: ({ status }) => {
          if (!c.signal.aborted)
            text(result, status === 'queued' ? 'Waiting for the local solver…' : 'Solving with ngspice…');
        },
      });
      if (c.signal.aborted) return;
      if (!data.ok) throw Error(data.error);
      if (state.mode === 'op') {
        const local = browserResult?.op?.voltages;
        setNativeView(true);
        show(data);
        const delta = local
          ? Math.max(...Object.keys(local).map((n) => Math.abs(local[n] - data.voltages[n])))
          : null;
        text(
          result,
          delta === null
            ? 'Showing ngspice voltages.'
            : 'Max DC difference from browser · ' + eng(delta) + ' V',
        );
        return;
      }
      const delta = browserResult?.points && compareTraces(browserResult.points, data.points, data.axis);
      setNativeView(true);
      show(data);
      text(
        result,
        delta
          ? 'Max difference from browser · ' +
              eng(delta.maximum) +
              ' ' +
              data.unit +
              ' over ' +
              delta.count +
              ' shared samples. Browser values interpolated.'
          : 'Showing ngspice results.',
      );
    } catch (e) {
      if (!c.signal.aborted) text(result, e.message);
    } finally {
      if (!c.signal.aborted) {
        comparison = null;
        setNativeView(nativeView);
      }
    }
  };
  const controls = {
    ac: ['start', 'stop'],
    noise: ['start', 'stop'],
    step: ['duration'],
    transient: ['source', 'waveform', 'frequency', 'duration'],
    dc: ['source', 'low', 'high'],
    mc: ['tolerance', 'hz'],
    sensitivity: ['tune', 'hz'],
    size: ['tune', 'hz', 'target'],
    temp: ['ppm'],
    gpio: ['source', 'pin', 'duration', 'feedback', 'lowThreshold', 'highThreshold'],
    op: [],
  };
  const labels = {
    start: 'Start (Hz)',
    stop: 'Stop (Hz)',
    source: 'Source',
    low: 'Start (V or A)',
    high: 'Stop (V or A)',
    duration: 'Duration (s)',
    waveform: 'Drive shape',
    frequency: 'Drive frequency (Hz)',
    tolerance: 'Uniform tolerance (±%)',
    hz: 'Test frequency (Hz)',
    tune: 'Component to vary',
    target: 'Target AC magnitude (V)',
    temperature_c: 'Temperature (°C, ngspice)',
    ppm: 'R drift (ppm/°C)',
    pin: 'Lab output',
    feedback: 'Feed probe to Lab input',
    lowThreshold: 'Falling threshold (V)',
    highThreshold: 'Rising threshold (V)',
  };
  function settings() {
    const area = $('settings');
    area.replaceChildren();
    const keys = [...controls[state.mode]];
    if (state.mode !== 'temp' && (state.parts.some(fullModel) || state.temperature_c !== undefined))
      keys.push('temperature_c');
    area.hidden = !keys.length;
    for (const key of keys) {
      if (!state.feedback && ['lowThreshold', 'highThreshold'].includes(key)) continue;
      const label = text(document.createElement('label'), labels[key]);
      label.className = 'field';
      const el = document.createElement(
        ['tune', 'source', 'pin', 'feedback', 'waveform'].includes(key) ? 'select' : 'input',
      );
      el.name = key;
      label.append(el);
      area.append(label);
      if (key === 'tune') {
        const parts = state.parts.filter((p) => 'RLC'.includes(p.id[0]));
        if (!parts.some((p) => p.id === state.tune)) state.tune = parts[0]?.id || '';
        for (const p of parts) option(el, p.id, p.id);
      }
      if (key === 'source') {
        const sources = state.parts.filter((p) => (state.mode === 'gpio' ? 'V' : 'VI').includes(p.id[0]));
        if (!sources.some((p) => p.id === state.source)) state.source = sources[0]?.id || '';
        for (const p of sources) option(el, p.id, p.id);
      }
      if (key === 'feedback') option(el, 0, 'Off');
      if (key === 'waveform') {
        option(el, 'sine', 'Sine');
        option(el, 'pulse', 'Pulse');
      }
      if (key === 'pin' || key === 'feedback') for (let i = 2; i <= 13; i++) option(el, i, 'D' + i);
      el.value = key === 'temperature_c' ? state[key] ?? 27 : state[key];
      el.onchange = () => {
        try {
          state[key] =
            key === 'source' || key === 'tune' || key === 'waveform' ? el.value : parseValue(el.value);
          save();
        } catch (e) {
          error(e.message);
          el.value = key === 'temperature_c' ? state[key] ?? 27 : state[key];
        }
      };
    }
  }
  function show({ axis, unit, note, points, op, error, voltages, recommended }) {
    const area = $('result');
    area.replaceChildren();
    $('csv').disabled = !!error;
    $('check').disabled = false;
    api.status(error ? 'Check circuit' : 'Analysis complete');
    if (error) {
      const issue = text(document.createElement('p'), error);
      issue.className = 'error';
      area.append(issue);
      return;
    }
    const rows = [];
    if (voltages) {
      area.append(
        text(document.createElement('h3'), state.probe + ' · ' + eng(voltages[state.probe]) + ' V'),
      );
      rows.push(['net', 'voltage_V']);
      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th>Net</th><th>Voltage</th></tr></thead>';
      const body = table.createTBody();
      for (const [name, v] of Object.entries(voltages)) {
        rows.push([name, v]);
        const row = body.insertRow();
        text(row.insertCell(), name);
        text(row.insertCell(), eng(v) + ' V');
      }
      const all = document.createElement('details');
      all.open = rows.length <= previewParts;
      all.append(
        text(
          document.createElement('summary'),
          'All ' + (rows.length - 1).toLocaleString('en-US') + ' net voltages',
        ),
        table,
      );
      area.append(all);
    } else if (op) {
      area.append(
        text(
          document.createElement('h3'),
          Object.entries(op.voltages)
            .map(([id, v]) => id + ' · ' + eng(v) + ' V')
            .join('    '),
        ),
      );
      const table = document.createElement('table');
      table.innerHTML = '<thead><tr><th>Part</th><th>Drop</th><th>Current</th><th>Power</th></tr></thead>';
      rows.push(['part', 'drop_V', 'current_A', 'power_W']);
      const body = table.createTBody();
      for (const { id, b, c } of state.parts) {
        const v = op.drops[id],
          i = op.currents[id];
        const pinPower = (op.baseCurrents[id] || 0) * ((op.voltages[c] || 0) - (op.voltages[b] || 0));
        const power = v * i + pinPower;
        rows.push([id, v, i, power]);
        const row = body.insertRow();
        for (const s of [id, eng(v) + ' V', eng(i) + ' A', eng(power) + ' W']) text(row.insertCell(), s);
      }
      area.append(
        table,
        text(
          document.createElement('p'),
          'Signed from first to second pin. Negative power means delivered to the circuit. BJT current is collector current. Power includes base drive and regulator input current.',
        ),
      );
      for (const [id, v] of Object.entries(op.voltages)) rows.push(['net_' + id, v, '', '']);
    } else {
      rows.push([axis, unit, ...(points[0].length > 2 ? ['phase_deg'] : [])], ...points);
      area.append(text(document.createElement('p'), note));
      if (recommended !== undefined) {
        const button = text(document.createElement('button'), 'Apply value to ' + state.tune);
        button.onclick = () => {
          state.parts.find((p) => p.id === state.tune).value = recommended;
          selected = state.tune;
          sheet = '*';
          state.mode = 'ac';
          save();
        };
        area.append(button);
      }
      plot(area, points, axis, unit, state.mode);
    }
    $('csv').onclick = () =>
      api.download(
        'circuit-' + state.mode + (nativeView ? '-ngspice' : '') + '.csv',
        rows.map((row) => row.join(',')).join('\n') + '\n',
        'text/csv',
      );
  }
  function stop() {
    worker?.terminate();
    worker = null;
    clearTimeout(timer);
    comparison?.abort();
    comparison = null;
  }
  function render() {
    stop();
    $('checkresult').hidden = true;
    text($('checkresult'), '');
    browserResult = null;
    $('check').hidden = state.mode === 'gpio';
    $('check').disabled = true;
    setNativeView(false);
    const names = nets(state.parts);
    if (!names.includes(state.probe)) state.probe = names.at(-1) || '';
    if (!current()) selected = state.parts[0]?.id;
    const groups = new Set(state.parts.map((p) => p.sheet || ''));
    if (!groups.has(sheet) || sheet !== (current()?.sheet || '')) sheet = '*';
    $('scope').hidden = !state.parts.some((p) => p.sheet);
    $('scope').replaceChildren(
      new Option('All sheets', '*'),
      ...[...groups].map((s) => new Option(s || 'Root', s)),
    );
    $('scope').value = sheet;
    $('current').replaceChildren(
      ...state.parts.map((p) => new Option(p.id + (p.sheet ? ' · ' + p.sheet : ''), p.id)),
    );
    $('probe').replaceChildren(...names.map((n) => new Option(n, n)));
    const list = wrapper.querySelector('#cc-nets');
    list.replaceChildren();
    for (const n of [...names, '0']) {
      list.append(new Option(n, n));
    }
    $('probe').value = state.probe;
    $('mode').value = state.mode;
    settings();
    draw();
    edit();
    const { errors, warnings } = inspect(state.parts, state.mode);
    const findings = [...errors, ...warnings];
    $('diagnostics').hidden = !findings.length;
    text($('diagnostics').querySelector('summary'), 'Connections · ' + findings.length + ' to review');
    text($('diagnostics').querySelector('p'), findings.join(' '));
    $('csv').disabled = true;
    const lc = hasLC(state.parts) && ['step','transient'].includes(state.mode);
    const full = state.parts.some(fullModel);
    const fixedTemp = state.mode !== 'temp' && (state.temperature_c ?? 27) !== 27;
    const local = full || fixedTemp || lc || state.parts.length > previewParts;
    text(
      $('engine'),
      full || fixedTemp ? 'Local ngspice required for full diodes or custom temperatures.' : local
        ? (lc ? 'Unsupported browser LC transient: local ngspice required.' : 'Local ngspice required. The schematic shows up to 32 parts per page. The solver uses all parts.')
        : 'Browser preview · generic devices at 27 °C. Use 1k, 2meg or 100n. Net 0 is ground.',
    );
    if (errors.length) {
      show({ error: errors[0] });
      $('check').disabled = true;
      return;
    }
    if (local) {
      $('check').disabled = false;
      text(
        $('result'),
        state.mode === 'gpio'
          ? 'Lab GPIO drive requires the browser preview. Select another mode for local ngspice.'
          : 'Run with ngspice in Fluxbench Local to analyze all ' +
              state.parts.length.toLocaleString('en-US') +
              ' parts.',
      );
      api.status('Local solver required');
      return;
    }
    text($('result'), 'Solving…');
    const active = (worker = new Worker(new URL('./circuit-worker.mjs', import.meta.url), {
      type: 'module',
    }));
    timer = setTimeout(() => {
      if (worker !== active) return;
      worker.terminate();
      worker = null;
      show(
        (browserResult = { error: 'Analysis took too long. Reduce circuit size or simplify the sketch.' }),
      );
    }, 8000);
    worker.onmessage = (e) => {
      if (worker !== active) return;
      clearTimeout(timer);
      show((browserResult = e.data));
      worker.terminate();
    };
    worker.onerror = () => {
      if (worker !== active) return;
      clearTimeout(timer);
      show((browserResult = { error: 'Unable to run the circuit worker. Use an HTTP server.' }));
    };
    worker.postMessage({ ...state, lab: state.mode === 'gpio' ? api.lab() : null });
  }
  try {
    const input = api.read();
    if (input?.parts) state.parts = input.acSourceVersion === 2 ? normalize(input.parts) : migrateCircuitSources(input.parts);
    if (Object.hasOwn(modes, input?.mode)) state.mode = input.mode;
    if (typeof input?.probe === 'string') state.probe = input.probe;
    if (typeof input?.tune === 'string') state.tune = input.tune;
    if (typeof input?.source === 'string') state.source = input.source;
    if (['sine', 'pulse'].includes(input?.waveform)) state.waveform = input.waveform;
    for (const key of Object.keys(labels))
      if (!['source', 'tune', 'waveform'].includes(key) && Number.isFinite(input?.[key]))
        state[key] = input[key];
    selected = 'R1';
    render();
  } catch (e) {
    error(e.message);
  }
  return () => {
    stop();
    wrapper.remove();
    actions.remove();
  };
}

function plot(area, points, axis, unit, mode) {
  const values = points.map((row) => row[1]);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  const span = high - low || 1;
  const x = (i) => 76 + (536 * i) / (points.length - 1);
  const y = (v) => 172 - (148 * (v - low)) / span;
  let grid = '';
  for (let i = 0; i < 5; i++) {
    const v = low + (span * i) / 4;
    grid +=
      '<path d="M76 ' +
      y(v) +
      'H612"/><text x="68" y="' +
      (y(v) + 4) +
      '" text-anchor="end">' +
      eng(v) +
      '</text>';
    const j = Math.round(((points.length - 1) * i) / 4);
    grid += '<text x="' + x(j) + '" y="195" text-anchor="middle">' + eng(points[j][0]) + '</text>';
  }
  const line = values.map((v, i) => x(i) + ',' + y(v)).join(' ');
  const host = document.createElement('div');
  host.className = 'cc-plot';
  host.innerHTML =
    '<svg viewBox="0 0 655 208" role="img" aria-label="Probe result"><g>' +
    grid +
    '</g><polyline points="' +
    line +
    '"/><line y1="24" y2="172"/><circle r="4"/></svg>';
  const legend = document.createElement('output');
  const marker = host.querySelector('line'),
    dot = host.querySelector('circle');
  function mark(i) {
    marker.setAttribute('x1', x(i));
    marker.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(values[i]));
    const [u, v, phase] = points[i];
    text(
      legend,
      eng(u) +
        ' ' +
        axis +
        '   ·   ' +
        eng(v) +
        ' ' +
        unit +
        (phase == null ? '' : '   ·   ' + format(phase) + '°'),
    );
  }
  mark(Math.floor(points.length / 2));
  const svg = host.firstElementChild;
  svg.onpointermove = (e) => {
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    mark(Math.max(0, Math.min(points.length - 1, Math.round(((pt.x - 76) * (points.length - 1)) / 536))));
  };
  if (mode === 'mc') {
    const mean = values.reduce((a, b) => a + b) / values.length;
    area.append(
      text(
        document.createElement('p'),
        'Range ' +
          eng(Math.min(...values)) +
          ' – ' +
          eng(Math.max(...values)) +
          ' V · Mean ' +
          eng(mean) +
          ' V',
      ),
    );
  }
  area.append(host, legend);
}
