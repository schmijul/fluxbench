import { createBreadboardSession } from './experiment.mjs';

const mounts = new WeakMap();

// Concurrent callers share a single initialization. Rejected mounts are
// removed so the same host can be retried after a transient load error.
export function mountBreadboard(host) {
  if (mounts.has(host)) return mounts.get(host);
  const pending = initializeBreadboard(host);
  mounts.set(host, pending);
  pending.catch(() => { if (mounts.get(host) === pending) mounts.delete(host); });
  return pending;
}

async function initializeBreadboard(host) {
  const [templateResponse, cssResponse] = await Promise.all([
    fetch(new URL('./experiment.html', import.meta.url)),
    fetch(new URL('./visual.css', import.meta.url)),
  ]);
  if (!templateResponse.ok) throw new Error('Unable to load breadboard experiment.');
  if (!cssResponse.ok) throw new Error('Unable to load breadboard styles.');
  const [template, css] = await Promise.all([templateResponse.text(), cssResponse.text()]);
  const shadow = host.shadowRoot ?? host.attachShadow({mode:'open'});
  const stylesheet = document.createElement('style');
  stylesheet.textContent = css;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = template;
  shadow.replaceChildren(stylesheet, wrapper);
  const events = new AbortController();
  try {
  const $ = id => shadow.getElementById(id);
  const session = createBreadboardSession();
  const rails = [...shadow.querySelectorAll('[data-hole^="GND"]')];
  const groundHandle = $('groundHandle');
  const push = $('pressButton');
  let played = false, rewiring = false, focusedHole;
function validRail(node) {
  const h = node.dataset.hole;
  return h !== 'GND2' && h !== session.read().groundHole;
}

function update() {
  const value = session.read();
  const {pressed, d13, led: lit, groundConnected, groundHole: returnHole} = value;
  played ||= lit;
  host.dataset.played = String(played);
  host.dataset.rewire = String(rewiring);
  host.dataset.phase = rewiring ? 'rewire' : played ? 'ready' : 'intro';
  host.dataset.returnHole = returnHole;
  host.dataset.ledOn = String(lit);
  push.setAttribute('aria-label', pressed ? 'Release button' : 'Press button');
  push.setAttribute('aria-pressed', String(pressed));
  $('statusD13').textContent = d13;
  $('statusLED').textContent = lit ? 'ON' : 'OFF';
  $('statusGround').textContent = groundConnected ? 'Connected' : 'Open';
  $('ledLens').classList.toggle('on', lit);
  groundHandle.setAttribute('aria-label', 'Move LED return');
  groundHandle.setAttribute('aria-hidden', String(!played));
  groundHandle.setAttribute('tabindex', played ? '0' : '-1');
  groundHandle.classList.toggle('selected', rewiring);
  for (const n of rails) {
    const selectable = rewiring && validRail(n);
    n.classList.toggle('selected-ground', n.dataset.hole === returnHole);
    n.setAttribute('r', selectable ? '9' : '4.3');
    if (selectable) {
      n.setAttribute('role','button'); n.setAttribute('aria-label', 'Hole ' + n.dataset.hole);
      n.setAttribute('data-valid','true'); n.setAttribute('tabindex', String(n === focusedHole ? 0 : -1));
    } else for (const attr of ['data-valid','tabindex','aria-label','role']) n.removeAttribute(attr);
  }
  const x = Number(rails.find(n => n.dataset.hole === returnHole).getAttribute('cx'));
  groundHandle.setAttribute('transform', `translate(${x} 405)`);
  $('groundPin')?.setAttribute('cx','0');
  $('groundWire').setAttribute('d', `M475 238 H610 V420 H${x} V405`);
  if ($('stepCue')) $('stepCue').textContent = rewiring ? 'Choose an open hole on the ground rail.' :
    played ? 'Select the cable end to move it.' : 'Press the button.';
  if ($('boardStatus')) $('boardStatus').textContent = lit ? 'LED on' : 'LED off';
}

function activate(el, fn) {
  el.addEventListener('click', fn);
  if (!(el instanceof HTMLButtonElement)) {
    el.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      if (!ev.repeat) fn();
    });
  }
}

function leaveRewire(restore = true) {
  rewiring = false;
  focusedHole = undefined;
  update();
  if (restore) groundHandle.focus({preventScroll:true});
}

function openRewire() {
  if (!played) return;
  if (rewiring) return leaveRewire();
  rewiring = true;
  const opposite = session.read().groundConnected ? 'GND10' : 'GND5';
  focusedHole = rails.find(n => n.dataset.hole === opposite && validRail(n)) ?? rails.find(validRail);
  update();
  if (matchMedia('(max-width: 640px)').matches) {
    focusedHole?.scrollIntoView({block:'nearest', inline:'center'});
  }
}

activate(push, () => { session.press(!session.read().pressed); update(); });
groundHandle.addEventListener('click', openRewire);
groundHandle.addEventListener('keydown', ev => {
  if ((ev.key !== 'Enter' && ev.key !== ' ') || ev.repeat) return;
  ev.preventDefault();
  openRewire();
  focusedHole?.focus();
});
for (const n of rails) {
  activate(n, () => { if (!rewiring || !validRail(n)) return; session.moveGround(n.dataset.hole); leaveRewire(); });
  n.addEventListener('keydown', ev => {
    if (!rewiring || !['ArrowLeft','ArrowRight','Home','End'].includes(ev.key)) return;
    ev.preventDefault();
    const options = rails.filter(validRail);
    const i = options.indexOf(n);
    focusedHole = ev.key === 'Home' ? options[0] : ev.key === 'End' ? options.at(-1) :
      options[(i + (ev.key === 'ArrowLeft' ? -1 : 1) + options.length) % options.length];
    update();
    focusedHole.focus();
  });
}

shadow.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && rewiring) { ev.preventDefault(); leaveRewire(); }
}, {signal: events.signal});
update();

return session;
  } catch (error) {
    events.abort();
    // Shadow roots cannot be detached; a slot keeps the caller's light-DOM
    // error and retry button visible until a later mount replaces it.
    shadow.replaceChildren(document.createElement('slot'));
    throw error;
  }
}
