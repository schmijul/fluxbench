import { modules, restore, key, v1Key, legacyKey, persist, encode } from './project.mjs';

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
  const message = bar.querySelector('span');
  const exportButton = document.createElement('button');
  exportButton.textContent = 'Emergency export';
  exportButton.type = 'button';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = 'Start fresh, keep backup';
  const backupButton = document.createElement('button');
  backupButton.type = 'button';
  backupButton.textContent = 'Download damaged backup';
  bar.append(exportButton, backupButton, reset);
  exportButton.hidden = backupButton.hidden = reset.hidden = true;
  let damaged = null;
  function savedRaw() {
    for (const name of [key, v1Key, legacyKey]) {
      const raw = localStorage.getItem(name);
      if (raw !== null) return { name, raw };
    }
    return null;
  }
  function download(name, raw) {
    const link = document.createElement('a');
    link.download = name;
    link.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  exportButton.onclick = () => {
    // Even when validation fails, preserve the unmodified in-memory document.
    const project = read();
    try { download('workspace-emergency.fluxbench-studio.json', encode(project)); }
    catch { download('workspace-emergency-raw.json', JSON.stringify(project, (_, value) => typeof value === 'number' && !Number.isFinite(value) ? String(value) : value, 2)); }
  };
  backupButton.onclick = () => {
    if (damaged) download('workspace-damaged-raw.json', damaged.raw);
  };
  reset.onclick = () => {
    try {
      const original = savedRaw();
      if (!damaged || !original || original.name !== damaged.name || original.raw !== damaged.raw)
        throw Error('Saved data changed in another tab. Reload before recovery.');
      const current = read();
      encode(current); // Validate before touching storage.
      let backup = key + '.recovery';
      for (let i = 1; localStorage.getItem(backup) !== null; i++) backup = key + '.recovery.' + i;
      localStorage.setItem(backup, damaged.raw);
      persist(localStorage, current);
      base = restore(localStorage);
      damaged = null;
      bar.hidden = true;
      paused = false;
      report('');
    } catch (e) {
      message.textContent = 'Not saved. Recovery failed; original data retained. ' + e.message;
      report(message.textContent);
    }
  };
  function recoverNotice(error, corrupt) {
    damaged = corrupt;
    paused = true;
    accept.hidden = keep.hidden = true;
    exportButton.hidden = false;
    backupButton.hidden = reset.hidden = !damaged;
    bar.hidden = false;
    message.textContent = 'Not saved. ' + (damaged ? 'Saved workspace is damaged. ' : '') + error.message;
    report(message.textContent);
  }
  function sync(write, choice) {
    try {
      let latest;
      try { latest = restore(localStorage); }
      catch (error) {
        recoverNotice(error, savedRaw());
        return false;
      }
      damaged = null;
      accept.hidden = keep.hidden = false;
      exportButton.hidden = backupButton.hidden = reset.hidden = true;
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
      let failed = [];
      if (write && (localStorage.getItem(key) === null || !same(merged, latest))) {
        failed = persist(localStorage, merged, latest);
      } else {
        // A storage event must not clear an existing unsaved warning just
        // because another tab saved a valid, unrelated section.
        try { encode(merged); } catch (error) {
          failed = [{ section: active(), error: error.message }];
        }
      }
      base = write ? restore(localStorage) : latest;
      if (changed) replace(merged, choice === 'saved' && conflicts.length > 0);
      if (failed.length) {
        recoverNotice(new Error(failed.map(f => f.section + ': ' + f.error).join('; ')), null);
        return false;
      }
      bar.hidden = true;
      paused = false;
      report('');
      return true;
    } catch (e) {
      recoverNotice(e, null);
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
  // Detect pre-existing damage immediately, even before the first edit.
  queueMicrotask(() => {
    try { restore(localStorage); }
    catch (error) {
      let raw = null;
      try { raw = savedRaw(); } catch {}
      recoverNotice(error, raw);
    }
  });
  return {
    save: () => sync(true),
    get paused() {
      return paused;
    },
  };
}
