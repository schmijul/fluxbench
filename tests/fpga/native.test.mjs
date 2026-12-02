import assert from "node:assert/strict";
import test from "node:test";

import { fpgaStatus, simulateFpga } from "../../native/fpga/simulate.mjs";

const PASSTHROUGH_HDL = `
module fluxbench_top (
  input logic clk,
  input logic rst,
  input logic in_valid,
  input logic signed [15:0] in_i,
  input logic signed [15:0] in_q,
  output logic out_valid,
  output logic signed [15:0] out_i,
  output logic signed [15:0] out_q,
  input logic [7:0] gpio_in,
  output logic [7:0] gpio_out
);
  assign gpio_out = gpio_in ^ 8'ha5;
  always_ff @(posedge clk) begin
    if (rst) begin
      out_valid <= 1'b0;
      out_i <= '0;
      out_q <= '0;
    end else begin
      out_valid <= in_valid;
      if (in_valid) begin
        out_i <= in_i;
        out_q <= in_q;
      end
    end
  end
endmodule
`;

const availability = await fpgaStatus();

test("fpgaStatus reports an actual Verilator installation", { skip: !availability.available }, () => {
  assert.equal(availability.backend, "verilator");
  assert.equal(availability.available, true);
  assert.match(availability.toolVersion, /^\d/);
});

test("simulateFpga captures reset, signed I/Q, tail, and GPIO cycles", { skip: !availability.available }, async () => {
  const result = await simulateFpga({
    source: PASSTHROUGH_HDL,
    top: "fluxbench_top",
    clockHz: 2_000_000,
    resetCycles: 2,
    tailCycles: 2,
    gpioMask: 0x3c,
    samples: [[-32768, 32767], [123, -456]],
  });
  assert.equal(result.status, "ok", result.diagnostics?.join("\n"));
  assert.equal(result.backend, "verilator");
  assert.equal(result.clockHz, 2_000_000);
  assert.equal(result.cycles.length, 6);
  assert.deepEqual(result.cycles.map((cycle) => cycle.cycle), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(result.cycles.map((cycle) => cycle.reset), [true, true, false, false, false, false]);
  assert.deepEqual(result.cycles.map((cycle) => cycle.input), [
    null,
    null,
    [-32768, 32767],
    [123, -456],
    null,
    null,
  ]);
  assert.deepEqual(result.cycles.map((cycle) => cycle.output), [
    null,
    null,
    [-32768, 32767],
    [123, -456],
    null,
    null,
  ]);
  assert.deepEqual(result.cycles.map((cycle) => cycle.gpioIn), Array(6).fill(0x3c));
  assert.deepEqual(result.cycles.map((cycle) => cycle.gpioOut), Array(6).fill(0x99));
});

test("simulateFpga returns stable real compiler diagnostics", { skip: !availability.available }, async () => {
  const result = await simulateFpga({
    source: "module fluxbench_top (this is not valid SystemVerilog); endmodule",
    samples: [],
  });
  assert.equal(result.status, "error");
  assert.equal(result.backend, "verilator");
  assert.equal(result.diagnostics[0], "Verilator compilation failed.");
  assert.match(result.diagnostics.join("\n"), /%Error.*source\.sv/);
  assert.doesNotMatch(result.diagnostics.join("\n"), /fluxbench-fpga-[A-Za-z0-9]+/);
});

test("missing Verilator is reported clearly", async () => {
  const missing = "/definitely/missing/fluxbench-verilator";
  assert.deepEqual(await fpgaStatus({ verilatorPath: missing }), {
    backend: "verilator",
    available: false,
    diagnostics: ["Verilator was not found. Install it or ensure the verilator executable is on PATH."],
  });
  assert.deepEqual(await simulateFpga({ source: PASSTHROUGH_HDL }, { verilatorPath: missing }), {
    status: "unavailable",
    backend: "verilator",
    diagnostics: ["Verilator was not found. Install it or ensure the verilator executable is on PATH."],
  });
});

test("unsafe HDL features and malformed requests are rejected before compilation", async () => {
  const unsafe = await simulateFpga({
    source: "module fluxbench_top; initial $display(\"no\"); endmodule",
  });
  assert.equal(unsafe.status, "error");
  assert.match(unsafe.diagnostics[0], /system task \$display/);

  const invalidTop = await simulateFpga({ source: PASSTHROUGH_HDL, top: "top --exe anything" });
  assert.equal(invalidTop.status, "error");
  assert.match(invalidTop.diagnostics[0], /valid simple Verilog module name/);

  const invalidSample = await simulateFpga({ source: PASSTHROUGH_HDL, samples: [[-32769, 0]] });
  assert.equal(invalidSample.status, "error");
  assert.match(invalidSample.diagnostics[0], /signed 16-bit integer/);
});

test("an aborted signal cancels the run cleanly", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await simulateFpga({ source: PASSTHROUGH_HDL }, { signal: controller.signal });
  assert.equal(result.status, "error");
  assert.deepEqual(result.diagnostics, ["FPGA simulation was cancelled."]);
});
