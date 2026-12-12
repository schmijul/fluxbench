import { fftRadix2 } from '../fpga/iq.js';

export const range = (n) => Array.from({ length: n }, (_, i) => i);
export function integer(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw Error(`${label} must be an integer from ${min} to ${max}.`);
  return value;
}
export function timeSymbol(bins, prefix = 0) {
  const n = bins.length,
    re = bins.map((z) => z[0]),
    im = bins.map((z) => z[1]);
  fftRadix2(re, im, true);
  return range(n + prefix).map((i) => [re[(n + i - prefix) % n], im[(n + i - prefix) % n]]);
}
export function transform(iq, start, size, cfo) {
  if (start < 0 || 2 * (start + size) > iq.length) throw Error('Recording ends before the complete frame.');
  const re = new Float64Array(size),
    im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const t = start + i,
      c = Math.cos(cfo * t),
      s = Math.sin(cfo * t);
    re[i] = iq[2 * t] * c + iq[2 * t + 1] * s;
    im[i] = iq[2 * t + 1] * c - iq[2 * t] * s;
  }
  fftRadix2(re, im);
  return range(size).map((k) => [re[k], im[k]]);
}
export function ratio([a, b], [x, y]) {
  const p = x * x + y * y || 1e-16;
  return [(a * x + b * y) / p, (b * x - a * y) / p];
}
export function phaseLag(iq, start, length, lag) {
  let re = 0,
    im = 0;
  for (let i = 2 * start; i < 2 * (start + length); i += 2) {
    const k = i + 2 * lag;
    re += iq[i] * iq[k] + iq[i + 1] * iq[k + 1];
    im += iq[i] * iq[k + 1] - iq[i + 1] * iq[k];
  }
  return Math.atan2(im, re) / lag;
}
export function validateIQ(iq, minSamples) {
  if (iq.length < minSamples * 2 || iq.length % 2)
    throw Error(`Expected at least ${minSamples} complex samples.`);
  if (!iq.every(Number.isFinite)) throw Error('Recording contains invalid samples.');
}
// Complex baseband channel. SNR is relative to mean power after the optional delayed tap.
export function channel(
  { samples, sampleRate },
  { snr = 30, offset = 0, echo = false, seed = 1, delay = 0 } = {},
) {
  integer(delay, 0, 2048, 'Delay');
  integer(seed, 1, 0xffffffff, 'Seed');
  if (
    !Number.isFinite(snr) ||
    snr < -20 ||
    snr > 150 ||
    !Number.isFinite(offset) ||
    Math.abs(offset) > sampleRate / 2
  )
    throw Error('Invalid SNR or frequency offset.');
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 4294967296;
  }
  const iq = new Float32Array(samples.length + delay * 2);
  let power = 0;
  for (let i = 0; i < samples.length; i += 2) {
    const a = samples[i] - (echo && i >= 8 ? 0.34 * samples[i - 7] : 0),
      b = samples[i + 1] + (echo && i >= 8 ? 0.34 * samples[i - 8] : 0);
    const theta = (Math.PI * offset * i) / sampleRate;
    iq[2 * delay + i] = a * Math.cos(theta) - b * Math.sin(theta);
    iq[2 * delay + i + 1] = b * Math.cos(theta) + a * Math.sin(theta);
    power += a * a + b * b;
  }
  const sigma = Math.sqrt((power / samples.length) * 10 ** (-snr / 10));
  for (let i = 0; i < iq.length; i += 2) {
    const m = sigma * Math.sqrt(-2 * Math.log(rand())),
      phase = 2 * Math.PI * rand();
    iq[i] += m * Math.cos(phase);
    iq[i + 1] += m * Math.sin(phase);
  }
  return iq;
}
