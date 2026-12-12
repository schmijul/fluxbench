import { evaluateBackoff } from './assessment.mjs';
import { simulate } from './ofdm.mjs';
import { readCapture } from './stream-files.mjs';

self.onmessage = async ({ data: { config, files, requirements } }) => {
  try {
    if (files) {
      const { sampleRate, samples } = await readCapture(files);
      if (sampleRate && sampleRate !== config.sampleRate)
        throw Error('Sample rate differs from OFDM settings.');
      const { metrics } = simulate(config, samples);
      if (!Number.isFinite(metrics.evm)) throw Error('No usable EVM in this capture.');
      const digest = crypto.subtle ? await crypto.subtle.digest('SHA-256', samples) : null;
      const hash =
        digest && Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
      postMessage({ metrics, hash });
    } else {
      postMessage(evaluateBackoff(config, requirements, (i, n) => postMessage({ progress: i + ' / ' + n })));
    }
  } catch (e) {
    postMessage({ error: e.message });
  }
};
