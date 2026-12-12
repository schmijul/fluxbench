import { createPlayer } from './flow-core.mjs';

// The host requests one window at a time so a slow plot never grows a queue.
let next;
self.onmessage = async ({ data: { flow, signal, files } }) => {
  try {
    if (flow) next = createPlayer(flow, signal, files);
    const result = await next();
    self.postMessage({ result }, [result.samples.buffer]);
    if (result.end) next = null;
  } catch (e) {
    next = null;
    self.postMessage({ error: e.message });
  }
};
