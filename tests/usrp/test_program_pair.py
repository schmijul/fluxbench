"""Exercise the actual isolated runner, not a pre-generated sample file."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from test_virtual_usrp import CLI, RUN, cli

TX = RUN.HERE / "peer_tx_example.cpp"
RX = RUN.HERE / "peer_rx_example.cpp"


class PairOptions(unittest.TestCase):
    def test_action_requires_both_sources_and_rejects_file_modes(self):
        for args, reason in (
            (["run-pair", "--tx-source", TX], "requires --tx-source and --rx-source"),
            (["run", "--rx-source", RX], "only for run-pair"),
            (["run-pair", "--tx-source", TX, "--rx-source", RX, "--rx-input", "input.sc16"],
             "--rx-input is only for run-source"),
        ):
            with self.subTest(args=args):
                result = subprocess.run([sys.executable, CLI, "--runtime", "/nonexistent", *args],
                                        capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn(reason, result.stderr)


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class RealUhdProgramPair(unittest.TestCase):
    def run_pair(self, tx=TX, rx=RX):
        return cli(Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve(), "run-pair",
                   "--tx-source", tx, "--rx-source", rx)

    def test_separate_compiles_exchange_ordered_iq_with_eof(self):
        code, result = self.run_pair()
        self.assertEqual(code, 0, result)
        self.assertEqual(result["streamMode"], "peer-pair")
        self.assertTrue(result["virtualOnly"])
        self.assertIn("TX sent 14983 pairs", result["output"])
        self.assertIn("RX verified 14983 exact I/Q pairs, contiguous timestamps and end-of-input timeout",
                      result["output"])
        self.assertIn("Both isolated UHD programs completed", result["output"])

    def test_timed_direct_receive_skips_whole_packets_and_starts_on_sample_grid(self):
        rx = Path(__file__).with_name('fixtures') / 'peer_rx_mid_window.cpp'
        source = TX.read_text().replace('constexpr size_t total=14983;', 'constexpr size_t total=1613;')
        source = source.replace('    auto tx=', '    u->set_time_now(uhd::time_spec_t(.040));\n    auto tx=')
        source = source.replace('        md.end_of_burst',
                                '        md.has_time_spec=i==0;\n'
                                '        md.time_spec=uhd::time_spec_t(.140);\n'
                                '        md.end_of_burst')
        self.assertIn('md.has_time_spec', source)
        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / 'window-tx.cpp'
            tx.write_text(source)
            code, result = self.run_pair(tx, rx)
        self.assertEqual(code, 0, result)
        self.assertIn('TX sent 1613 pairs', result['output'])
        self.assertIn('RX verified 512 exact I/Q pairs starting at index 1101', result['output'])

    def test_receiver_compile_error_does_not_run_either_program(self):
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "not compiling.cpp"
            bad.write_text("#error pair receiver compile test\n")
            code, result = self.run_pair(rx=bad)
        self.assertEqual(code, 2, result)
        self.assertIn("pair receiver compile test", result["error"])
        self.assertNotIn("Running two isolated virtual UHD programs", result["error"])

    def test_nonzero_transmitter_shuts_down_peer(self):
        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / "failing.cpp"
            rx = Path(d) / "sleeping.cpp"
            tx.write_text("int main(){return 42;}")
            rx.write_text("#include <unistd.h>\nint main(){sleep(60);}")
            code, result = self.run_pair(tx, rx)
        self.assertEqual(code, 2, result)
        self.assertIn("TX exited 42", result["error"])
        self.assertNotIn("wall clock", result["error"])

    def test_wrong_role_cannot_open_transmitter_in_rx_process(self):
        with tempfile.TemporaryDirectory() as d:
            tx = Path(d) / "idle.cpp"
            tx.write_text("#include <unistd.h>\nint main(){sleep(60);}")
            code, result = self.run_pair(tx, TX)
        self.assertEqual(code, 2, result)
        self.assertIn("Wrong stream direction", result["error"])
        self.assertIn("RX terminated", result["error"])
