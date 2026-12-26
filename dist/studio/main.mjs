import { restore, create, timeline, decode, encode, maxBytes } from './project.mjs';
import { baseband } from './signal-path.mjs';
import { sharedWorkspace } from './sharing.mjs';
import { mountReview } from './review.mjs';
const $ = (selector) => document.querySelector(selector);
const pages = {
  signal: [
    'OFDM lab',
    'Follow a frame from transmitter to receiver.',
    'QAM BER EVM pilots FFT channel spectrum',
  ],
  circuit: [
    'Schematic',
    'Edit a circuit and probe its response.',
    'SPICE analog DC AC transient resistor capacitor voltage KiCad GPIO Arduino Monte Carlo noise',
  ],
  stream: [
    'I/Q explorer',
    'Trace a recording through a signal chain.',
    'capture stream SC16 CF32 SigMF spectrum filter',
  ],
  network: [
    'Network analyzer',
    'Inspect impedance and transmission across frequency.',
    'S11 S21 Touchstone VNA Smith RF matching',
  ],
  flow: [
    'Signal flow',
    'Build a signal path and inspect each step.',
    'DSP graph blocks sources filter mixer node editor',
  ],
  instruments: [
    'Instruments',
    'Generate a waveform or decode a digital bus.',
    'UART SPI I2C logic analyzer chirp generator phase noise ACLR AWG',
  ],
  radio: [
    'Wireless PHY',
    'Check a wireless frame or run a 5G session.',
    'WLAN IEEE 802.11a Wi-Fi 5G session NR SSB PBCH PDSCH PUSCH synchronization',
  ],
  physics: [
    'RF & PCB',
    'Check nonlinear response, trace impedance and board temperature.',
    'harmonic balance envelope fields thermal microstrip',
  ],
  arrays: [
    'MIMO & arrays',
    'Separate two OFDM streams or steer an antenna array.',
    'antenna angle ULA beamforming spatial multiplexing interference MMSE ZF',
  ],
  receiver: [
    'Neural receiver',
    'Compare an adaptive equalizer with standard OFDM decoding.',
    'neural network machine learning train test EVM IQ',
  ],
  hardware: [
    'Compare SDRs',
    'Check hardware limits against your experiment.',
    'USRP Pluto budget cost selection requirements BOM capture quotes calibration',
  ],
};
let project, loadError;
try {
  project = restore(localStorage);
} catch (e) {
  project = create();
  loadError = e.message;
}
const log = timeline(project);
const status = (text) => ($('#status').textContent = text);
const media = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const mode = $('#theme').value;
  document.documentElement.dataset.theme = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode;
}
try {
  $('#theme').value = localStorage.getItem('fluxbench.theme') || 'light';
} catch {}
applyTheme();
media.onchange = applyTheme;
$('#theme').onchange = () => {
  applyTheme();
  try {
    localStorage.setItem('fluxbench.theme', $('#theme').value);
  } catch {}
};
const workspace = sharedWorkspace({
  initial: project,
  read: () => log.value,
  active: () => current,
  replace(next, reload) {
    review.stop();
    log.reset(next);
    if (reload) render();
  },
  report(message) {
    loadError = message;
    sync(false);
  },
});
function sync(write = true) {
  if (write) return workspace.save();
  $('#undo').disabled = !log.canUndo;
  $('#redo').disabled = !log.canRedo;
  $('#saveState').textContent = loadError ? loadError : log.value.lab.name + ' · Local workspace';
  $('#saveState').classList.toggle('error', Boolean(loadError));
}
function download(name, data, type = 'text/plain') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
let current,
  cleanup,
  revision = 0;
