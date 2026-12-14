import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readPlots } from '../../scripts/circuit-raw.mjs';
import { harmonic } from '../../dist/studio/physics-rf.mjs';
import { defaults } from '../../dist/studio/physics.mjs';

for (const topology of ['single', 'pair'])
  test(
    topology + ' harmonic solution matches an independent ngspice transient',
    { skip: !process.env.FLUXBENCH_NGSPICE },
    async () => {
      const cwd = await mkdtemp(path.join(tmpdir(), 'fluxbench-hb-'));
      try {
        const period = 1 / 915e6;
        const extra =
          topology === 'pair'
            ? `R3 out node2 25
R4 node2 0 75
C2 node2 0 2p
B2 node2 0 I=0.001*V(node2)*V(node2)+0.006*V(node2)*V(node2)*V(node2)
.save v(out) v(node2)`
            : '.save v(out)';
        const deck = `Nonlinear RF load
V1 input 0 sin(0 2 915Meg 0 0 90)
R1 input out 50
R2 out 0 50
C1 out 0 1p
B1 out 0 I=0.003*V(out)*V(out)+0.012*V(out)*V(out)*V(out)
${extra}
.option reltol=1e-8
.tran ${period / 1024} ${period * 4} ${period * 2} ${period / 1024}
.end`;
        await writeFile(path.join(cwd, 'rf.cir'), deck);
        await promisify(execFile)(process.env.FLUXBENCH_NGSPICE, ['-n', '-b', '-r', 'rf.raw', 'rf.cir'], {
          cwd,
          timeout: 5000,
          env: { PATH: process.env.PATH, HOME: cwd, LC_ALL: 'C', SPICE_ASCIIRAWFILE: '1' },
        });
        const [{ variables, rows }] = readPlots(await readFile(path.join(cwd, 'rf.raw'), 'utf8'), 50000);
        const columns = [variables.indexOf('v(out)')];
        if (topology === 'pair') columns.push(variables.indexOf('v(node2)'));
        assert.ok(columns.every((x) => x > 0));
        let k = 1,
          maxError = 0;
        const result = harmonic({ ...defaults, topology, order: 15 });
        for (const [i, [ns, , value]] of result.wave.entries()) {
          const t = period * 3 + ns * 1e-9;
          while (rows[k][0] < t) k++;
          const a = rows[k - 1],
            b = rows[k];
          for (const [j, column] of columns.entries()) {
            const sample = a[column] + ((b[column] - a[column]) * (t - a[0])) / (b[0] - a[0]);
            maxError = Math.max(maxError, Math.abs(sample - (j ? value : result.firstNode[i])));
          }
        }
        assert.ok(maxError < 2e-5, 'Peak mismatch ' + maxError + ' V');
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    },
  );
