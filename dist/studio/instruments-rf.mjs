import { fftRadix2 } from '../fpga/iq.js';

const tau = 2 * Math.PI;
const db = (power) => 10 * Math.log10(Math.max(1e-30, power));
function between(x, lo, hi, name, whole = false) {
  if (!Number.isFinite(x) || x < lo || x > hi || (whole && !Number.isInteger(x)))
    throw Error(name + ' must be ' + (whole ? 'an integer ' : '') + 'between ' + lo + ' and ' + hi + '.');
}
export function generate({ source, rate, count, f0, f1, amplitude, period, duty, phaseNoise, table }) {
  between(rate, 1, 1e12, 'Sample rate');
  between(count, 32, 1048576, 'Length', true);
  between(amplitude, -180, 24, 'Amplitude');
  if (!['tone', 'chirp', 'pulse', 'two', 'table'].includes(source)) throw Error('Choose a generator source.');
  if (source !== 'table') between(f0, -rate / 2, rate / 2, 'Frequency');
  if (source === 'chirp' || source === 'two') between(f1, -rate / 2, rate / 2, 'Second frequency');
  if (source === 'pulse') {
    between(period, 2, 1e9, 'Pulse period', true);
    between(duty, 0.01, 100, 'Duty');
  }
  between(phaseNoise, 0, 180, 'Phase jitter');
  const n = count;
  const samples = new Float32Array(2 * n);
  const gain = 10 ** (amplitude / 20);
  let entries;
  if (source === 'table') {
    if (typeof table !== 'string' || !table.trim() || table.length > 65536)
      throw Error('Use up to 64 KiB of samples.');
    entries = table
      .trim()
      .split(/\r?\n/)
      .map((line, i) => {
        const fields = line.trim().split(',');
        if (
          fields.length > 2 ||
          fields.some((x) => !x.trim() || !Number.isFinite(Number(x)) || Math.abs(Number(x)) > 1e10)
        )
          throw Error('Enter I or I,Q on line ' + (i + 1) + '.');
        return [Number(fields[0]), Number(fields[1] ?? 0)];
      });
  }
  let seed = 427;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  for (let i = 0; i < n; i++) {
    let x, y;
    if (source === 'table') [x, y] = entries[i % entries.length];
    else {
      if (source === 'pulse' && i % period >= (period * duty) / 100) continue;
      // Integrate the linear instantaneous frequency to keep the chirp phase continuous.
      const phase = (tau * i * (source === 'chirp' ? f0 + (0.5 * (f1 - f0) * i) / (n - 1) : f0)) / rate;
      x = Math.cos(phase);
      y = Math.sin(phase);
      if (source === 'two') {
        x = (x + Math.cos((tau * i * f1) / rate)) / 2;
        y = (y + Math.sin((tau * i * f1) / rate)) / 2;
      }
    }
    const jitter =
      ((phaseNoise * Math.PI) / 180) * Math.sqrt(-2 * Math.log(random())) * Math.cos(tau * random());
    samples[2 * i] = gain * (x * Math.cos(jitter) - y * Math.sin(jitter));
    samples[2 * i + 1] = gain * (y * Math.cos(jitter) + x * Math.sin(jitter));
  }
  return samples;
}

// Integrate the displayed two-sided PSD using the fraction of each FFT cell
// overlapping a rectangular channel. The Nyquist cell wraps to both ends.
export function adjacent(psd, rate, center, width, spacing) {
  const df = rate / psd.length;
  if (
    ![center, width, spacing].every(Number.isFinite) ||
    width < df ||
    spacing < width ||
    Math.abs(center) + spacing + width / 2 > rate / 2
  )
    throw Error('Use width ≥ one bin, spacing ≥ width and keep all three channels inside ±Fs/2.');
  function integrate(f) {
    const lo = (f - width / 2) / df + psd.length / 2,
      hi = lo + width / df;
    let power = 0;
    for (let i = Math.round(lo); i <= Math.round(hi); i++) {
      const fraction = Math.min(i + 0.5, hi) - Math.max(i - 0.5, lo);
      power += fraction * psd[i % psd.length] * df;
    }
    return power;
  }
  const main = integrate(center),
    lower = integrate(center - spacing),
    upper = integrate(center + spacing);
  if (!(main > 0)) throw Error('No measurable power in the center channel.');
  return { power: db(main), lower: lower ? db(main / lower) : null, upper: upper ? db(main / upper) : null };
}

