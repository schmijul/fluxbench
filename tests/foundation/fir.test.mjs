import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {fpgaStatus, simulateFpga} from '../../native/fpga/simulate.mjs';

test('F-02 full-scale signed FIR and measured 3 MHz edge spacing', async t => {
  const status = await fpgaStatus();
  if (!status.available && !process.env.CI) return t.skip(status.diagnostics.join(' '));
  assert.ok(status.available, status.diagnostics.join(' '));

  // 10^12 / 3,000,000 rounds to an odd 333333 ps. Measure the actual
  // simulation edges inside the DUT, independently of the reported clock.
  const fir = await readFile(new URL('../../dist/examples/fir.sv', import.meta.url), 'utf8');
  const source = '`timescale 1ps/1ps\n' + fir.replace('endmodule', `
  time previous_edge = 0;
  always @(posedge clk) begin
    if (previous_edge == 0) begin
      assert ($time == 64'd166666);
    end else begin
      assert ($time - previous_edge == 64'd333333);
    end
    previous_edge = $time;
  end
endmodule`);
  assert.ok(source.includes('previous_edge'));
  const samples = [
    ...Array(5).fill([-32768, 32767]),
    ...Array(5).fill([32767, -32768]),
  ];
  const result = await simulateFpga({
    source, trustedSourceSha256: createHash('sha256').update(source).digest('hex'),
    samples, clockHz: 3_000_000, resetCycles: 2, tailCycles: 2,
  });
  assert.equal(result.status, 'ok', result.diagnostics.join('\n'));

  // The step response has partial sums 1, 5, 11, 15, 16 over 16.
  // On reversal, I starts at -32768 and rises by 65535 times each
  // partial sum. Q falls by the same amount. Round toward minus infinity.
  assert.deepEqual(result.cycles.map(cycle => cycle.output), [
    null, null,
    [-2048, 2047], [-10240, 10239], [-22528, 22527], [-30720, 30719], [-32768, 32767],
    [-28673, 28671], [-12289, 12287], [12287, -12289], [28671, -28673], [32767, -32768],
    null, null,
  ]);
});
