import { catalog } from './data.js';

// Keep the limit already supported by version 1 projects.
export const MAX_COMPONENT_NAME_LENGTH = 256;
export const COMPONENT_NAME_ERROR = 'Use up to 256 characters without line breaks or control characters.';

export function normalizeComponentName(value) {
  // Reject controls, line separators and invisible directional controls, but
  // allow ordinary Unicode names (including joined emoji and marked scripts).
  if (typeof value !== 'string' || value.length > MAX_COMPONENT_NAME_LENGTH ||
      /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value)) {
    throw new Error(COMPONENT_NAME_ERROR);
  }
  return value.trim();
}

export function customComponentName(part) {
  if (part?.name === undefined) return '';
  try { return normalizeComponentName(part.name); }
  catch { return ''; }
}

export function componentTitle(part, fallback = catalog[part?.type]?.name ?? part?.type ?? '?') {
  return customComponentName(part) || fallback;
}

export function componentLabel(part, parts, fallback, numbered = true) {
  const title = componentTitle(part, fallback);
  // A custom name may repeat; the existing component number identifies a
  // specific instance, while wire links/selection continue to use stable IDs.
  const repeated = customComponentName(part) &&
    parts.some(other => other !== part && componentTitle(other) === title);
  return numbered || repeated ? `${title} #${parts.indexOf(part) + 1}` : title;
}
