import { parseProject, serializeProject } from '../project/codec.js';

export const key = 'fluxbench.workspace.1';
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
  version: 1,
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
  if (doc?.format !== 'fluxbench-studio' || doc.version !== 1 || !record(doc.modules))
    throw new Error('Expected a Fluxbench or Studio v1 project.');
  for (const [name, value] of Object.entries(doc.modules)) {
    if (!modules.includes(name) || !record(value)) throw new Error('Invalid Studio tool settings.');
  }
  check(doc.modules);
  return { ...create(parseProject(JSON.stringify(doc.lab))), modules: doc.modules };
}
export function encode(project) {
  const text = JSON.stringify({ ...project, lab: JSON.parse(serializeProject(project.lab)) }, null, 2);
  decode(text + '\n');
  return text + '\n';
}
export function restore(storage) {
  const raw = storage.getItem(key);
  if (raw) return decode(raw);
  const old = storage.getItem(legacyKey);
  return old ? create(JSON.parse(serializeProject(JSON.parse(old)))) : create();
}
export function persist(storage, project) {
  storage.setItem(key, JSON.stringify({ ...project, lab: JSON.parse(serializeProject(project.lab)) }));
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
