import { runFrame } from './radio-core.mjs';
self.onmessage = ({ data: { config, capture } }) => {
  try {
    const result = runFrame(config, capture);
    const transfer = [result.rx.buffer];
    if (result.tx) transfer.push(result.tx.buffer);
    self.postMessage(result, transfer);
  } catch (e) {
    self.postMessage({ failure: e.message });
  }
};
