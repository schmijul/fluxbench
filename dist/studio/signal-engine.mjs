import { choices, defaults, simulate } from './ofdm.mjs';
import { networkCenter, networkResponse } from './network-core.mjs';
import { labFrame } from './stream-core.mjs';
import { checkPath, signalEngine } from './signal-path.mjs';
import { encodeCapture } from './stream-files.mjs';

// Hash decoded, little-endian CF32 pairs, not a local filename or container.
// This makes equivalent SC16, CSV and SigMF recordings interchangeable.
export async function capturePath(samples, sampleRate, expected) {
  if (expected) checkPath(expected);
  if (!globalThis.crypto?.subtle)
    throw Error('Capture verification requires Web Crypto. Open Fluxbench on localhost or HTTPS.');
  const digest = await crypto.subtle.digest('SHA-256', encodeCapture(samples, 'cf32'));
  const sha256 = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
  if (expected && (expected.sha256 !== sha256 || expected.sampleRate !== sampleRate))
    throw Error('This recording does not match the saved capture. Check the sample rate and SHA-256.');
  const path = { kind: 'capture', sampleRate, sha256 };
  checkPath(path);
  return path;
}

// All Studio, command-line and SDK runs enter here. Rebuild the graph and S21
// bins for each point, since either the sample rate or FFT size may change.
export function evaluateSignal(config, { path = { kind: 'baseband' }, lab, network, capture } = {}) {
  checkPath(path);
  const c = { ...defaults, ...config };
  let transfer = null,
    apply = null,
    note = '';
  if (path.kind === 'network') {
    if (!network || typeof network !== 'object' || Array.isArray(network))
      throw Error('Missing RF network. Open Network analyzer to configure it.');
    if (!choices.fft.includes(c.fft)) throw Error('Unsupported FFT size.');
    const center = networkCenter(network);
    const frequencies = Array.from(
      { length: c.fft },
      (_, i) => center + ((i < c.fft / 2 ? i : i - c.fft) * c.sampleRate) / c.fft,
    );
    transfer = networkResponse(network, frequencies);
    note = 'S21 · ' + center / 1e6 + ' MHz · per-bin model without intersymbol interference';
  } else if (path.kind === 'lab') {
    if (!Array.isArray(lab?.parts) || !Array.isArray(lab.wires))
      throw Error('Missing Lab wiring in this project.');
    apply = (frame) => {
      const { output, delay, label, warnings } = labFrame(lab, c.sampleRate, path.probe, frame);
      note =
        'Lab · ' +
        label +
        ' · ' +
        delay +
        ' samples aligned · ' +
        c.channel +
        (warnings.length ? ' · ' + warnings.join(' ') : '');
      return output;
    };
  } else if (path.kind === 'capture') {
    if (!capture) throw Error('Reattach the saved RX capture before running this experiment.');
    if (path.sampleRate !== c.sampleRate) throw Error('Capture rate differs from OFDM settings.');
    note = 'Captured RX · ' + path.sha256.slice(0, 10) + ' · channel bypassed';
  }
  if (capture && path.kind !== 'capture') throw Error('Choose a capture or a simulated path.');
  const result = simulate(config, capture ?? null, transfer, apply);
  return { ...result, path, note, engine: signalEngine };
}

export function sweepSignal(config, snrs, inputs, report) {
  if (inputs?.path?.kind === 'capture') throw Error('Choose a simulated signal path to sweep SNR.');
  const c = { ...defaults, ...config };
  if (c.channel === 'ideal') throw Error('Choose a noisy channel for the SNR sweep.');
  if (
    !Array.isArray(snrs) ||
    !snrs.length ||
    snrs.length > 128 ||
    (c.symbols + 2) * (c.fft + c.cp) * snrs.length > 5_000_000
  )
    throw Error('Use up to 128 SNR points with at most 5 million total samples.');
  return snrs.map((snr, index) => {
    const { metrics } = evaluateSignal({ ...config, snr }, inputs);
    report?.(index + 1, snrs.length);
    return metrics;
  });
}
