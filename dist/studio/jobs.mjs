// The standalone HTML never contacts a local service by itself.
function service() {
  if (location.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(location.hostname))
    throw Error('Open Fluxbench Local to run this analysis. The offline preview stays available.');
}
async function request(path, options) {
  const response = await fetch('/api/v1/' + path, { redirect: 'error', ...options });
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Start Fluxbench Local and open the address it prints.');
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Local service unavailable.');
  return result;
}
export async function capabilities({ signal } = {}) {
  service();
  return request('capabilities', { signal });
}
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
  });
}

export async function runJob(engine, input, { signal, onProgress } = {}) {
  service();
  signal?.throwIfAborted();
  // Always collect the ID after submission, even when cancelled during POST.
  let state = await request('jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ engine, input }),
  });
  const path = 'jobs/' + encodeURIComponent(state.id);
  let delay = 80;
  try {
    while (true) {
      signal?.throwIfAborted();
      onProgress?.(state);
      if (state.status === 'succeeded') {
        const bytes = new TextEncoder().encode(JSON.stringify(state.result));
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const hex = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('');
        if (state.artifact?.sha256 !== hex || state.artifact.bytes !== bytes.length)
          throw Error('Local result failed its integrity check.');
        signal?.throwIfAborted();
        return state.result;
      }
      if (!['running', 'queued'].includes(state.status)) throw Error(state.error || 'Local job stopped.');
      await pause(delay, signal);
      delay = Math.min(800, delay * 1.5);
      state = await request(path, { signal });
    }
  } finally {
    if (['running', 'queued'].includes(state.status))
      await request(path, { method: 'DELETE', keepalive: true }).catch(() => {});
  }
}
