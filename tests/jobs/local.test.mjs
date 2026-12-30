import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { startFpgaServer } from '../../scripts/serve-fpga.mjs';
import { createJobs } from '../../scripts/jobs.mjs';
import { sweepNetwork } from '../../dist/studio/network-core.mjs';

const request = { engine: 'network', input: {} };
async function terminal(get) {
  for (let i = 0; i < 250; i++) {
    const job = await get();
    if (!['running', 'queued'].includes(job.status)) return job;
    await sleep(20);
  }
  assert.fail('Job did not reach a terminal state.');
}

test('loopback jobs use the same network solver and hash the downloadable artifact', async (t) => {
  let app;
  try {
    app = await startFpgaServer({ port: 0 });
  } catch (error) {
    if (['EACCES', 'EPERM'].includes(error.code)) return t.skip('No loopback sockets');
    throw error;
  }
  t.after(() => app.close());
  const api = app.url + '/api/v1';
  const engines = (await (await fetch(api + '/capabilities')).json()).engines;
  assert.equal(engines.network.available, true);
  assert.equal(typeof engines['5g-sa'].available, 'boolean');
  const post = (body, extra = {}) =>
    fetch(api + '/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
  assert.equal((await post(request, { Origin: 'https://other.invalid' })).status, 403);
  assert.equal((await post(request, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post({ ...request, engine: 'not-configured' })).status, 400);
  assert.equal((await post({ ...request, input: { pad: 'x'.repeat(4 * 1024 * 1024) } })).status, 413);
  const started = await post(request);
  assert.equal(started.status, 202);
  const { id } = await started.json();
  const status = await terminal(async () => (await fetch(api + '/jobs/' + id)).json());
  assert.equal(status.status, 'succeeded', status.error);
  assert.deepEqual(status.result, JSON.parse(JSON.stringify(sweepNetwork())));
  const bytes = Buffer.from(await (await fetch(app.url + status.artifact.url)).arrayBuffer());
  assert.equal(bytes.length, status.artifact.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), status.artifact.sha256);
  assert.deepEqual(JSON.parse(bytes), status.result);
  const cancelled = await (await post(request)).json();
  const url = api + '/jobs/' + cancelled.id;
  await fetch(url, { method: 'DELETE' });
  assert.equal((await terminal(async () => (await fetch(url)).json())).status, 'cancelled');
  assert.equal((await fetch(url + '/result')).status, 404);
});

test('queue is bounded, supports cancellation in either state and expires results', async () => {
  let now = 1;
  const jobs = createJobs({
    now: () => now,
    run: (_, input, signal, progress) => {
      progress(0.7);
      progress(0.4);
      return new Promise((ok, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  });
  const first = jobs.add(request);
  const queued = Array.from({ length: 4 }, () => jobs.add(request));
  await sleep(5);
  assert.equal(jobs.get(first.id).progress, 0.7);
  assert.equal(jobs.add(request).status, 429);
  assert.equal(jobs.get(queued[0].id, true).status, 'cancelled');
  jobs.get(first.id, true);
  assert.equal((await terminal(() => jobs.get(first.id))).status, 'cancelled');
  assert.equal(jobs.get(queued[1].id).status, 'running');
  now += 900001;
  assert.equal(jobs.get(first.id), undefined);
  await jobs.close();
  assert.equal(jobs.get(queued[1].id), undefined);
});

test('a failed or timed out engine never has a successful artifact', async () => {
  const jobs = createJobs({
    timeoutOverride: 10,
    run: async (_, input, signal) => {
      if (input.fail) throw new Error('Rejected model');
      await sleep(1000, null, { signal });
    },
  });
  const a = jobs.add({ ...request, input: { fail: true } });
  const b = jobs.add(request);
  const one = await terminal(() => jobs.get(a.id));
  const two = await terminal(() => jobs.get(b.id));
  assert.equal(one.error, 'Rejected model');
  assert.match(two.error, /timed out/);
  assert.equal(two.status, 'failed');
  assert.equal(jobs.artifact(b.id), undefined);
  await jobs.close();
});

test('Shared project job returns the same simulated evidence as the Python CLI', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const { spawnSync } = await import('node:child_process');
  const file = 'examples/fluxbot-one.json';
  const text = await readFile(file, 'utf8');
  const app = await startFpgaServer({ port: 0 });
  t.after(() => app.close());
  for (const action of ['convert', 'inspect', 'run']) {
    const cli = spawnSync('python3', ['-m', 'fluxbench', 'project', action, file], {
      env: { ...process.env, PYTHONPATH: 'python' }, encoding: 'utf8',
    });
    assert.equal(cli.status, action === 'run' ? 1 : 0, cli.stderr);
    const url = app.url + '/api/v1/jobs';
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'shared', input: { action, text } }),
    });
    assert.ok(response.ok);
    const { id } = await response.json();
    const job = await terminal(async () => (await fetch(url + '/' + id)).json());
    assert.equal(job.status, 'succeeded', job.error);
    assert.equal(job.result.document, cli.stdout.trim());
    if (action === 'run') assert.equal(JSON.parse(job.result.document).status, 'failed');
  }
});
