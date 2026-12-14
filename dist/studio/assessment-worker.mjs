import { evaluateBackoff } from './assessment.mjs';
import { capturePath, evaluateSignal } from './signal-engine.mjs';
import { readCapture } from './stream-files.mjs';

self.onmessage = async ({ data: { config, files, requirements, inputs } }) => {
  try {
    if (files) {
      const { sampleRate, samples } = await readCapture(files);
      if (sampleRate && sampleRate !== config.sampleRate)
        throw Error('Sample rate differs from OFDM settings.');
      const path = await capturePath(samples, config.sampleRate);
      const { metrics } = evaluateSignal(config, { path, capture: samples });
      if (!Number.isFinite(metrics.evm)) throw Error('No usable EVM in this capture.');
      postMessage({ metrics, hash: path.sha256 });
    } else {
      postMessage(
        evaluateBackoff(config, requirements, (i, n) => postMessage({ progress: i + ' / ' + n }), inputs),
      );
    }
  } catch (e) {
    postMessage({ error: e.message });
  }
};
