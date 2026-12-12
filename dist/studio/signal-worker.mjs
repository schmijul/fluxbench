import { ccdf, spectrum, resources } from './signal-instruments.mjs';
import { simulate } from './ofdm.mjs';
import { readCapture } from './stream-files.mjs';

self.onmessage = async ({ data: { config, network, files, snrs, lab, point } }) => {
  try {
    let capture = null,
      transfer = null,
      note = '';
    if (files) {
      const loaded = await readCapture(files);
      if (loaded.sampleRate && loaded.sampleRate !== config.sampleRate)
        throw Error('Capture rate differs. Set TX to ' + loaded.sampleRate + ' samples/s, then retry.');
      capture = loaded.samples;
      note = 'Captured RX · ' + loaded.name + ' · channel bypassed';
    } else if (network) {
      const { networkResponse, networkCenter } = await import('./network-core.mjs');
      const center = networkCenter(network);
      const frequencies = Array.from(
        { length: config.fft },
        (_, i) => center + ((i < config.fft / 2 ? i : i - config.fft) * config.sampleRate) / config.fft,
      );
      transfer = networkResponse(network, frequencies);
      note = 'S21 · ' + center / 1e6 + ' MHz · per-bin model without intersymbol interference';
    }
    let apply = null;
    if (lab) {
      const { labFrame } = await import('./stream-core.mjs');
      apply = (frame) => {
        const { output, delay, label, warnings } = labFrame(lab, config.sampleRate, point, frame);
        note =
          'Lab · ' +
          label +
          ' · ' +
          delay +
          ' samples aligned · ' +
          config.channel +
          (warnings.length ? ' · ' + warnings.join(' ') : '');
        return output;
      };
    }
    const result = simulate(config, capture, transfer, apply);
    if (snrs) {
      result.sweep = [];
      for (const snr of snrs) {
        const {
          metrics: { ber, ser, evm },
        } = simulate({ ...config, snr }, null, transfer);
        result.sweep.push({ snr, ber, ser, evm });
        self.postMessage({ progress: result.sweep.length + '/' + snrs.length });
      }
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
    self.postMessage({ result, note }, [result.tx.buffer, result.rx.buffer]);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};
