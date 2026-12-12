import { experiment } from './receiver-core.mjs';
self.onmessage = ({ data: { settings, signal, model, capture } }) => {
  try {
    const result = experiment(
      settings,
      signal,
      (epoch, evm) => self.postMessage({ epoch, evm }),
      model,
      capture,
    );
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