export function analyze(samples, rate, { size, vbw, center, width, spacing }) {
  between(rate, 1, 1e12, 'Sample rate');
  between(size, 32, 65536, 'FFT size', true);
  between(vbw, 0, rate, 'Video bandwidth');
  if (size & (size - 1)) throw Error('Choose a power-of-two FFT size.');
  const count = samples.length / 2;
  between(count, 32, 4200000, 'Capture length', true);
  const n = Math.min(size, 2 ** Math.floor(Math.log2(count)));
  const win = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((tau * i) / n));
  const re = new Float64Array(n),
    im = new Float64Array(n),
    psd = new Float64Array(n),
    phase = new Float64Array(n / 2);
  let total = 0,
    peak = 0,
    zero = false;
  for (let i = 0; i < samples.length; i += 2) {
    const power = samples[i] ** 2 + samples[i + 1] ** 2;
    if (!Number.isFinite(power)) throw Error('Non-finite I/Q sample.');
    if (power === 0) zero = true;
    total += power;
    peak = Math.max(peak, power);
  }
  if (!total) throw Error('The entire waveform is zero.');
  const blocks = Math.floor(count / n),
    df = rate / n;
  const alpha = -Math.expm1((-tau * vbw * n) / rate);
  // Periodic Hann. Divide by Fs * sum(w²) to express power per Hz.
  const norm = 1 / (rate * n * 0.375);
  let drift = 0,
    residual = 0;
  for (let b = 0; b < blocks; b++) {
    const offset = 2 * n * b;
    const mix = !b ? 1 : vbw ? alpha : 1 / (b + 1);
    for (let i = 0; i < n; i++) {
      re[i] = samples[offset + 2 * i] * win[i];
      im[i] = samples[offset + 2 * i + 1] * win[i];
    }
    fftRadix2(re, im);
    for (let i = 0; i < n; i++) {
      const j = (i + n / 2) % n;
      psd[j] += mix * ((re[i] ** 2 + im[i] ** 2) * norm - psd[j]);
    }
    if (zero) continue;
    // Fit the unwrapped phase independently per record. Positive-frequency
    // two-sided phase PSD equals L(f) under the small-PM approximation.
    let sum = 0,
      slope = 0,
      prev = 0,
      angle = 0;
    const mid = (n - 1) / 2;
    for (let i = 0; i < n; i++) {
      const v = Math.atan2(samples[offset + 2 * i + 1], samples[offset + 2 * i]);
      const delta = v - prev;
      angle += delta - tau * Math.round(delta / tau);
      prev = v;
      re[i] = angle;
      sum += angle;
      slope += angle * (i - mid);
    }
    slope *= 12 / (n * (n * n - 1));
    drift += slope;
    im.fill(0);
    for (let i = 0; i < n; i++) {
      const err = re[i] - sum / n - slope * (i - mid);
      residual += err * err;
      re[i] = err * win[i];
    }
    fftRadix2(re, im);
    for (let i = 2; i < n / 2; i++) phase[i] += mix * ((re[i] ** 2 + im[i] ** 2) * norm - phase[i]);
  }
  const sigma = Math.sqrt(residual / (blocks * n));
  let aclr;
  try {
    aclr = adjacent(psd, rate, center, width, spacing);
  } catch (e) {
    aclr = { error: e.message };
  }
  const phaseError = zero
    ? 'Phase is undefined at zero amplitude. Select a continuous tone.'
    : sigma > 0.35
      ? 'Large residual phase. Select an isolated, unmodulated carrier.'
      : '';
  return {
    rate,
    count,
    n,
    blocks,
    df,
    rbw: 1.5 * df,
    power: db(total / count),
    papr: db((peak * count) / total),
    peak: db(peak),
    aclr,
    spectrum: psd.map(db),
    phase: phaseError ? null : phase.slice(2).map(db),
    phaseError,
    sigma: zero ? null : sigma,
    carrier: zero ? null : (drift * rate) / (tau * blocks),
  };
}
export function spectrumCsv(result, phase = false) {
  const data = phase ? result.phase : result.spectrum;
  if (!data) throw Error(result.phaseError);
  const rows = [phase ? 'offset_Hz,L_dBc_per_Hz' : 'frequency_Hz,PSD_dBFS_per_Hz'];
  const includeMask = phase && result.limits;
  if (includeMask) rows[0] += ',limit_dBc_per_Hz';
  for (let i = 0; i < data.length; i++)
    rows.push(
      (i + (phase ? 2 : -result.n / 2)) * result.df +
        ',' +
        data[i] +
        (includeMask ? ',' + (result.limits[i] ?? '') : ''),
    );
  return rows.join('\n') + '\n';
}

