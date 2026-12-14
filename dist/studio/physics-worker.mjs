import { harmonic, envelope } from './physics-rf.mjs';
import { layered } from './physics-thermal.mjs';
import { thermal, matchWidth } from './physics-board.mjs';
import { line, parseRoutes } from './physics-routes.mjs';
const methods = {
  harmonic,
  envelope,
  line,
  thermal: (c) => (c.boardModel === 'layers' ? layered(c) : thermal(c)),
};
self.onmessage = ({ data: { config, signal, board, match } }) => {
  try {
    if (board !== undefined) self.postMessage({ routes: parseRoutes(board) });
    else if (match) self.postMessage(matchWidth(config));
    else self.postMessage({ result: methods[config.mode](config, signal) });
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};
