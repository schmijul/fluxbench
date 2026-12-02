export const MINIMUM_UHD_VERSION = "4.9.0";

function parseVersion(value) {
  const match = typeof value === "string" && value.match(/^(\d+\.\d+(?:\.\d+){0,2})(?:[+-][\w.+-]+|\.[A-Za-z][\w.+-]*)?$/);
  if (!match) throw new Error(`Invalid UHD version: ${String(value)}`);
  const parts = match[1].split(".").map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part))) throw new Error(`Invalid UHD version: ${value}`);
  return parts;
}

export function compareUhdVersion(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 4; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}