const review = mountReview({
  download,
  active: () => current,
  title: () => pages[current][0],
  read: () => log.value.modules[current] ?? {},
  apply: (settings) => {
    update(current, settings);
    render();
  },
});
function change(next) {
  log.push(next);
  sync();
}
function update(module, settings, experiment = log.value.experiment) {
  const changed = JSON.stringify(settings) !== JSON.stringify(log.value.modules[module] ?? {});
  if (
    !changed &&
    (experiment === log.value.experiment ||
      JSON.stringify(experiment) === JSON.stringify(log.value.experiment))
  )
    return;
  change({
    ...log.value,
    experiment: experiment === log.value.experiment ? experiment : structuredClone(experiment),
    modules: {
      ...(experiment.path.kind === 'network' ? { network: {} } : {}),
      ...log.value.modules,
      [module]: structuredClone(settings),
    },
  });
  if (changed && current === module) review.changed();
}
async function render() {
  const turn = ++revision;
  cleanup?.();
  cleanup = null;
  const hash = location.hash.slice(1);
  current = Object.hasOwn(pages, hash) ? hash : 'signal';
  const [title, subtitle] = pages[current];
  document.title = title + ' · Fluxbench';
  $('h1').textContent = title;
  $('#subtitle').textContent = subtitle;
  document.querySelectorAll('#bar [aria-current]').forEach((n) => n.removeAttribute('aria-current'));
  ($('#bar a[href="#' + current + '"]') || $('#tools')).setAttribute('aria-current', 'page');
  const root = document.createElement('div'),
    actions = $('#actions');
  actions.replaceChildren();
  $('#workspace').replaceChildren(root);
  status('');
  try {
    const mod = await import('./' + current + '.mjs');
    if (turn !== revision) return;
    const get = (key) => structuredClone(log.value.modules[key] ?? {});
    cleanup = mod.mount(root, {
      read: () => get(current),
      get,
      save: (settings) => {
        if (turn === revision) update(current, settings);
      },
      experiment: () => structuredClone(log.value.experiment),
      saveExperiment: (settings, experiment) => {
        if (turn === revision && current === 'signal') update('signal', settings, experiment);
      },
      saveNetwork: (settings) => {
        if (turn === revision) update('network', settings);
      },
      lab: () => structuredClone(log.value.lab),
      actions,
      download,
      status: (text) => {
        if (turn === revision) status(text);
      },
    });
  } catch (e) {
    root.className = 'card error';
    root.textContent = e.message + ' Try Undo or reset this tool from Project.';
    actions.replaceChildren();
  }
}
function travel(direction) {
  review.stop();
  log[direction]();
  sync();
  render();
}
$('#undo').onclick = () => travel('undo');
$('#redo').onclick = () => travel('redo');
window.onhashchange = () => {
  review.stop();
  window.scrollTo(0, 0);
  render();
};
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
import { runJob } from './jobs.mjs';

$('#sharedExecute').onclick = async function () {
  const action = $('#sharedAction').value;
  const file = $('#sharedFile').files[0];
  const status = $('#sharedStatus');
  if (!file || file.size > 4000000) {
    status.textContent = 'Select a project JSON file up to 4 MB.';
    return;
  }
  this.disabled = true;
  status.textContent = 'Processing locally…';
  try {
    const { document } = await runJob('shared', { action, text: await file.text() });
    const data = JSON.parse(document);
    status.textContent = action === 'run' ? 'Simulated · ' + data.status : data.name;
    download('shared-' + action + '.json', document, 'application/json');
  } catch (error) {
    status.textContent = error.message;
  } finally {
    this.disabled = false;
  }
};

