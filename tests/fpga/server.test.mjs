import assert from 'node:assert/strict';
import test from 'node:test';
import { startFpgaServer } from '../../scripts/serve-fpga.mjs';

test('local server serves the workbench, enforces origin and serializes simulator jobs', async (t) => {
  let complete;
  let entered;
  const running = new Promise(resolve => { entered = resolve; });
  let calls = 0;
  let server;
  try {
    server = await startFpgaServer({
      port: 0,
      status: async () => ({ backend: 'verilator', available: true, toolVersion: 'fixture', diagnostics: [] }),
      simulate: async (request, { signal }) => {
        calls++;
        return new Promise(resolve => {
          complete = () => resolve({ status: 'ok', backend: 'verilator', cycles: [], ...request });
          signal.addEventListener('abort', complete, { once: true });
          entered();
        });
      },
    });
  } catch (error) {
    if (!process.env.CI && ['EACCES', 'EPERM'].includes(error.code)) return t.skip('Loopback sockets unavailable.');
    throw error;
  }
  t.after(() => server.close());
  const demo = await fetch(server.url);
  assert.equal(demo.status, 200);
  assert.match(await demo.text(), /FPGA Studio/);
  // Startup imports JavaScript modules directly from dist; with nosniff
  // a missing or incorrect module content type prevents Workbench hydration.
  const module = await fetch(server.url + '/bench/iq-probe-view.mjs');
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type'), /^text\/javascript(?:;|$)/);
  assert.equal(module.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await module.text(), /export function mountIqProbe/);
  const capabilities = await (await fetch(server.url + '/api/fpga/status')).json();
  assert.equal(capabilities.available, true);
  const endpoint = server.url + '/api/fpga/simulate';
  const post = (body, headers = {}) => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
  });
  assert.equal((await post('{}', { Origin: 'https://external.invalid' })).status, 403);
  assert.equal((await post('bad JSON')).status, 400);
  assert.equal((await post('{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(' '.repeat(512 * 1024 + 1))).status, 413);
  assert.equal(calls, 0);
  const run = post('{"test":1}', { Origin: server.url });
  await running;
  try {
    assert.equal((await post('{}')).status, 409);
  } finally { complete(); }
  assert.equal((await (await run).json()).test, 1);
  assert.equal(calls, 1);
});

test('all workspace navigation documents resolve, including directory URLs', async (t) => {
  const server = await startFpgaServer({port: 0});
  t.after(() => server.close());
  for (const route of ['/', '/index.html', '/robotics/', '/robotics/index.html', '/robotics/?studio=electronics', '/studio.html#signal', '/studio.html#circuit', '/studio.html#tools','/#rf','/#lab']) {
    const response = await fetch(server.url + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('content-type'), /text\/html/, route);
  }
});
