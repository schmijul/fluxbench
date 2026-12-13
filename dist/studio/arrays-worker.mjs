import { runArrays } from './arrays-core.mjs';
self.onmessage = ({ data: { config, signal } }) => {
  try {
    self.postMessage({ result: runArrays(config, signal) });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
