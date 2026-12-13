"""Reference and native checks for the persistent Verilator adapter."""
import hashlib
import itertools
import os
from pathlib import Path
import random
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import FluxBenchError
from fluxbench.hdlstream import HDLStream


def reference(samples):
    """Integer FIR reference. Arithmetic shift floors negative fractions."""
    iq = [(round(z.real * 32768), round(z.imag * 32768)) for z in samples]
    iq = [(0, 0)] * 4 + iq
    return [complex(*(sum(t * iq[i + j][axis] for j, t in enumerate((1, 4, 6, 4, 1))) // 16
                      for axis in (0, 1))) / 32768 for i in range(len(samples))]


# One-cycle latency proves that idle clocks can carry output samples.
DELAY = """
module fluxbench_top(
 input wire clk, rst, in_valid,
 input wire signed [15:0] in_i, in_q,
 input wire [7:0] gpio_in,
 output reg out_valid,
 output reg signed [15:0] out_i, out_q,
 output reg [7:0] gpio_out
);
 reg valid;
 reg signed [15:0] i, q;
 reg [7:0] gpio;
 always @(posedge clk) begin
   if (rst) begin
     valid <= 0;
     out_valid <= 0;
   end else begin
     if (gpio_in == 8'hFF && in_valid) $finish;
     valid <= in_valid;
     i <= in_i;
     q <= in_q;
     gpio <= gpio_in;
     out_valid <= valid;
     out_i <= i;
     out_q <= q;
     gpio_out <= gpio;
   end
 end
endmodule
"""


class StreamTest(unittest.TestCase):
    def test_clock_and_input_limits(self):
        for opts in [dict(clock_hz=999), dict(clock_hz=200_000_001),
                     dict(cadence=0), dict(cadence=129), dict(cadence=True),
                     dict(reset_cycles=0), dict(reset_cycles=1.5)]:
            with self.assertRaises(ValueError):
                HDLStream(**opts)
        stream = HDLStream(cadence=128, clock_hz=30_720_000)
        self.assertEqual(stream.period_ps, 32552)
        self.assertEqual(stream.sample_rate, 10**12 / (128 * 32552))
        for bad in ([], [1], [float("inf")], [float("nan")], [1e308],
                    itertools.repeat(0)):
            with self.assertRaises(ValueError):
                stream.process(bad)
        with self.assertRaises(FluxBenchError):
            stream.process([0j])
        with self.assertRaises(FluxBenchError):
            with HDLStream(verilator="nonexistent-verilator-fixture"):
                self.fail("Unexpected executable")
        stream.close()

    def test_explicit_source_never_falls_back_to_default(self):
        with patch("fluxbench.hdlstream.shutil.which", return_value=sys.executable):
            with self.assertRaisesRegex(FluxBenchError, "Missing"):
                with HDLStream(trusted_hdl=""):
                    self.fail("Unexpected fallback to bundled model")
            with tempfile.TemporaryDirectory() as work:
                source = Path(work) / "design.sv"
                for size in (0, 262145):
                    source.write_bytes(b" " * size)
                    with self.assertRaisesRegex(ValueError, "262144"):
                        with HDLStream(trusted_hdl=source):
                            self.fail("Invalid source should never compile")

    @unittest.skipUnless(os.getenv("FLUXBENCH_TEST_NATIVE"), "Optional Verilator")
    def test_chunk_continuity_idle_and_reset(self):
        rng = random.Random(12)
        signal = [complex(rng.randrange(-32768, 32768), rng.randrange(-32768, 32768)) / 32768
                  for _ in range(8201)]
        with HDLStream(clock_hz=20_000_000, cadence=3) as dut:
            self.assertEqual(dut.hdl_sha256, hashlib.sha256((ROOT / "dist/examples/fir.sv").read_bytes()).hexdigest())
            self.assertEqual(dut.cycle, 2)
            a = dut.process(signal[:1], gpio=0x5A)
            self.assertEqual(a["inputCycles"], [2])
            self.assertEqual(a["cycles"], [2])
            self.assertEqual(a["timestampsPs"], [125000])
            self.assertEqual(a["gpioOut"], [0x5A])
            self.assertEqual(a["stopCycle"], 5)
            self.assertFalse(dut.idle(4)["samples"])
            for action in (lambda: dut.idle(65537), lambda: dut.process([0, 2]),
                           lambda: dut.process([0], gpio=256), lambda: dut.process(signal)):
                with self.assertRaises(ValueError):
                    action()
            self.assertEqual(dut.cycle, 9)
            b = dut.process(signal[1:8193])
            self.assertEqual(b["cycles"], list(range(9, 9 + 3 * 8192, 3)))
            c = dut.process(signal[8193:])
            self.assertEqual(a["samples"] + b["samples"] + c["samples"], reference(signal))
            reset = dut.reset()
            self.assertEqual(reset["startCycle"], c["stopCycle"])
            self.assertEqual(reset["stopCycle"], c["stopCycle"] + 2)
            self.assertEqual(dut.process(signal[:6])["samples"], reference(signal[:6]))
            with self.assertRaisesRegex(FluxBenchError, "already running"):
                with dut:
                    self.fail("Nested stream")
            self.assertEqual(dut.process(signal[6:7])["samples"], reference(signal[:7])[-1:])
        with self.assertRaises(FluxBenchError):
            dut.idle()

    @unittest.skipUnless(os.getenv("FLUXBENCH_TEST_NATIVE"), "Optional Verilator")
    def test_custom_pipeline_across_calls(self):
        with tempfile.TemporaryDirectory() as work:
            source = Path(work) / "pipeline.sv"
            source.write_text(DELAY, encoding="utf-8")
            with HDLStream(trusted_hdl=source, cadence=1, clock_hz=3_000_000) as dut:
                self.assertEqual(dut.process([0.5j], gpio=8)["samples"], [])
                self.assertEqual(dut.process([-.25], gpio=16)["samples"], [.5j])
                tail = dut.idle(3)
                self.assertEqual(tail["cycles"], [4])
                self.assertEqual(tail["periodPs"], 333333)
                self.assertEqual(tail["timestampsPs"], [4 * 333333 + 166666])
                self.assertEqual(tail["samples"], [-.25])
                self.assertEqual(tail["gpioOut"], [16])
                self.assertEqual(tail["inputCycles"], [])
                dut.process([0.5j])
                dut.reset()
                self.assertEqual(dut.idle()["samples"], [])
                with self.assertRaises(FluxBenchError):
                    dut.process([0.25], gpio=255)
                with self.assertRaisesRegex(FluxBenchError, "Open the stream"):
                    dut.idle()


if __name__ == "__main__":
    unittest.main()
