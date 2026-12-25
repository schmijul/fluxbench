module iq_half (
    input  logic clk,
    input  logic rst,
    input  logic s_valid,
    output logic s_ready,
    input  logic signed [15:0] s_i, s_q,
    output logic m_valid,
    input  logic m_ready,
    output logic signed [15:0] m_i, m_q
);
    assign s_ready = !m_valid || m_ready;
    always_ff @(posedge clk) begin
        if (rst) begin
            m_valid <= 1'b0;
            m_i <= '0;
            m_q <= '0;
        end else if (s_ready) begin
            m_valid <= s_valid;
            if (s_valid) begin
                m_i <= s_i >>> 1;
                m_q <= s_q >>> 1;
            end
        end
    end
endmodule
