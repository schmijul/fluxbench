import { isLink, linkDefaults, runLink } from './radio-link.mjs';
import { channel } from './radio-dsp.mjs';
import { wlanTx, wlanRx } from './radio-wlan.mjs';
import { nrTx, nrRx } from './radio-nr.mjs';

export const defaults = Object.freeze({
  mode: 'wlan',
  ...linkDefaults,
  rate: 24,
  message: 'Fluxbench · OFDM loopback',
  pci: 321,
  index: 2,
  sfn: 427,
  secondHalf: false,
  snr: 29,
  offset: 1800,
  delay: 64,
  echo: false,
  seed: 42,
});

export function runFrame(settings = {}, capture = null) {
  const c = { ...defaults, ...settings };
  if (isLink(c.mode)) return runLink(c, capture);
  if (!['wlan', 'nr'].includes(c.mode)) throw Error('Choose WLAN or NR.');
  const nr = c.mode === 'nr',
    sampleRate = nr ? 3.84e6 : 20e6;
  let tx = null,
    rx;
  if (capture) {
    if (capture.sampleRate != null && capture.sampleRate !== sampleRate)
      throw Error('Select a recording at ' + sampleRate / 1e6 + ' MS/s.');
    rx = capture.samples;
  } else {
    let wave;
    if (nr) wave = nrTx(c);
    else {
      if (typeof c.message !== 'string' || c.message.length > 4091)
        throw Error('Enter up to 4091 payload bytes.');
      const payload = new TextEncoder().encode(c.message);
      if (payload.length > 4091) throw Error('A WLAN test payload may contain up to 4091 UTF-8 bytes.');
      wave = wlanTx({ payload, rate: c.rate });
    }
    tx = wave.samples;
    rx = channel(wave, c);
  }
  const result = { sampleRate, tx, rx };
  try {
    result.measurement = nr ? nrRx(rx) : wlanRx(rx);
  } catch (e) {
    // A bad frame is still a valid capture for export and further investigation.
    result.failure = e.message;
  }
  return result;
}
