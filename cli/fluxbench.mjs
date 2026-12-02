#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { realpath, readFile, mkdir, open, readdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { executeProject } from './runner.mjs';
import { exitCode } from './reports.mjs';

const usage = 'Usage: node cli/fluxbench.mjs run <project.fluxbench.json> --backend fpga|sil|lab [--workspace DIR] [--out DIR] [--lab-config FILE]';

async function main(args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: {
      help: { type: 'boolean', short: 'h' },
      backend: { type: 'string' },
      workspace: { type: 'string' },
      out: { type: 'string' },
      'lab-config': { type: 'string' },
    },
  });
  if (values.help || !positionals.length) {
    console.log(usage);
    return 0;
  }
  const [command, file] = positionals;
  const backend = values.backend ?? 'fpga';
  if (command !== 'run' || positionals.length !== 2 || !['fpga', 'sil', 'lab'].includes(backend)) throw new Error(usage);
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
    const report = await executeProject({
      workspace, relativePath: path.relative(workspace, path.resolve(file)), backend, outDir, labConfig, signal: controller.signal,
    });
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
