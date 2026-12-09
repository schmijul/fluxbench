import { parseIqSc16 } from '../fpga/iq.js';

export const SAMPLE_RATE = 1000000;
export const MAX_BYTES = 8192 * 4;

export function exampleSc16() {
  const count = 2048;
  const bytes = new Uint8Array(count * 4);
  const view = new DataView(bytes.buffer);
  for (let n = 0; n < count; n++) {
    const a = 2 * Math.PI * 20000 * n / SAMPLE_RATE;
    const b = 2 * Math.PI * 220000 * n / SAMPLE_RATE;
    view.setInt16(n * 4, Math.round(9000 * (Math.cos(a) + Math.cos(b))), true);
    view.setInt16(n * 4 + 2, Math.round(9000 * (Math.sin(a) + Math.sin(b))), true);
  }
  return bytes;
}

export function simulateSc16(bytes, cutoffHz, gainDb = 0, sampleRate = SAMPLE_RATE) {
  const samples = parseIqSc16(bytes);
  if (!samples.length) throw new RangeError('The SC16 file is empty.');
  if (!Number.isFinite(sampleRate) || sampleRate < 2001 || sampleRate > 100000000)
    throw new RangeError('Sample rate must be between 2,001 and 100,000,000 samples/s.');
  if (!Number.isFinite(cutoffHz) || cutoffHz < 1000 || cutoffHz >= sampleRate / 2)
    throw new RangeError('Cutoff must be at least 1,000 Hz and below half the sample rate.');
  if (!Number.isFinite(gainDb) || gainDb < -30 || gainDb > 12)
    throw new RangeError('Gain must be between −30 and 12 dB.');
  // A 65-tap unit-DC-gain Hamming-windowed sinc FIR.
  const length = 65, mid = (length - 1) / 2, f = cutoffHz / sampleRate;
  const coeffs = Array.from({length}, (_, k) => {
    const m = k - mid;
    const sinc = m === 0 ? 2 * f : Math.sin(2 * Math.PI * f * m) / (Math.PI * m);
    return sinc * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / (length - 1)));
  });
  const sum = coeffs.reduce((a, b) => a + b, 0);
  for (let k = 0; k < length; k++) coeffs[k] /= sum;
  const gain = 10 ** (gainDb / 20);
  const output = samples.map((_, n) => {
    let i = 0, q = 0;
    for (let k = 0; k < length && k <= n; k++) {
      i += coeffs[k] * samples[n-k][0] / 32768;
      q += coeffs[k] * samples[n-k][1] / 32768;
    }
    return [i * gain, q * gain];
  });
  const input = samples.map(([i, q]) => [i / 32768, q / 32768]);
  const level = values => {
    const p = values.reduce((acc,[i,q]) => acc + i*i + q*q, 0) / values.length;
    return p > 0 ? 10 * Math.log10(p) : -Infinity;
  };
  return {input, output, inputDbfs: level(input), outputDbfs: level(output), sampleCount: samples.length};
}

export function plotPath(values, lane = 0) {
  const shown = values.slice(0, Math.min(values.length, 256));
  if (!shown.length) return '';
  const step = shown.length > 1 ? 300 / (shown.length - 1) : 0;
  return shown.map((v, i) => (i ? 'L' : 'M') + (i * step).toFixed(2) + ',' + (45 - Math.max(-1.2, Math.min(1.2, v[lane])) * 35).toFixed(2)).join(' ');
}
