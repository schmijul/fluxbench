import './lab-theme.mjs';
import { create, restore, timeline } from './project.mjs';

import { sharedWorkspace } from './sharing.mjs';

// Lab uses mutable state (including transient selection). Take snapshots at
// edit boundaries rather than on every frame of the renderer or simulator.
export function mountHistory({ snapshot, open, search, note }) {
  const log = timeline(snapshot());
  const undo = document.getElementById('labUndo'),
    redo = document.getElementById('labRedo');
  let timer,
    dirty = false;
  let base;
  try {
    base = restore(localStorage);
  } catch {
    base = create(JSON.parse(log.value));
  }
  const workspace = sharedWorkspace({
    initial: base,
    active: () => 'lab',
    read: () => ({ ...base, lab: JSON.parse(snapshot()) }),
    replace(next, reload) {
      base = next;
      if (reload) {
        open(next.lab);
        log.reset(snapshot());
        undo.disabled = redo.disabled = true;
      }
    },
    report(message) {
      dirty = !!message;
      if (message) note(message);
    },
  });
  function refresh() {
    undo.disabled = !log.canUndo;
    redo.disabled = !log.canRedo;
    dirty = !workspace.save();
  }
  function checkpoint(force = false) {
    clearTimeout(timer);
    const data = snapshot();
    if (data !== log.value) {
      log.push(data);
      refresh();
    } else if (force === true) refresh();
    return !dirty;
  }
  function travel(action) {
    checkpoint();
    const data = log[action]();
    open(JSON.parse(data));
    refresh();
  }
  undo.onclick = () => travel('undo');
  redo.onclick = () => travel('redo');
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(checkpoint, 120);
  }
  for (const name of ['pointerup', 'change', 'input', 'click', 'drop'])
    document.addEventListener(name, schedule);
  window.addEventListener('pagehide', checkpoint);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('a[href^="studio.html"]')) return;
    checkpoint();
    if (dirty) e.preventDefault();
  });
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === 'k') {
      e.preventDefault();
      document.querySelector('#studioNav a[href$="#tools"]').click();
      return;
    }
    if (e.target.matches('input,textarea,select,[contenteditable]') || e.altKey) return;
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' || k === 'y') {
        e.preventDefault();
        checkpoint();
        (e.shiftKey || k === 'y' ? redo : undo).click();
      }
    } else if (k === 'a' && !e.repeat) {
      e.preventDefault();
      search();
    }
  });
  return { schedule, save: () => checkpoint(true) };
}
