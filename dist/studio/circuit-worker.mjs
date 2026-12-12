import { analyze } from './circuit-solver.mjs';
self.onmessage = ({ data }) => {
  try {
    self.postMessage(analyze(data));
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
