import { parseProject, serializeProject } from '../project/codec.js';

import { baseband, checkExperiment } from './signal-path.mjs';

export const key = 'fluxbench.workspace.2';
export const v1Key = 'fluxbench.workspace.1';
export const legacyKey = 'fluxbench.studio.1';
export const modules = [
  'signal',
  'circuit',
  'network',
  'stream',
  'hardware',
  'flow',
  'instruments',
  'radio',
  'physics',
  'receiver',
  'arrays',
];
export const maxBytes = 12_000_000;
export const create = (lab = { name: 'Untitled bench', parts: [], wires: [], scripts: {} }) => ({
  format: 'fluxbench-studio',
  version: 2,
  experiment: baseband(),
  lab,
  modules: {},
});
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function check(value, depth = 0) {
  if (depth > 20) throw new Error('Project nesting exceeds 20 levels.');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite project value.');
  if (!value || typeof value !== 'object') return;
  for (const name of Object.keys(value)) {
    if (name === 'prototype' || Object.hasOwn(Object.prototype, name))
      throw new Error('Reserved project key.');
    check(value[name], depth + 1);
  }
}
export function decode(text) {
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error('Studio projects must fit in 12 MB.');
  const doc = JSON.parse(text);
  if (doc?.format === 'fluxbench') return create(parseProject(text));
  if (doc?.format !== 'fluxbench-studio' || ![1, 2].includes(doc.version) || !record(doc.modules))
    throw new Error('Expected a Fluxbench or Studio v1 or v2 project.');
  for (const [name, value] of Object.entries(doc.modules)) {
    if (!modules.includes(name) || !record(value)) throw new Error('Invalid Studio tool settings.');
  }
  check(doc.modules);
  const project = create(parseProject(JSON.stringify(doc.lab)));
  if (doc.version === 2) {
    check(doc.experiment);
    checkExperiment(doc.experiment);
    const pin = doc.experiment.pinned;
    if (pin?.lab) {
      const { parts, wires } = parseProject(JSON.stringify({ format: 'fluxbench', version: 1, ...pin.lab }));
      pin.lab = { parts, wires };
    }
    if (doc.experiment.path.kind === 'network' && !doc.modules.network)
      throw Error('Missing RF network in this project.');
    project.experiment = doc.experiment;
  }
  return { ...project, modules: doc.modules };
}
export function encode(project) {
  check(project.modules);
  check(project.experiment);
  const text = JSON.stringify({ ...project, lab: JSON.parse(serializeProject(project.lab)) }, null, 2);
  decode(text + '\n');
  return text + '\n';
}
export function restore(storage) {
  const raw = storage.getItem(key) ?? storage.getItem(v1Key);
  if (raw !== null && raw !== undefined) return decode(raw);
  const old = storage.getItem(legacyKey);
  return old !== null && old !== undefined ? create(JSON.parse(serializeProject(JSON.parse(old)))) : create();
}
function storageText(project) {
  check(project.modules);
  check(project.experiment);
  const raw = JSON.stringify({ ...project, lab: JSON.parse(serializeProject(project.lab)) });
  if (new TextEncoder().encode(raw).length > maxBytes) throw Error('Studio projects must fit in 12 MB.');
  decode(raw);
  return raw;
}

// Retain the verified stored section on invalid edits. Signal settings,
// experiment and its linked network remain an atomic group when dependent.
export function persist(storage, project, previous) {
  let raw;
  try { raw = storageText(project); }
  catch (error) {
    if (!previous) throw error;
    let valid = previous;
    const failed = [];
    function apply(section, candidate) {
      try {
        storageText(candidate);
        valid = candidate;
      } catch (e) { failed.push({ section, error: e.message }); }
    }
    const withModules = (names) => {
      const result = { ...valid.modules };
      for (const name of names) {
        if (Object.hasOwn(project.modules, name)) result[name] = project.modules[name];
        else delete result[name];
      }
      return result;
    };
    apply('lab', { ...valid, lab: project.lab });
    const linkedNetwork = [valid, project].some(doc => doc.experiment?.path?.kind === 'network');
    const signalNames = linkedNetwork ? ['signal', 'network'] : ['signal'];
    apply('signal', { ...valid, experiment: project.experiment, modules: withModules(signalNames) });
    for (const name of modules) {
      if (!signalNames.includes(name)) apply(name, { ...valid, modules: withModules([name]) });
    }
    if (!failed.length) throw error;
    storage.setItem(key, storageText(valid));
    return failed;
  }
  storage.setItem(key, raw);
  return [];
}
// Immutable snapshots. Unchanged modules are shared between history entries.
export function timeline(initial) {
  let current = initial;
  const before = [],
    after = [];
  function append(stack, item) {
    stack.push(item);
    if (stack.length > 40) stack.shift();
  }
  function step(from, to) {
    if (from.length) {
      append(to, current);
      current = from.pop();
    }
    return current;
  }
  return {
    get value() {
      return current;
    },
    get canUndo() {
      return before.length > 0;
    },
    get canRedo() {
      return after.length > 0;
    },
    reset(next) {
      before.length = after.length = 0;
      current = next;
    },
    push(next) {
      append(before, current);
      current = next;
      after.length = 0;
      return next;
    },
    undo: () => step(before, after),
    redo: () => step(after, before),
  };
}
