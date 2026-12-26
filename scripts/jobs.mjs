import { fork } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { access, constants, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const timeouts = new Map([
  ['network', 30],
  ['shared', 60],
  ['ngspice', 120],
  ['openems', 1200],
  ['5g-sa', 1200],
]);
const maxWaiting = 4;
const retention = 15 * 60 * 1000;

async function installed(command) {
  const paths = command.includes('/')
    ? [command]
    : (process.env.PATH || '')
        .split(delimiter)
        .filter(Boolean)
        .map((dir) => join(dir, command));
  for (const file of paths) {
    try {
      await access(file, constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}
async function capability(engine) {
  if (engine === 'shared') {
    const available = await installed(process.env.FLUXBENCH_PYTHON || 'python3');
    return available ? { available } : { available, reason: 'Set FLUXBENCH_PYTHON to the local Python interpreter.' };
  }
  if (engine === 'network') return { available: true };
  if (engine === '5g-sa') {
    try {
      return await (await import('./sa-session.mjs')).capabilities();
    } catch {
      return { available: false, reason: 'Configure the isolated local 5G runtime.' };
    }
  }
  const spice = engine === 'ngspice';
  const name = spice ? 'ngspice' : 'openEMS';
  const command = spice ? process.env.FLUXBENCH_NGSPICE : process.env.FLUXBENCH_OPENEMS;
  try {
    if (!spice) await access(new URL('./openems.mjs', import.meta.url));
    if (await installed(command || name)) return { available: true };
  } catch {}
  return { available: false, reason: 'Install ' + name + ' on the local runtime host.' };
}

export async function capabilities() {
  const engines = await Promise.all(
    [...timeouts].map(async ([name, timeoutSeconds]) => [
      name,
      { timeoutSeconds, ...(await capability(name)) },
    ]),
  );
  return { apiVersion: 1, engines: Object.fromEntries(engines), maxWaiting, maxInputBytes: 4 * 1024 * 1024 };
}

async function execute(engine, input, signal, progress) {
  const dir = await mkdtemp(join(tmpdir(), 'fluxbench-job-'));
  let child, hardStop, outcome;
  const group = process.platform !== 'win32';
  function kill(sig) {
    if (!child?.pid) return;
    try {
      if (group) process.kill(-child.pid, sig);
      else child.kill(sig);
    } catch {}
  }
  function abort() {
    kill('SIGTERM');
    hardStop = setTimeout(() => kill('SIGKILL'), engine === '5g-sa' ? 10000 : 1500);
    hardStop.unref();
  }
  try {
    signal.throwIfAborted();
    child = fork(new URL('./job-worker.mjs', import.meta.url), [], {
      detached: group,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      execArgv: ['--max-old-space-size=384'],
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, TMPDIR: dir },
    });
    signal.addEventListener('abort', abort, { once: true });
    child.on('message', (data) => {
      if (Number.isFinite(data?.progress)) progress(data.progress);
      else outcome = data;
    });
    await new Promise((ok, fail) => {
      child.once('error', fail);
      child.once('close', ok);
      child.send({ engine, input });
    });
    signal.throwIfAborted();
    if (!outcome?.body) throw Error(outcome?.error || 'Local engine stopped without a result.');
    return outcome;
  } finally {
    clearTimeout(hardStop);
    signal.removeEventListener('abort', abort);
    if (signal.aborted) kill('SIGKILL');
    await rm(dir, { force: true, recursive: true }).catch(() => {});
  }
}

export function createJobs({ run = execute, now = Date.now, timeoutOverride } = {}) {
  const history = new Map(),
    queue = [];
  let active,
    closing = false;
  function prune() {
    let count = 0,
      bytes = 0;
    for (const [id, job] of [...history].reverse()) {
      if (job.finished === undefined) continue;
      bytes += job.output?.bytes || 0;
      if (now() - job.finished >= retention || ++count > 24 || bytes > 32 * 1024 * 1024) history.delete(id);
    }
  }
  function finish(job, status, error) {
    job.status = status;
    job.finished = now();
    if (error) job.error = error;
    if (status === 'succeeded') job.progress = 1;
    delete job.input;
    prune();
  }
  function next() {
    if (active || closing || !queue.length) return;
    const job = (active = queue.shift());
    const controller = (job.controller = new AbortController());
    job.status = 'running';
    job.progress = 0.05;
    const timeout = setTimeout(
      () => controller.abort(new Error('Local job timed out.')),
      timeoutOverride ?? timeouts.get(job.engine) * 1000,
    );
    job.done = Promise.resolve()
      .then(() => {
        controller.signal.throwIfAborted();
        return run(job.engine, job.input, controller.signal, (progress) => {
          if (Number.isFinite(progress)) job.progress = Math.max(job.progress, Math.min(0.99, progress));
        });
      })
      .then((data) => {
        controller.signal.throwIfAborted();
        job.output = data;
        finish(job, 'succeeded');
      })
      .catch((err) => {
        const reason = controller.signal.reason || err;
        finish(job, reason.name === 'AbortError' ? 'cancelled' : 'failed', reason.message);
      })
      .finally(() => {
        clearTimeout(timeout);
        active = null;
        next();
      });
  }
  function snapshot(job) {
    const { id, status, engine, progress, error, inputSha256, output } = job;
    const view = { id, status, engine, progress, error, inputSha256 };
    if (output) {
      const { body, bytes, sha256 } = output;
      view.result = JSON.parse(body);
      view.artifact = { bytes, sha256, url: '/api/v1/jobs/' + id + '/result' };
    }
    return view;
  }
  return {
    add(request) {
      const { engine, input } = request || {};
      if (!timeouts.has(engine) || !input || typeof input !== 'object' || Array.isArray(input))
        return { status: 400, error: 'Choose a supported engine and provide an input object.' };
      if (closing || queue.length >= maxWaiting) return { status: 429, error: 'The local queue is full.' };
      prune();
      const inputSha256 = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const job = { id: randomUUID(), engine, input, inputSha256, status: 'queued', progress: 0 };
      history.set(job.id, job);
      queue.push(job);
      next();
      return snapshot(job);
    },
    get(id, cancel = false) {
      prune();
      const job = history.get(id);
      if (!job) return;
      if (cancel && job.status === 'queued') {
        queue.splice(queue.indexOf(job), 1);
        finish(job, 'cancelled', 'Job cancelled.');
      } else if (cancel && job === active && job.status === 'running') {
        job.controller.abort();
      }
      return snapshot(job);
    },
    artifact(id) {
      prune();
      return history.get(id)?.output?.body;
    },
    async close() {
      closing = true;
      queue.length = 0;
      active?.controller.abort();
      await active?.done;
      history.clear();
    },
  };
}
