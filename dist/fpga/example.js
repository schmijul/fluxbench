export const DEFAULT_HDL = `module fluxbench_top (
  input  wire                    clk,
  input  wire                    rst,
  input  wire                    in_valid,
  input  wire signed [15:0]      in_i,
  input  wire signed [15:0]      in_q,
  output reg                     out_valid,
  output reg signed [15:0]       out_i,
  output reg signed [15:0]       out_q,
  input  wire [7:0]              gpio_in,
  output wire [7:0]              gpio_out
);
  reg signed [15:0] i_z1, i_z2, i_z3, i_z4;
  reg signed [15:0] q_z1, q_z2, q_z3, q_z4;

  wire signed [19:0] i_x  = {{4{in_i[15]}}, in_i};
  wire signed [19:0] i_d1 = {{4{i_z1[15]}}, i_z1};
  wire signed [19:0] i_d2 = {{4{i_z2[15]}}, i_z2};
  wire signed [19:0] i_d3 = {{4{i_z3[15]}}, i_z3};
  wire signed [19:0] i_d4 = {{4{i_z4[15]}}, i_z4};
  wire signed [19:0] q_x  = {{4{in_q[15]}}, in_q};
  wire signed [19:0] q_d1 = {{4{q_z1[15]}}, q_z1};
  wire signed [19:0] q_d2 = {{4{q_z2[15]}}, q_z2};
  wire signed [19:0] q_d3 = {{4{q_z3[15]}}, q_z3};
  wire signed [19:0] q_d4 = {{4{q_z4[15]}}, q_z4};

  wire signed [19:0] sum_i = i_x + (i_d1 <<< 2)
    + (i_d2 <<< 2) + (i_d2 <<< 1) + (i_d3 <<< 2) + i_d4;
  wire signed [19:0] sum_q = q_x + (q_d1 <<< 2)
    + (q_d2 <<< 2) + (q_d2 <<< 1) + (q_d3 <<< 2) + q_d4;

  assign gpio_out = gpio_in;

  always @(posedge clk) begin
    if (rst) begin
      i_z1 <= 16'sd0;
      i_z2 <= 16'sd0;
      i_z3 <= 16'sd0;
      i_z4 <= 16'sd0;
      q_z1 <= 16'sd0;
      q_z2 <= 16'sd0;
      q_z3 <= 16'sd0;
      q_z4 <= 16'sd0;
      out_valid <= 1'b0;
      out_i <= 16'sd0;
      out_q <= 16'sd0;
    end else if (in_valid) begin
      i_z1 <= in_i;
      i_z2 <= i_z1;
      i_z3 <= i_z2;
      i_z4 <= i_z3;
      q_z1 <= in_q;
      q_z2 <= q_z1;
      q_z3 <= q_z2;
      q_z4 <= q_z3;
      out_valid <= 1'b1;
      out_i <= sum_i >>> 4;
      out_q <= sum_q >>> 4;
    end else begin
      out_valid <= 1'b0;
      out_i <= 16'sd0;
      out_q <= 16'sd0;
    end
  end
endmodule
`;

const SAMPLE_COUNT = 256;
const SAMPLE_RATE_HZ = 1_000_000;

function demoSamples() {
  return Array.from({ length: SAMPLE_COUNT }, (_, index) => {
    const low = 2 * Math.PI * index / 32;
    const high = 2 * Math.PI * 3 * index / 8;
    return [
      Math.round(32767 * (0.62 * Math.cos(low) + 0.26 * Math.cos(high))),
      Math.round(32767 * (0.62 * Math.sin(low) + 0.26 * Math.sin(high))),
    ];
  });
}

/** Build a fresh, fully wired FIR demonstration state around the supplied HDL text. */
export function createFirExample(source) {
  if (typeof source !== "string" || !source.trim()) throw new TypeError("FIR example source must be HDL text.");
  const sourceId = "fir-iq-source";
  const fpgaId = "fir-fpga";
  const monitorId = "fir-iq-monitor";
  const buttonId = "fir-button";
  const ledId = "fir-led";
  return {
    name: "FPGA FIR Filter",
    parts: [
      {
        id: sourceId,
        type: "iqSource",
        x: 190,
        y: 255,
        samples: demoSamples(),
        props: {},
      },
      {
        id: fpgaId,
        type: "fpga",
        x: 455,
        y: 255,
        source,
        top: "fluxbench_top",
        reference: "fir5",
        props: { clockHz: SAMPLE_RATE_HZ, resetCycles: 2, tailCycles: 4, gpioMask: 0 },
      },
      {
        id: monitorId,
        type: "iqMonitor",
        x: 730,
        y: 255,
        props: {},
      },
      { id: buttonId, type: "button", x: 350, y: 445, props: { pressed: 1 } },
      { id: ledId, type: "led", x: 565, y: 445, props: { forwardVoltage: 2, currentMA: 10 } },
    ],
    wires: [
      { from: [sourceId, "IQ_OUT"], to: [fpgaId, "IQ_IN"], color: "#22d3ee" },
      { from: [fpgaId, "IQ_OUT"], to: [monitorId, "IQ_IN"], color: "#a78bfa" },
      { from: [buttonId, "OUT"], to: [fpgaId, "GPIO_IN0"], color: "#f5c451" },
      { from: [buttonId, "GND"], to: [fpgaId, "GND"], color: "#64748b" },
      { from: [fpgaId, "GPIO_OUT0"], to: [ledId, "A"], color: "#54e08d" },
      { from: [fpgaId, "GND"], to: [ledId, "K"], color: "#64748b" },
    ],
    selected: fpgaId,
    code: "",
  };
}
