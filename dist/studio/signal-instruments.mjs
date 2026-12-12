import { fftRadix2 } from '../fpga/iq.js';

// Fraction of instantaneous complex power at least x dB above its frame mean.
// This is sampled CCDF. No interpolation or intersample peak estimate.
export function ccdf(input) {
  const count = input.length / 2;
  let mean = 0;
  for (let i = 0; i < input.length; i++) mean += input[i] ** 2;
  mean /= count;
  const bins = new Uint32Array(81);
  for (let i = 0; i < input.length; i += 2) {
    const power = input[i] ** 2 + input[i + 1] ** 2;
    if (mean > 0 && power >= mean) {
      const bin = Math.min(bins.length - 1, Math.floor(40 * Math.log10(power / mean)));
      bins[bin]++;
    }
  }
  for (let i = bins.length - 2; i >= 0; i--) bins[i] += bins[i + 1];
  return Array.from(bins, (n) => (100 * n) / count);
}

// A bounded set of evenly spaced records makes the computation independent
// of capture duration. Hann noise bandwidth is 1.5 times the FFT bin width.
export function spectrum(input, n, maxHold = false) {
  const count = input.length / 2;
  if (!Number.isInteger(n) || n < 16 || n > 4096 || (n & (n - 1)) !== 0 || n > count)
    throw Error('Invalid analyzer FFT size.');
  const blocks = Math.min(64, Math.floor(count / n));
  const re = new Float64Array(n),
    im = new Float64Array(n),
    power = new Float64Array(n);
  const window = Float64Array.from(re, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  for (let t = 0; t < blocks; t++) {
    const start = Math.floor((t * (count - n)) / Math.max(1, blocks - 1));
    for (let i = 0; i < n; i++) {
      re[i] = input[2 * (start + i)] * window[i];
      im[i] = input[2 * (start + i) + 1] * window[i];
    }
    fftRadix2(re, im);
    for (let i = 0; i < n; i++) {
      const index = (i + n / 2) % n;
      const p = (re[i] ** 2 + im[i] ** 2) / (n * n * 0.375);
      power[index] = maxHold ? Math.max(power[index], p) : power[index] + p / blocks;
    }
  }
  return Array.from(power, (p) => 10 * Math.log10(Math.max(1e-20, p)));
}

export function risingEdge(input, start, threshold) {
  for (let i = Math.max(1, start); i < input.length / 2; i++)
    if (input[2 * i - 2] < threshold && input[2 * i] >= threshold) return i;
  return null;
}

// A bounded, time-ordered view of the actual transmitted payload. Remove the
// prefix before the FFT, preserving the original relative bin amplitude.
export function resources({ config: { fft, cp, symbols }, carriers, pilots, tx }) {
  const count = Math.min(64, symbols);
  const power = new Float32Array(count * fft);
  const re = new Float64Array(fft),
    im = new Float64Array(fft);
  const norm = (carriers.length + pilots.length) / (0.25 * fft) ** 2;
  for (let symbol = 0; symbol < count; symbol++) {
    const start = (symbol + 2) * (fft + cp) + cp;
    for (let i = 0; i < fft; i++) {
      re[i] = tx[2 * (start + i)];
      im[i] = tx[2 * (start + i) + 1];
    }
    fftRadix2(re, im);
    for (let i = 0; i < fft; i++) {
      const index = (i + fft / 2) % fft;
      power[symbol * fft + index] = norm * (re[i] ** 2 + im[i] ** 2);
    }
  }
  return power;
}
