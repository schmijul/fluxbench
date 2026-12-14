import { fftRadix2 } from '../fpga/iq.js';
import { analyze } from './instruments-rf.mjs';

const tau = 2 * Math.PI;
const oversample = 4;
const zeroes = (n) => new Float64Array(n);

export function bins(input, start, n) {
  const re = zeroes(n),
    im = zeroes(n);
  for (let k = 0; k < n; k++) {
    re[k] = input[2 * (start + k)];
    im[k] = input[2 * (start + k) + 1];
  }
  fftRadix2(re, im);
  return [re, im];
}

export function emit(frame, start, cp, re, im) {
  const n = re.length;
  fftRadix2(re, im, true);
  for (let k = 0; k < n + cp; k++) {
    const j = (k + n - cp) % n;
    frame[2 * (start + k)] = re[j];
    frame[2 * (start + k) + 1] = im[j];
  }
}

// Regenerate each CP at 4x rate from the occupied spectrum. Measure the PA
// output before the ideal FFT-domain receive filter removes adjacent bands.
export function transmit(input, config, widthBins, backoff) {
  const { fft: n, cp, sampleRate } = config;
  const stride = n + cp,
    m = n * oversample;
  const offset = (k) => (k < n / 2 ? k : k + m - n);
  const samples = new Float32Array(input.length * oversample);
  const out = backoff ? new Float32Array(input.length) : input;
  const sat2 = 0.25 ** 2 * 10 ** (backoff / 10);
  const x = zeroes(m),
    y = zeroes(m);
  for (let start = 0; start < input.length / 2; start += stride) {
    const [re, im] = bins(input, start + cp, n);
    x.fill(0);
    y.fill(0);
    for (let k = 0; k < n; k++) {
      x[offset(k)] = oversample * re[k];
      y[offset(k)] = oversample * im[k];
    }
    fftRadix2(x, y, true);
    if (backoff) {
      for (let j = 0; j < m; j++) {
        const gain = (1 + ((x[j] ** 2 + y[j] ** 2) / sat2) ** 2) ** -0.25;
        x[j] *= gain;
        y[j] *= gain;
      }
    }
    for (let j = 0; j < stride * oversample; j++) {
      const k = (j + m - cp * oversample) % m;
      const i = 2 * (start * oversample + j);
      samples[i] = x[k];
      samples[i + 1] = y[k];
    }
    if (backoff) {
      fftRadix2(x, y);
      for (let k = 0; k < n; k++) {
        re[k] = x[offset(k)] / oversample;
        im[k] = y[offset(k)] / oversample;
      }
      emit(out, start, cp, re, im);
    }
  }
  const width = sampleRate * (widthBins / n);
  const {
    papr,
    aclr,
    blocks,
    count,
    n: fft,
  } = analyze(samples.subarray(4 * stride * oversample), sampleRate * oversample, {
    size: 2 * m,
    vbw: 0,
    center: 0,
    width,
    spacing: sampleRate,
  });
  if (aclr.error) throw Error(aclr.error);
  return {
    out,
    spectrum: {
      paprDb: papr,
      lowerDb: aclr.lower,
      upperDb: aclr.upper,
      widthHz: width,
      spacingHz: sampleRate,
      oversample,
      blocks,
      fft,
      count,
    },
  };
}

// Bounded interpolation around each input sample. The transmitter is silent
// outside the frame. Clock offsets include loss of samples at the frame edge.
function sample(input, t) {
  const base = Math.floor(t);
  let re = 0,
    im = 0,
    sum = 0;
  for (let k = base - 11; k <= base + 12; k++) {
    const u = t - k;
    const w = (u ? Math.sin(Math.PI * u) / (Math.PI * u) : 1) * (0.5 + 0.5 * Math.cos((Math.PI * u) / 12));
    sum += w;
    re += (input[2 * k] ?? 0) * w;
    im += (input[2 * k + 1] ?? 0) * w;
  }
  return [re / sum, im / sum];
}

// A shared LO and ADC clock drive both receive branches. The Q-axis
// imbalance also introduces a conjugated image that a scalar matrix cannot undo.
export function receiver(inputs, c, phaseSteps, noise) {
  const gain = 10 ** (c.iqGain / 20);
  const q = gain * Math.cos((tau * c.iqPhase) / 360),
    i = gain * Math.sin((tau * c.iqPhase) / 360);
  const rate = 1 + c.sfo * 1e-6;
  const phases = zeroes(inputs[0].length / 2);
  const output = inputs.map(() => zeroes(inputs[0].length));
  let theta = 0;
  for (let t = 0; t < phases.length; t++) {
    theta += phaseSteps[t];
    phases[t] = theta;
    const cos = Math.cos(theta),
      sin = Math.sin(theta);
    for (let r = 0; r < 2; r++) {
      const [a, b] = c.sfo ? sample(inputs[r], t * rate) : [inputs[r][2 * t], inputs[r][2 * t + 1]];
      const x = a * cos - b * sin,
        y = a * sin + b * cos;
      output[r][2 * t] = x + noise[r][2 * t];
      output[r][2 * t + 1] = x * i + y * q + noise[r][2 * t + 1];
    }
  }
  return { output, phase: (t) => phases[Math.round(t)], analytic: [(1 + q) / 2, i / 2] };
}