// Integrate the displayed single-sideband curve in linear units. A manually
// measured scale correction applies to density, never to the baseband samples.
// The independent RF clock converts phase error to equivalent edge jitter.
export function phaseReport(result, { correction = 0, carrierHz = 0, mask = '' } = {}) {
  if (!result.phase) throw Error(result.phaseError);
  between(correction, -100, 100, 'Reference correction');
  between(carrierHz, 0, 1e12, 'RF carrier');
  if (typeof mask !== 'string' || mask.length > 8192) throw Error('Use up to 8192 characters for the mask.');
  const { df } = result;
  const phase = result.phase.map((value) => value + correction);
  const radians = Math.sqrt(2 * df * phase.reduce((sum, value) => sum + 10 ** (value / 10), 0));
  const jitter = carrierHz ? radians / (tau * carrierHz) : null;
  if (!mask.trim()) return { phase, radians, jitter };
  const points = [];
  for (const row of mask.trim().split(/\r?\n/)) {
    const fields = row.split(',');
    const [f, density] = fields.map(Number);
    if (
      fields.length !== 2 ||
      fields.some((x) => !x.trim()) ||
      !Number.isFinite(f) ||
      !Number.isFinite(density) ||
      density < -300 ||
      density > 100 ||
      f <= (points.at(-1)?.[0] ?? 0)
    )
      throw Error('Enter increasing positive offsets in Hz and limits in dBc/Hz, one pair per line.');
    points.push([f, density]);
  }
  if (points.length < 2) throw Error('Enter at least two mask points.');
  if (points[0][0] < 2 * df || points.at(-1)[0] > (phase.length + 1) * df)
    throw Error('Mask outside the displayed offsets. Increase the FFT size or change the rate.');
  // Interpolate the limit in dB over log-frequency. Only compare actual FFT bins.
  const limits = new Array(phase.length).fill(null);
  let edge = 1,
    margin = Infinity,
    worst,
    checked = 0;
  for (let i = 0; i < phase.length; i++) {
    const f = (i + 2) * df;
    if (f < points[0][0] || f > points.at(-1)[0]) continue;
    while (f > points[edge][0]) edge++;
    const [a, lo] = points[edge - 1],
      [b, hi] = points[edge];
    limits[i] = lo + ((hi - lo) * Math.log(f / a)) / Math.log(b / a);
    checked++;
    if (limits[i] - phase[i] < margin) {
      margin = limits[i] - phase[i];
      worst = f;
    }
  }
  if (checked < 2) throw Error('The mask must cover at least two FFT bins.');
  return { phase, radians, jitter, limits, margin, worst, checked };
}

// Seek the first qualifying sample pair strictly after the cursor. Stepping
// forward one sample each time disambiguates a flat segment at the threshold.
export function nextEdge(iq, cursor, { trigger, slope, threshold }) {
  if (
    !['i', 'q', 'envelope'].includes(trigger) ||
    !['rising', 'falling'].includes(slope) ||
    !Number.isFinite(threshold)
  )
    throw Error('Choose a trigger channel, edge and finite level.');
  if (trigger === 'envelope' && threshold < 0) throw Error('Use a nonnegative envelope level.');
  const sample = (i) =>
    trigger === 'envelope' ? iq[2 * i] ** 2 + iq[2 * i + 1] ** 2 : iq[2 * i + Number(trigger === 'q')];
  const level = trigger === 'envelope' ? threshold ** 2 : threshold;
  let previous = sample(cursor);
  for (let i = cursor + 1; i < iq.length / 2; i++) {
    const current = sample(i);
    if (slope === 'rising' ? previous < level && current >= level : previous > level && current <= level)
      return i;
    previous = current;
  }
  return null;
}
