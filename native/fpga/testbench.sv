`timescale 1ps/1ps

module fluxbench_tb #(
  parameter longint CLOCK_PERIOD_PS = 1000000
);
  logic clk;
  logic rst;
  logic in_valid;
  logic signed [15:0] in_i;
  logic signed [15:0] in_q;
  logic out_valid;
  logic signed [15:0] out_i;
  logic signed [15:0] out_q;
  logic [7:0] gpio_in;
  logic [7:0] gpio_out;

  integer vectors;
  integer fields;
  integer cycle;
  integer vector_reset;
  integer vector_valid;
  integer vector_i;
  integer vector_q;
  integer vector_gpio;

  `FLUXBENCH_DUT dut (
    .clk(clk),
    .rst(rst),
    .in_valid(in_valid),
    .in_i(in_i),
    .in_q(in_q),
    .out_valid(out_valid),
    .out_i(out_i),
    .out_q(out_q),
    .gpio_in(gpio_in),
    .gpio_out(gpio_out)
  );

  initial begin
    clk = 1'b0;
    rst = 1'b0;
    in_valid = 1'b0;
    in_i = '0;
    in_q = '0;
    gpio_in = '0;
    cycle = 0;
    vectors = $fopen("vectors.txt", "r");
    if (vectors == 0) begin
      $display("FLUXBENCH_ERROR unable-to-open-vectors");
      $finish;
    end

    fields = $fscanf(
      vectors,
      "%d %d %d %d %d\n",
      vector_reset,
      vector_valid,
      vector_i,
      vector_q,
      vector_gpio
    );
    while (fields == 5) begin
      rst = vector_reset[0];
      in_valid = vector_valid[0];
      in_i = vector_i[15:0];
      in_q = vector_q[15:0];
      gpio_in = vector_gpio[7:0];

      #(CLOCK_PERIOD_PS / 2) clk = 1'b1;
      #1;
      $display(
        "FLUXBENCH %0d %0d %0d %0d %0d %0d %0d %0d %0d",
        cycle,
        rst,
        in_valid,
        $signed(in_i),
        $signed(in_q),
        out_valid,
        $signed(out_i),
        $signed(out_q),
        gpio_out
      );
      #(CLOCK_PERIOD_PS - (CLOCK_PERIOD_PS / 2) - 1) clk = 1'b0;

      cycle = cycle + 1;
      fields = $fscanf(
        vectors,
        "%d %d %d %d %d\n",
        vector_reset,
        vector_valid,
        vector_i,
        vector_q,
        vector_gpio
      );
    end

    $fclose(vectors);
    $finish;
  end
endmodule
