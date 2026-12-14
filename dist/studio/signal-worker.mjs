import { ccdf, spectrum, resources } from './signal-instruments.mjs';
import { evaluateSignal, capturePath, sweepSignal } from './signal-engine.mjs';
import { readCapture } from './stream-files.mjs';

async function measure({ config, path, lab, network, files, snrs }) {
  let capture;
  if (files) {
    const loaded = await readCapture(files);
    if (loaded.sampleRate && loaded.sampleRate !== config.sampleRate)
      throw Error('Capture rate differs. Set TX to ' + loaded.sampleRate + ' samples/s, then retry.');
    capture = loaded.samples;
    path = await capturePath(capture, config.sampleRate, path);
  }
  const inputs = { path, lab, network, capture };
  const result = evaluateSignal(config, inputs);
  if (snrs) {
    result.sweep = sweepSignal(config, snrs, inputs, (i, n) => self.postMessage({ progress: i + '/' + n }));
  }
  for (const lane of ['Tx', 'Rx']) {
    const samples = result[lane.toLowerCase()];
    result['ccdf' + lane] = ccdf(samples);
    const spectra = (result['analyzer' + lane] = {});
    for (let n = 128; n <= result['spectrum' + lane].length; n *= 2) {
      spectra[n] = {
        avg: n === result['spectrum' + lane].length ? result['spectrum' + lane] : spectrum(samples, n),
        peak: spectrum(samples, n, true),
      };
    }
  }
  result.resources = resources(result);
  delete result.txBits;
  delete result.rxBits;
  return result;
}

self.onmessage = async ({ data }) => {
  try {
    const result = await measure(data);
    const buffers = [result.tx.buffer, result.rx.buffer];
    let pinned, pinError;
    if (data.pinned) {
      try {
        pinned = await measure(data.pinned);
        buffers.push(pinned.tx.buffer, pinned.rx.buffer);
      } catch (e) {
        pinError = e.message;
      }
    }
    self.postMessage({ result, pinned, pinError }, buffers);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};
