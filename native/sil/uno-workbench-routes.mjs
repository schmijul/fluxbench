import { names, reviewSource, runReview } from './uno-workbench.mjs';

const prefix = '/__uno_firmware/';
const loopback = new Set(['127.0.0.1', '::ffff:127.0.0.1', '::1']);
const maxRequestMs = 145_000;

function reply(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(JSON.stringify(value));
}

/** Explicit loopback-only Workbench routes; no caller-supplied code or tool arguments. */
export function createUnoWorkbenchHandler() {
  let running = false;
  return async (req, res) => {
    const url = req.url ?? '';
    if (!url.startsWith(prefix)) return false;
    const port = req.socket.localPort;
    const validHost = req.headers.host === '127.0.0.1:' + port || req.headers.host === 'localhost:' + port;
    const origin = 'http://' + req.headers.host;
    if (!loopback.has(req.socket.remoteAddress) || !validHost ||
        (req.headers.origin !== undefined && req.headers.origin !== origin)) {
      reply(res, 403, {error:'Uno firmware examples run only on the local Workbench.'});
      return true;
    }
    const emptyBody = req.headers['transfer-encoding'] === undefined && (req.headers['content-length'] ?? '0') === '0';
    if (url === prefix + 'examples' && req.method === 'GET' && emptyBody) {
      try {
        reply(res, 200, Object.fromEntries(await Promise.all(names.map(async name => [name, await reviewSource(name)]))));
      } catch {
        reply(res, 503, {error:'Bundled Uno firmware examples are unavailable.'});
      }
      return true;
    }
    const match = new RegExp('^' + prefix + 'run/(interrupt|wrong-pin|compile-error)$').exec(url);
    if (!match) {
      reply(res, 404, {error:'Unknown bundled firmware example.'});
      return true;
    }
    if (req.method !== 'POST' || req.headers.origin !== origin || !emptyBody) {
      reply(res, 403, {error:'Only empty same-origin POSTs are accepted.'});
      return true;
    }
    if (running) {
      reply(res, 409, {error:'A bundled Uno run is already in progress.'});
      return true;
    }
    const controller = new AbortController();
    const onClose = () => controller.abort();
    const timer = setTimeout(onClose, maxRequestMs);
    timer.unref();
    res.once('close', onClose);
    running = true;
    try {
      reply(res, 200, await runReview(match[1], {signal:controller.signal}));
    } catch (error) {
      const expected = new Set(['MISSING_ARDUINO_CLI','TOOL_VERSION_MISMATCH','MISSING_ARDUINO_CORE','MISSING_AVR8JS','UNSUPPORTED_SANDBOX','UNSUPPORTED_PERIPHERAL']);
      reply(res, 503, {error: expected.has(error.code) ? error.message :
        'Uno run failed. Check the pinned local toolchain and try again.'});
    } finally {
      clearTimeout(timer);
      res.removeListener('close', onClose);
      running = false;
    }
    return true;
  };
}
