#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { realpath, readFile, stat, writeFile, mkdir, open, readdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { executeProject } from './runner.mjs';
import { exitCode } from './reports.mjs';

const usage = `Usage:
  node cli/fluxbench.mjs run <project.fluxbench.json> [--backend fpga|sil|lab|shared] [--workspace DIR] [--out DIR] [--lab-config FILE] [--trust-hdl-sha256 HASH]
  node cli/fluxbench.mjs verify <suite.fluxbench-suite.json> [--workspace DIR] [--out DIR]`;

async function main(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      help: { type: 'boolean', short: 'h' },
      backend: { type: 'string' },
      workspace: { type: 'string' },
      out: { type: 'string' },
      'lab-config': { type: 'string' },
      'trust-hdl-sha256': { type: 'string' },
    },
  });
  if (values.help || !positionals.length) {
    console.log(usage);
    return 0;
  }
  const [command, file] = positionals;
  const backend = values.backend ?? 'fpga';
  if (!['run', 'verify'].includes(command) || positionals.length !== 2 || !['fpga', 'sil', 'lab', 'shared'].includes(backend)) {
    throw new Error(usage);
  }
  if (command === 'verify' && (values.backend !== undefined || values['lab-config'] !== undefined)) {
    throw new Error('Verification uses the FPGA and SIL backends declared in the suite.');
  }
  if (values['lab-config'] && backend !== 'lab') throw new Error('--lab-config applies to the lab backend.');
  const workspace = await realpath(path.resolve(values.workspace ?? '.'));
  const labConfig = values['lab-config'] ? JSON.parse(await readFile(values['lab-config'], 'utf8')) : null;
  const outDir = path.resolve(values.out ?? path.join(workspace, '.fluxbench', 'runs', randomUUID()));
  await mkdir(outDir, { recursive: true });
  const lock = path.join(outDir, '.fluxbench-running');
  const reservation = await open(lock, 'wx');
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error('Run cancelled.'));
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    if ((await readdir(outDir)).some(name => name !== path.basename(lock))) throw new Error('Choose an empty output directory.');
    const context = { workspace, relativePath: path.relative(workspace, path.resolve(file)), outDir, signal: controller.signal, trustedSourceSha256: values['trust-hdl-sha256'] };
    if (command === 'verify') {
      const { executeVerification } = await import('./verification.mjs');
      const summary = await executeVerification(context);
      console.log(`VERIFY · ${summary.status.toUpperCase()} · ${summary.name}`);
      for (const entry of summary.cases) console.log(`${entry.status.toUpperCase()} ${entry.name} · ${entry.reason}`);
      console.log(path.join(outDir, 'index.html'));
      return exitCode(summary);
    }
    if (backend === 'shared') {
      const { resolveInput } = await import('./workspace.mjs');
      const { sharedProject } = await import('./shared.mjs');
      const input = await resolveInput(workspace, context.relativePath);
      const info = await stat(input);
      if (!info.isFile() || info.size > 16000000) throw Error('Choose a project file up to 16 MB.');
      const text = await readFile(input, 'utf8');
      const { document } = await sharedProject({ action: 'run', text }, controller.signal);
      const { status } = JSON.parse(document);
      const output = path.join(outDir, 'report.json');
      await writeFile(output, document + '\n', { flag: 'wx' });
      console.log('SHARED · ' + status.toUpperCase() + ' · ' + output);
      return status === 'passed' ? 0 : status === 'failed' ? 1 : 2;
    }
    const report = await executeProject({ ...context, backend, labConfig });
    console.log(backend.toUpperCase() + ' · ' + report.status.toUpperCase() + ' · ' + (report.projectName ?? file));
    for (const check of report.checks ?? []) console.log((check.passed ? 'PASS ' : 'FAIL ') + (check.label ?? check.id));
    for (const message of report.diagnostics ?? []) console.log(message);
    console.log(path.join(outDir, 'report.json'));
    return exitCode(report);
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    await reservation.close();
    await rm(lock, { force: true });
  }
}
try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
