import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fpgaStatus } from '../../native/fpga/simulate.mjs';

const cli = fileURLToPath(new URL('../../cli/fluxbench.mjs', import.meta.url));
const dut = `module fluxbench_top(
  input logic clk, rst, in_valid,
  input logic signed [15:0] in_i, in_q,
  output logic out_valid,
  output logic signed [15:0] out_i, out_q,
  input logic [7:0] gpio_in,
  output logic [7:0] gpio_out
);
assign gpio_out = gpio_in;
always_ff @(posedge clk) begin
  out_valid <= !rst && in_valid;
  out_i <= in_i <<< 1;
  out_q <= in_q <<< 1;
end
endmodule`;

// The first 100 inputs have zero I to exercise a late mismatch and assertion.
const samples = Array.from({length:1000}, (_, n) => [Math.max(0, n-99), 499-n]);

test('F-08 custom HDL CLI compares signed samples and distinguishes failures from errors', async t => {
  const availability = await fpgaStatus();
  if (!availability.available && !process.env.CI) return t.skip(availability.diagnostics.join(' '));
  assert.ok(availability.available, availability.diagnostics.join(' '));
  const workspace = await mkdtemp(path.join(tmpdir(), 'flux-cli-'));
  t.after(() => rm(workspace, {recursive:true, force:true}));
  const project = JSON.parse(await readFile(new URL('../../dist/examples/fir.fluxbench.json', import.meta.url)));
  const fpga = project.parts.find(p => p.type === 'fpga');
  project.parts.find(p => p.type === 'iqSource').samples = samples;
  fpga.reference = 'expected.csv';
  project.backends = {fpga:{inputs:[fpga.reference]}};
  await writeFile(path.join(workspace, fpga.reference), samples.map(([i,q]) => [2*i,2*q].join(',')).join('\n'));

  async function run(source, out) {
    fpga.source = source;
    await writeFile(path.join(workspace, 'demo.fluxbench.json'), JSON.stringify(project));
    const hash = createHash('sha256').update(source).digest('hex');
    const result = spawnSync(process.execPath, [cli, 'run', 'demo.fluxbench.json', '--backend', 'fpga',
      '--out', out, '--trust-hdl-sha256', hash], {cwd:workspace, encoding:'utf8', timeout:70000});
    assert.ifError(result.error);
    const report = JSON.parse(await readFile(path.join(workspace, out, 'report.json')));
    return {code:result.status, output:result.stdout + result.stderr, report};
  }

  await t.test('1000 exact coefficient checks', async () => {
    const {code, output, report} = await run(dut, 'pass');
    assert.equal(code, 0, output);
    assert.equal(report.status, 'passed');
    assert.equal(report.checks[0].compared, 1000);
  });

  await t.test('wrong coefficient gives cycle and numeric evidence', async () => {
    const {code, output, report} = await run(dut.replace('in_i <<< 1', 'in_i <<< 2'), 'bad');
    assert.equal(code, 1, output);
    assert.equal(report.status, 'failed');
    const {cycle, field, expected, actual} = report.firstMismatch;
    assert.deepEqual({cycle, field, expected, actual}, {cycle:102, field:'output.i', expected:2, actual:4});
    assert.match(output, /cycle 102.*expected 2.*actual 4/i);
  });

  await t.test('assertion after 100 cycles reports file and line', async () => {
    const source = dut.replace('  out_valid <=', "  if (in_i == 16'sd1) assert (0);\n  out_valid <=");
    const {code, output, report} = await run(source, 'assert');
    assert.equal(code, 1, output);
    assert.equal(report.status, 'failed');
    assert.match(output, /source\.sv:11\b/);
    assert.match(output, /assertion failed/i);
    assert.equal(report.firstMismatch, null);
  });

  await t.test('unusable 18-bit output is a compile error', async () => {
    const source = dut.replace('output logic signed [15:0]', 'output logic signed [17:0]')
      .replace('in_i <<< 1', '{in_i[15], in_i, 1\'b0}').replace('in_q <<< 1', '{in_q[15], in_q, 1\'b0}');
    const {code, output, report} = await run(source, 'width');
    assert.equal(code, 2, output);
    assert.equal(report.status, 'error');
    assert.match(output, /%Error-WIDTH.*testbench\.sv/);
  });
});
