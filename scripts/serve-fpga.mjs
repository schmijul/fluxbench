#!/usr/bin/env node
import { createUnoWorkbenchHandler } from '../native/sil/uno-workbench-routes.mjs';
import { createJobs, capabilities } from './jobs.mjs';
import { ngspice } from './circuit-ngspice.mjs';
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createUsrpWorkbenchHandler } from './usrp-workbench-routes.mjs';
import { fpgaStatus, simulateFpga } from '../native/fpga/simulate.mjs';

const assets = fileURLToPath(new URL('../dist', import.meta.url));
const maxRequest = 512 * 1024;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.sv': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function reply(res, status, data, contentType = 'application/json; charset=utf-8', sendBody = true) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  res.end(sendBody ? data : undefined);
}

function json(res, status, data) {
  reply(res, status, JSON.stringify(data));
}

function problem(res, code, message) {
  return json(res, code, { status: 'error', backend: 'verilator', diagnostics: [message] });
}

async function parseBody(req, limit = maxRequest) {
  if (Number(req.headers['content-length']) > limit) return undefined;
  let total = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) return undefined;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function assetAt(pathname) {
  const relative = pathname.endsWith('/') ? pathname.slice(1) + 'index.html' : pathname.slice(1);
  const target = await realpath(path.resolve(assets, relative));
  const inside = path.relative(assets, target);
  if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
    throw new Error('Invalid asset path.');
  }
  const notice = ['THIRD_PARTY_NOTICES.txt', path.join('robotics', 'vendor', 'THREE-LICENSE.txt')].includes(inside);
  const type = notice ? 'text/plain; charset=utf-8' : types[path.extname(target)];
  if (!type) throw new Error('Unknown asset type.');
  return { data: await readFile(target), type };
}

export async function startFpgaServer({
  port = 4174,
  verilatorPath = process.env.FLUXBENCH_VERILATOR,
  simulate = simulateFpga,
  status = fpgaStatus,
  usrpRuntime,
  unoFirmware = false,
} = {}) {
  const jobs = createJobs();
  let activeRun;
  const usrpHandler = usrpRuntime ? createUsrpWorkbenchHandler(usrpRuntime) : null;
  const uno = unoFirmware ? createUnoWorkbenchHandler() : null;
  const server = createServer(async (req, res) => {
    try {
      const expectedPort = server.address().port;
      const host = req.headers.host;
      if (host !== '127.0.0.1:' + expectedPort && host !== 'localhost:' + expectedPort) {
        return problem(res, 403, 'Use the local URL printed by the FPGA runner.');
      }
      const origin = 'http://' + host;
      if (req.headers.origin && req.headers.origin !== origin) {
        return problem(res, 403, 'Open the workbench on the same origin as the FPGA runner.');
      }
      if (uno && await uno(req, res)) return;
      const pathname = decodeURIComponent(new URL(req.url, origin).pathname);
      if (pathname === '/api/v1/capabilities' && req.method === 'GET') return json(res, 200, await capabilities());
      if (pathname === '/api/v1/jobs' && req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || ''))
          return json(res, 415, { error: 'Send application/json.' });
        let request;
        try { request = await parseBody(req, 4 * 1024 * 1024); }
        catch { return json(res, 400, { error: 'Expected valid JSON.' }); }
        if (request === undefined) {
          res.setHeader('Connection', 'close');
          return json(res, 413, { error: 'Job request exceeds 4 MiB.' });
        }
        const state = jobs.add(request);
        return json(res, state.id ? 202 : state.status, state);
      }
      const job = pathname.match(/^\/api\/v1\/jobs\/([0-9a-f-]{36})(\/result)?$/);
      if (job) {
        const cancel = req.method === 'DELETE' && !job[2];
        if (!cancel && req.method !== 'GET') return json(res, 405, { error: 'Unsupported job method.' });
        const state = job[2] ? jobs.artifact(job[1]) : jobs.get(job[1], cancel);
        if (!state) return json(res, 404, { error: 'Job or result unavailable.' });
        return job[2] ? reply(res, 200, state) : json(res, 200, state);
      }
      if (usrpHandler && await usrpHandler(req,res,pathname,origin)) return;
      if (req.method === 'GET' && pathname === '/api/fpga/status') {
        return json(res, 200, await status({ verilatorPath }));
      }
      if (req.method === 'POST' && ['/api/fpga/simulate', '/api/circuit/op'].includes(pathname)) {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
          return problem(res, 415, 'Send an application/json simulation request.');
        }
        let request;
        try { request = await parseBody(req); }
        catch { return problem(res, 400, 'Expected valid simulation JSON.'); }
        if (request === undefined) {
          res.setHeader('Connection', 'close');
          return problem(res, 413, 'Simulation request exceeds 512 KiB.');
        }
        if (pathname === '/api/circuit/op') return json(res, 200, await ngspice(request));
        if (activeRun) return problem(res, 409, 'Wait for the active HDL simulation to finish or cancel it.');
        const controller = new AbortController();
        activeRun = controller;
        res.on('close', () => controller.abort(new Error('The local client disconnected.')));
        try {
          const result = await simulate(request, { verilatorPath, signal: controller.signal });
          if (!res.destroyed) json(res, 200, result);
        } finally {
          activeRun = undefined;
        }
        return;
      }
      if (pathname.startsWith('/api/')) return problem(res, 404, 'Unknown FPGA endpoint.');
      if (req.method !== 'GET' && req.method !== 'HEAD') return problem(res, 405, 'Method not allowed.');
      try {
        const { data, type } = await assetAt(pathname);
        reply(res, 200, data, type, req.method === 'GET');
      } catch {
        problem(res, 404, 'Workbench file not found.');
      }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) problem(res, 500, error.message);
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    async close() {
      activeRun?.abort(new Error('The local FPGA runner is closing.'));
      await Promise.all([jobs.close(), new Promise(resolve => server.close(resolve))]);
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: { 'exit-on-stdin-end': { type: 'boolean' }, 'uno-firmware': { type: 'boolean' }, port: { type: 'string' }, 'usrp-runtime': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    console.log('Usage: node scripts/serve-fpga.mjs [--port 4174] [--exit-on-stdin-end] [--uno-firmware] [--usrp-runtime /path/to/virtual-only-runtime]');
    return;
  }
  const port = Number(values.port ?? 4174);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Choose a TCP port from 0 to 65535.');
  const server = await startFpgaServer({
    port, unoFirmware: values['uno-firmware'] === true,
    usrpRuntime: values['usrp-runtime'] ? path.resolve(values['usrp-runtime']) : undefined,
  });
  const close = () => {
    if (values['exit-on-stdin-end']) process.stdin.pause();
    void server.close();
  };
  if (values['exit-on-stdin-end']) {
    process.stdin.once('end', close);
    process.stdin.resume();
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.log('Fluxbench FPGA workbench\n' + server.url);
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
