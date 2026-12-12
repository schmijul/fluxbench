import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { normalize, nets, deck, parseDeck } from '../dist/studio/circuit-solver.mjs';

const run = promisify(execFile);
let busy = false;

// The simulator receives a regenerated, bounded .op deck only, never user
// directives, arbitrary model files, includes or control-language statements.
export async function ngspice(request) {
  if (busy) return { ok: false, error: 'A local circuit check is already running.' };
  let cwd;
  try {
    busy = true;
    const parts = normalize(request?.parts);
    if (!parts.length || !nets(parts).length) throw Error();
    const source = deck(parts).replace('.op', '.options reltol=1e-8 abstol=1e-14 vntol=1e-10\n.op');
    cwd = await mkdtemp(path.join(tmpdir(), 'fluxbench-op-'));
    await writeFile(path.join(cwd, 'op.cir'), source);
    const { stderr } = await run(
      process.env.FLUXBENCH_NGSPICE || 'ngspice',
      ['-n', '-b', '-r', 'op.raw', 'op.cir'],
      {
        cwd,
        timeout: 5000,
        killSignal: 'SIGKILL',
        maxBuffer: 65536,
        env: { PATH: process.env.PATH, HOME: cwd, LC_ALL: 'C', SPICE_ASCIIRAWFILE: '1' },
      },
    );
    if (/singular|failed|fatal|gmin stepping/i.test(stderr)) throw Error();
    const raw = await readFile(path.join(cwd, 'op.raw'), 'utf8');
    const values = raw
      .split(/Values:\s*0\s+/)[1]
      .trim()
      .split(/\s+/)
      .map(Number);
    const voltages = Object.fromEntries(
      [...raw.matchAll(/^\s*(\d+)\s+v\((\w+)\)\s+voltage/gim)].map(([, i, id]) => [id, values[i]]),
    );
    if (!nets(parts).every((n) => Object.hasOwn(voltages, n) && Number.isFinite(voltages[n]))) throw Error();
    return { ok: true, voltages };
  } catch (e) {
    return {
      ok: false,
      error:
        e.code === 'ENOENT'
          ? 'Install ngspice locally or set FLUXBENCH_NGSPICE to its executable.'
          : 'Operating point unavailable. Check model cards, ground and DC paths.',
    };
  } finally {
    busy = false;
    if (cwd) await rm(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (!process.argv[2]) throw Error('Usage: node scripts/circuit-ngspice.mjs schematic.cir');
    const result = await ngspice({ parts: parseDeck(await readFile(process.argv[2], 'utf8')) });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
