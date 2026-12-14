import { capabilities, runJob } from './jobs.mjs';
import { reviewTrace } from './radio-session-core.mjs';
import { rehearsal } from './radio-session-demo.mjs';

const fmt = (n, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
function cell(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function table(container, headers, rows) {
  const t = document.createElement('table');
  t.className = 'sa-table';
  const head = t.createTHead().insertRow(),
    body = t.createTBody();
  for (const name of headers) head.append(cell('th', name));
  for (const row of rows) {
    const tr = body.insertRow();
    for (const text of row) tr.append(cell('td', text));
  }
  container.replaceChildren(t);
}
function plot(root, data) {
  const peak = Math.max(
    ...data.periods.map((p) => p.terminals.A.resourceBlocks + p.terminals.B.resourceBlocks),
  );
  for (const period of data.periods) {
    const row = cell('div', '');
    row.className = 'sa-period';
    const { A, B } = period.terminals;
    row.append(
      cell('span', period.index * 10 + '–' + (period.index + 1) * 10 + ' s'),
      cell('span', period.direction),
    );
    const bar = cell('div', '');
    bar.className = 'sa-bar';
    for (const [ue, t] of Object.entries(period.terminals)) {
      const piece = cell('div', '');
      piece.className = 'sa-' + ue;
      piece.style.width = (100 * t.resourceBlocks) / peak + '%';
      bar.append(piece);
    }
    const label = 'A ' + fmt(A.resourceBlocks) + ' · B ' + fmt(B.resourceBlocks) + ' PRB-slots';
    bar.title = label;
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', label);
    row.append(bar, cell('span', fmt(((A.bytes + B.bytes) * 8) / 1e4, 2) + ' kb/s'));
    root.append(row);
  }
}
export function mountSession(root, api, onExit) {
  root.className = 'sa-session split';
  root.innerHTML = `
    <section class="stack">
      <article class="card stack">
        <div class="row"><h2 class="sa-state" role="status">Ready</h2><span class="muted sa-evidence">No session yet</span></div>
        <div class="sa-metrics">
         <div>Mean payload rate<strong data-rate>—</strong></div>
         <div>Data grants<strong data-count>—</strong></div>
         <div>HARQ recoveries<strong data-retry>—</strong></div>
        </div>
        <p class="sa-alert error" role="alert" hidden></p>
      </article>
      <article class="card stack">
        <div class="row"><h3>Resource allocation</h3><span class="sa-key muted"><i class="sa-A"></i>UE A <i class="sa-B"></i>UE B</span></div>
        <div class="sa-bars stack"><p class="muted">Run a session or open a trace to inspect scheduling.</p></div>
        <p class="muted">Each bar shows total allocated PRB-slots over ten seconds. Rates count payload delivered at the endpoints.</p>
      </article>
      <details class="card" hidden data-details><summary>Protocol events and grants</summary>
        <div class="stack">
          <div class="row"><label>Cold start <select aria-label="Cold start"></select></label><span class="muted sa-bler"></span></div>
          <div data-events class="sa-scroll"></div>
          <h3>Grant sample</h3>
          <p class="muted">Showing the first three grants per active device and interval, plus selected retries. All grants are checked.</p>
          <div data-grants class="sa-scroll"></div>
        </div>
      </details>
    </section>
    <aside class="card stack">
      <h2>5G session</h2>
      <p class="muted">Standalone · n78 · 40 MHz · 30 kHz · 106 PRBs · two devices</p>
      <label class="field">Scenario<select class="sa-source">
        <option value="preview">Scheduler rehearsal</option>
        <option value="oai">Full stack · local OAI</option>
      </select></label>
      <p class="muted sa-help"></p>
      <button class="primary sa-start" type="button">Run session</button>
      <button class="sa-load" type="button">Open session trace…</button>
      <input type="file" accept=".json" hidden>
      <button class="sa-export" type="button" disabled>Save trace</button>
      <details><summary>Test sequence</summary><p class="muted">Connect two UEs. Run A alone, both together, B alone, then neither. Repeat in both directions. Check retransmission after loss, reject an unknown test subscriber and reconnect.</p></details>
    </aside>`;
  const $ = (s) => root.querySelector(s);
  const close = cell('button', 'Back to frames');
  api.actions.replaceChildren(close);
  const source = $('.sa-source'),
    start = $('.sa-start'),
    load = $('.sa-load'),
    exportButton = $('.sa-export'),
    file = $('input'),
    cold = $('[data-details] select');
  const state = { ...api.read(), mode: 'sa' };
  source.value = state.saScenario === 'oai' ? 'oai' : 'preview';
  let task = null,
    alive = true,
    download,
    cycles;
  const abort = () => task?.abort();
  close.onclick = () => {
    abort();
    onExit();
  };
  const status = (text) => {
    $('.sa-state').textContent = text;
    api.status(text);
  };
  function explain() {
    $('.sa-help').textContent =
      source.value === 'oai'
        ? 'Requires the configured Linux runtime. This starts three isolated RFsimulator trials with the local core, gNB and UEs.'
        : 'Synthetic trace for inspecting scheduling and error checks. No 5G stack runs in this preview.';
  }
  explain();
  function clear() {
    $('.sa-alert').hidden = true;
    $('[data-details]').hidden = true;
    for (const s of ['[data-rate]', '[data-count]', '[data-retry]']) $(s).textContent = '—';
    $('.sa-bars').replaceChildren(cell('p', 'No active results.'));
    $('.sa-evidence').textContent = 'No session yet';
    exportButton.disabled = true;
    download = cycles = null;
  }
  source.onchange = () => {
    clear();
    api.save({ ...state, saScenario: source.value });
    explain();
    status('Ready');
  };
  function render() {
    const report = cycles[cold.selectedIndex];
    $('[data-rate]').textContent = fmt(report.throughputMbps * 1000, 3) + ' kb/s';
    $('[data-count]').textContent = fmt(report.grants);
    $('[data-retry]').textContent = fmt(report.recovered);
    $('.sa-bler').textContent = 'Unacknowledged attempts · ' + fmt(report.attemptBler * 100, 3) + '%';
    const bars = $('.sa-bars');
    bars.replaceChildren();
    plot(bars, report);
    table(
      $('[data-events]'),
      ['Slot', 'UE', 'Event', 'Session IP'],
      report.events.map((e) => [fmt(e.slot), e.ue, e.kind, e.ip || '—']),
    );
    table(
      $('[data-grants]'),
      ['Slot', 'RNTI', 'Link', 'First RB', 'RBs', 'MCS', 'PID', 'Round', 'TBS', 'ACK'],
      report.sample.map((row) => row.map((v, i) => (i === 9 ? (v ? 'Yes' : 'No') : v))),
    );
  }
  cold.onchange = render;
  async function run(f) {
    if (task) {
      abort();
      return;
    }
    task = new AbortController();
    const { signal } = task;
    clear();
    load.disabled = source.disabled = true;
    start.textContent = 'Cancel';
    status(f ? 'Checking trace…' : 'Preparing…');
    try {
      let message, evidence;
      if (f) {
        if (f.size > 24 * 1024 * 1024) throw Error('Choose a single session trace up to 24 MiB.');
        download = JSON.parse(await f.text());
        cycles = [reviewTrace(download)];
        evidence = download.source === 'fixture' ? 'Synthetic trace' : 'Imported trace · origin unverified';
        message = 'Replay consistent';
      } else if (source.value === 'preview') {
        download = await rehearsal();
        cycles = [reviewTrace(download)];
        evidence = 'Synthetic · no stack evidence';
        message = 'Rehearsal complete';
      } else {
        const cap = (await capabilities({ signal })).engines['5g-sa'];
        if (!cap?.available) throw Error(cap?.reason || 'Configure the local 5G engine.');
        const result = await runJob(
          '5g-sa',
          { scenario: 'n78-two-ue' },
          { signal, onProgress: (s) => status('Running · ' + Math.round(s.progress * 100) + '%') },
        );
        if (result.status !== 'passed' || result.cycles?.length !== 3)
          throw Error('The local trials did not meet all session checks.');
        cycles = result.cycles;
        evidence = 'OpenAirInterface · 3 cold starts';
        message = 'Session checks passed';
        download = result;
      }
      signal.throwIfAborted();
      if (!alive) return;
      cold.replaceChildren(...cycles.map((_, i) => new Option(String(i + 1), String(i))));
      cold.disabled = cycles.length === 1;
      render();
      status(message);
      $('.sa-evidence').textContent = evidence;
      $('[data-details]').hidden = false;
      exportButton.textContent = cycles.length > 1 ? 'Save report' : 'Save trace';
      exportButton.disabled = false;
    } catch (e) {
      if (!alive) return;
      clear();
      status(signal.aborted ? 'Cancelled' : 'Check session');
      if (!signal.aborted) {
        $('.sa-alert').hidden = false;
        $('.sa-alert').textContent =
          f && e instanceof SyntaxError ? 'Open a valid JSON session trace.' : e.message;
      }
    } finally {
      start.textContent = 'Run session';
      load.disabled = source.disabled = false;
      task = null;
    }
  }
  start.onclick = () => run();
  load.onclick = () => file.click();
  file.onchange = () => {
    const f = file.files[0];
    file.value = '';
    if (f) run(f);
  };
  exportButton.onclick = () =>
    api.download(
      cycles.length > 1 ? 'fluxbench-session-report.json' : 'fluxbench-session-trace.json',
      JSON.stringify(download),
      'application/json',
    );
  api.status('Ready');
  return () => {
    alive = false;
    abort();
    close.remove();
  };
}
