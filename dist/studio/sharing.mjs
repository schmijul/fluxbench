import { modules, restore, key, persist } from './project.mjs';

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

// An analysis and its settings are an atomic edit. Joining arbitrary fields
// inside a circuit or DSP graph could silently change the measurement.
export function reconcile(base, local, remote, active, choice) {
  const conflicts = [];
  function pick(name, prev, here, other) {
    if (same(other, prev) || same(here, other)) return here;
    const dependency = active === 'signal' && local.experiment.path.kind === name;
    if (name !== active && !dependency && same(here, prev)) return other;
    conflicts.push(name);
    return choice === 'saved' ? other : here;
  }
  const lab = pick('lab', base.lab, local.lab, remote.lab);
  const merged = { ...local, lab, modules: {} };
  // Signal settings, path and pin are a single experiment. Taking just the
  // seed or path from a concurrent edit could invalidate a comparison.
  const signal = (doc) => ({ settings: doc.modules.signal, experiment: doc.experiment });
  for (const name of modules) {
    let value;
    if (name === 'signal') {
      const picked = pick(name, signal(base), signal(local), signal(remote));
      merged.experiment = picked.experiment;
      value = picked.settings;
    } else value = pick(name, base.modules[name], local.modules[name], remote.modules[name]);
    if (value !== undefined) merged.modules[name] = value;
  }
  return { merged, conflicts };
}

export function sharedWorkspace({ initial, read, active, replace, report }) {
  let base = initial,
    paused = false;
  const bar = document.createElement('div');
  bar.id = 'workspaceChanges';
  bar.hidden = true;
  bar.setAttribute('role', 'alert');
  bar.innerHTML =
    '<span></span><button type="button" class="secondary">Load saved changes</button><button type="button" class="primary">Keep this tab</button>';
  document.body.append(bar);
  const [accept, keep] = bar.querySelectorAll('button');
  function sync(write, choice) {
    try {
      const latest = restore(localStorage);
      const local = read();
      const changed = !same(base, latest);
      const { merged, conflicts } = reconcile(base, local, latest, active(), choice);
      if (conflicts.length && !choice) {
        paused = true;
        bar.querySelector('span').textContent =
          'Another tab changed ' + conflicts.join(', ') + '. Autosave paused.';
        bar.hidden = false;
        report('Autosave paused');
        return false;
      }
      if (write && (localStorage.getItem(key) === null || !same(merged, latest)))
        persist(localStorage, merged);
      base = write ? restore(localStorage) : latest;
      bar.hidden = true;
      paused = false;
      if (changed) replace(merged, choice === 'saved' && conflicts.length > 0);
      report('');
      return true;
    } catch (e) {
      report('Autosave unavailable. Export your work. ' + e.message);
      return false;
    }
  }
  accept.onclick = () => sync(true, 'saved');
  keep.onclick = () => sync(true, 'here');
  window.addEventListener('storage', (e) => {
    if (e.key === key || e.key === null) sync(false);
  });
  window.addEventListener('beforeunload', (event) => {
    if (paused) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  return {
    save: () => sync(true),
    get paused() {
      return paused;
    },
  };
}
