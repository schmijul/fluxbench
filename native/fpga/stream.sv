// Fixed-width shell for the C++ driver. Verilator checks the port
// connections in SystemVerilog before C++ can coerce mismatched values.
module fluxbench_stream (
  input  wire               clk, rst, in_valid,
  input  wire signed [15:0] in_i, in_q,
  input  wire         [7:0] gpio_in,
  output wire               out_valid,
  output wire signed [15:0] out_i, out_q,
  output wire         [7:0] gpio_out
);
  fluxbench_top dut (
    .clk, .rst, .in_valid, .in_i, .in_q, .gpio_in,
    .out_valid, .out_i, .out_q, .gpio_out
  );
endmodule
