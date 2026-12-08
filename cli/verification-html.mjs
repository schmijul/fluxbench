const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const outcomes = [
  ['passed', 'Passed'],
  ['failed', 'Failed'],
  ['error', 'Error'],
];

function html(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
}

function badge(status) {
  const [modifier, label] = outcomes.find(([outcome]) => outcome === status) ?? ['', status === 'completed' ? 'Completed' : status ?? 'No result'];
  return `<span class="badge ${modifier}">${html(label)}</span>`;
}

function files({ id, reportPath }) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id)) return '';
  const prefix = `cases/${id}/`;
  if (reportPath !== prefix + 'report.json') return '';
  return `<ul class="links" aria-label="Case evidence">
    <li><a href="${prefix}report.json">Case JSON</a></li>
    <li><a href="${prefix}trace.json">Trace JSON</a></li>
  </ul>`;
}

function evidenceDetails(label, value) {
  if (value == null) return '';
  return `<details><summary>${label}</summary><pre>${html(JSON.stringify(value, null, 2))}</pre></details>`;
}

function caseCard(item) {
  const { id, name, backend, status, expected, observed, reason } = item;
  const backendName = backend === 'fpga' ? 'FPGA functional simulation' : backend === 'sil' ? 'Uno software-in-the-loop' : backend;
  const expectedAssertion = [
    expected.checkId && `Check ${expected.checkId}`,
    expected.signal && `Signal ${expected.signal}`,
  ].filter(Boolean).join(' · ');
  return `<li class="case">
    <div class="case-header">
      <div>
        <p class="backend">${html(backendName)}</p>
        <h3>${html(name || id)}</h3>
        <code>${html(id)}</code>
      </div>
      <div>${badge(status)}</div>
    </div>
    <dl class="comparison">
      <div>
        <dt>Expected run status</dt>
        <dd>${badge(expected.status)}${expected.status === 'failed' ? '<span class="note">Deliberate negative test</span>' : ''}</dd>
        ${expectedAssertion ? `<dd><code>${html(expectedAssertion)}</code></dd>` : ''}
      </div>
      <div><dt>Observed run status</dt><dd>${badge(observed?.status)}</dd></div>
    </dl>
    <p class="reason">${html(reason)}</p>
    ${evidenceDetails('First mismatch', observed?.firstMismatch)}
    ${evidenceDetails('Input and tool provenance', observed?.provenance)}
    ${files(item)}
  </li>`;
}

export function verificationHtml(report) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(report.name)} · Fluxbench verification</title>
  <style>
    :root {
      color-scheme: light;
      font: 16px/1.5 system-ui, sans-serif;
      color: #172e35;
      background: #edf2f2;
      --surface: #fff;
      --quiet: #465e65;
      --line: #c9d6d8;
      --link: #005c6b;
    }
    * { box-sizing: border-box; }
    body { margin: 0; }
    header { background: #122f36; color: #fff; padding: 2rem 0 2.5rem; border-bottom: .3rem solid #72c6b6; }
    .wrap { max-width: 62rem; margin: auto; padding-inline: clamp(1rem, 4vw, 2rem); }
    .eyebrow, .backend, dt { font-weight: 650; font-size: .86rem; }
    .eyebrow { color: #a4e4d7; margin: 0 0 .4rem; }
    h1, h2, h3 { line-height: 1.18; overflow-wrap: anywhere; }
    h1 { font-size: clamp(2rem, 5vw, 3.25rem); margin: .25rem 0 .75rem; }
    h2 { font-size: 1.35rem; margin: 0 0 .9rem; }
    h3 { font-size: 1.17rem; margin: .22rem 0; }
    .scope { margin: 0; max-width: 75ch; color: #e0ecec; }
    main { padding-block: 1.5rem 3rem; }
    section + section { margin-top: 1.75rem; }
    .panel, .case { background: var(--surface); border: 1px solid var(--line); border-radius: .6rem; padding: clamp(1rem, 4vw, 1.35rem); }
    .section-heading, .case-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: .75rem; }
    .case-header > * { min-width: 0; }
    .counts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5rem; margin: .75rem 0 1rem; }
    .counts div { background: #edf4f4; border-radius: .38rem; padding: .55rem .65rem; }
    .counts dd { font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    dt, .backend, .note { color: var(--quiet); }
    dd { margin: 0; min-width: 0; }
    .manifest { display: grid; gap: .5rem 1rem; margin: 1rem 0 0; }
    .manifest div { min-width: 0; }
    .badge { display: inline-block; border-radius: 2rem; padding: .2rem .65rem; color: #28444b; background: #e8eff0; font-size: .83rem; font-weight: 700; }
    .passed { color: #124a32; background: #d8f3e5; }
    .failed { color: #7d2729; background: #f9e3e3; }
    .error { color: #593914; background: #fbebcd; }
    .cases, .links { list-style: none; padding: 0; margin: 0; }
    .cases { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; }
    .backend { margin: 0; }
    .comparison { background: #edf4f4; border-radius: .4rem; padding: .7rem .85rem; margin: .85rem 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem 1rem; }
    .comparison dd { margin-top: .2rem; }
    .note { display: inline-block; margin-inline-start: .45rem; font-size: .86rem; }
    code { font: .85em ui-monospace, monospace; }
    code, .reason { overflow-wrap: anywhere; }
    .reason { white-space: pre-wrap; margin: .75rem 0; }
    .links { display: flex; flex-wrap: wrap; gap: .35rem 1rem; margin-top: .8rem; }
    a { color: var(--link); text-underline-offset: .15em; }
    details { border-top: 1px solid var(--line); padding-block: .55rem; }
    summary { cursor: pointer; color: var(--link); }
    pre { white-space: pre-wrap; overflow-wrap: anywhere; font: .82rem/1.55 ui-monospace, monospace; margin: .75rem 0 0; }
    :focus-visible { outline: 2px solid #00677a; outline-offset: 3px; }
    @media (max-width: 52rem) {
      .cases { grid-template-columns: 1fr; }
    }
    @media (max-width: 36rem) {
      .comparison { grid-template-columns: 1fr; }
      .note { display: block; margin-inline-start: 0; }
    }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <p class="eyebrow">Fluxbench verification</p>
      <h1>${html(report.name)}</h1>
      <p class="scope">Local verification for FPGA port behavior and compiled Uno firmware running against emulated GPIO.</p>
    </div>
  </header>
  <main class="wrap">
    <section class="panel" aria-labelledby="summary">
      <div class="section-heading"><h2 id="summary">Suite result</h2>${badge(report.status)}</div>
      <dl class="counts" aria-label="Case counts">
        ${outcomes.map(([status, label]) => `<div><dt>${label}</dt><dd>${html(report.counts[status])}</dd></div>`).join('\n        ')}
      </dl>
      <dl class="manifest">
        <div><dt>Manifest</dt><dd><code>${html(report.manifest.path)}</code></dd></div>
        <div><dt>Manifest SHA-256</dt><dd><code>${html(report.manifest.sha256)}</code></dd></div>
      </dl>
      <ul class="links" aria-label="Suite evidence">
        <li><a href="report.json">Suite JSON</a></li>
        <li><a href="junit.xml">JUnit XML</a></li>
      </ul>
    </section>
    <section aria-labelledby="cases">
      <h2 id="cases">Verification cases</h2>
      <ol class="cases" role="list">
        ${report.cases.map(caseCard).join('\n        ')}
      </ol>
    </section>
  </main>
</body>
</html>
`;
}
