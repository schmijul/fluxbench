#!/usr/bin/env node
// Local command only. This intentionally runs user code just as invoking
// ngspice directly would. Never import from the HTTP server or project bridge.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { readPlots } from './circuit-raw.mjs';

const usage =
  'Usage: node scripts/circuit-vendor.mjs --trusted deck.cir\nOnly run reviewed local decks and libraries. SPICE control commands can execute code with your permissions.';
async function main() {
  if (process.argv[2] === '--help') return console.log(usage);
  if (process.argv.length !== 4 || process.argv[2] !== '--trusted') throw Error(usage);
  const input = await realpath(process.argv[3]);
  const source = await stat(input);
  if (!source.isFile() || source.size > 4_194_304) throw Error('Use a regular top-level deck under 4 MiB.');
  const deckSha256 = createHash('sha256')
    .update(await readFile(input))
    .digest('hex');
  const workspace = await mkdtemp(path.join(tmpdir(), 'fluxbench-vendor-'));
  const output = path.join(workspace, 'plots.raw');
  try {
    const { stderr } = await promisify(execFile)(
      process.env.FLUXBENCH_NGSPICE || 'ngspice',
      ['-n', '-b', '-r', output, input],
      {
        cwd: path.dirname(input),
        timeout: 30000,
        maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH, HOME: workspace, LC_ALL: 'C', SPICE_ASCIIRAWFILE: '1' },
      },
    );
    if (stderr) process.stderr.write(stderr);
    if (/singular|failed|fatal|aborted/i.test(stderr))
      throw Error('Check the model and convergence messages.');
    if ((await stat(output)).size > 32 * 1024 * 1024)
      throw Error('Result over 32 MiB. Select fewer vectors or samples.');
    const plots = readPlots(await readFile(output, 'utf8'), 1000000);
    console.log(JSON.stringify({ deckSha256, plots }));
  } finally {
    await rm(workspace, { force: true, recursive: true });
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