const files = $('#files');
function issue(message) {
  $('#problem').textContent = message;
  $('#problem').hidden = !message;
}
$('#project').onclick = () => {
  issue('');
  $('#name').value = log.value.lab.name;
  files.showModal();
};
$('#name').onchange = (e) => {
  const name = e.target.value.trim();
  if (name && name !== log.value.lab.name) change({ ...log.value, lab: { ...log.value.lab, name } });
  e.target.value = log.value.lab.name;
};
$('.dismiss').onclick = () => files.close();
$('#reset').onclick = () => {
  update(current, {}, current === 'signal' ? baseband() : log.value.experiment);
  files.close();
  render();
};
$('#export').onclick = async () => {
  try {
    // Materialize the examples the user sees, even when no field was edited.
    const { modules, ...project } = log.value;
    const complete = { ...modules };
    for (const [key, file] of Object.entries({
      signal: 'ofdm',
      network: 'network-core',
      stream: 'stream',
      circuit: 'circuit',
      flow: 'flow',
      instruments: 'instruments',
      radio: 'radio',
      physics: 'physics',
      receiver: 'receiver',
      arrays: 'arrays',
    })) {
      const { defaults } = await import('./' + file + '.mjs');
      complete[key] = { ...defaults, ...modules[key] };
    }
    const { targets } = await import('./hardware.mjs');
    const { profiles } = await import('./hardware-model.mjs');
    complete.hardware = { requirements: targets, devices: profiles, ...modules.hardware };
    download('project.fluxbench-studio.json', encode({ ...project, modules: complete }), 'application/json');
    files.close();
  } catch (e) {
    issue(e.message);
  }
};
$('#example').onclick = async () => {
  try {
    const response = await fetch(new URL('../examples/filter.fluxbench-studio.json', import.meta.url));
    if (!response.ok) throw Error('Could not read the bundled filter experiment.');
    const doc = decode(await response.text());
    if (!files.open) return;
    review.stop();
    change(doc);
    files.close();
    if (current === 'signal') render();
    else location.hash = 'signal';
  } catch (e) {
    issue(e.message);
  }
};
$('#import').onclick = () => $('#pick').click();
$('#pick').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > maxBytes) throw new Error('File exceeds 12 MB.');
    const opened = decode(await file.text());
    review.stop();
    change(opened);
    files.close();
    render();
  } catch (e) {
    issue(e.message);
  }
};
const palette = $('#palette'),
  search = $('#palette input');
function list() {
  const commands = $('#commands');
  commands.replaceChildren();
  const options = [
    ...Object.entries(pages).map(([id, [label, info, tags]]) => [
      label,
      info,
      tags,
      () => (location.hash = id),
    ]),
    [
      'Workbench',
      'Wire components and program boards.',
      'Lab Arduino FPGA',
      () => (location.href = 'index.html'),
    ],
    [
      'Project',
      'Open, export or change appearance.',
      'theme dark light save import',
      () => $('#project').click(),
    ],
  ];
  for (const [label, info, tags, run] of options) {
    const normalize = (value) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const words = normalize([label, info, tags].join(' '));
    if (
      !search.value
        .trim()
        .split(/\s+/)
        .every((word) => words.includes(normalize(word)))
    )
      continue;
    const button = document.createElement('button'),
      small = document.createElement('small');
    button.textContent = label;
    if (label === pages[current][0]) button.setAttribute('aria-current', 'page');
    small.textContent = info;
    button.append(small);
    button.onclick = () => {
      palette.close();
      run();
    };
    commands.append(button);
  }
  if (!commands.childElementCount) commands.textContent = 'No matches. Try RF, FFT or Lab.';
}
search.oninput = list;
palette.onkeydown = (e) => {
  const buttons = [...$('#commands').children];
  if (e.target === search && e.key === 'Enter') buttons[0]?.click();
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    (buttons[buttons.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)] || search).focus();
  }
};
$('#tools').onclick = () => {
  search.value = '';
  list();
  palette.showModal();
  search.focus();
};
if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('#tools kbd').textContent = 'Ctrl K';
document.onkeydown = (e) => {
  if (!(e.ctrlKey || e.metaKey) || $('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === 'k') {
    e.preventDefault();
    $('#tools').click();
  } else if (['z', 'y'].includes(k) && !e.target.matches('input,textarea,select,[contenteditable]')) {
    e.preventDefault();
    $(e.shiftKey || k === 'y' ? '#redo' : '#undo').click();
  }
};
sync(false);
render();
if (location.hash === '#tools' || location.hash === '#project') {
  const action = $(location.hash);
  history.replaceState(null, '', '#signal');
  action.click();
}
