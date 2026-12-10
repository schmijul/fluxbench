"""Live loopback must use the ordinary libuhd host interface."""
import os
import subprocess
import sys
from pathlib import Path
import unittest

from test_virtual_usrp import CLI, cli


SOURCE = Path(__file__).resolve().parents[2] / "native/usrp/live_loopback_example.cpp"


class LiveLoopbackOptions(unittest.TestCase):
    def test_is_local_source_only_and_excludes_file_modes(self):
        for args in (("run",), ("run-source", "--source", SOURCE, "--rx-input", "input.sc16"),
                     ("run-source", "--source", SOURCE, "--capture-out", "out.sc16", "--capture-samples", "1")):
            with self.subTest(args=args):
                result = subprocess.run([sys.executable, CLI, "--runtime", "/nonexistent", *args, "--live-loopback"],
                                        check=False, capture_output=True, text=True, timeout=5)
                self.assertEqual(result.returncode, 2, result.stderr)
                self.assertIn("--live-loopback requires run-source without file input or output", result.stderr)


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class RealLiveLoopback(unittest.TestCase):
    def test_no_files_more_than_legacy_cap_and_stop(self):
        code, result = cli(Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve(),
                           "run-source", "--source", SOURCE, "--live-loopback")
        self.assertEqual(code, 0, result)
        self.assertTrue(result["virtualOnly"])
        self.assertEqual(result["streamMode"], "live-loopback")
        self.assertNotIn("txCapture", result)
        self.assertNotIn("rxInput", result)
        self.assertIn("6400 exact SC16 pairs, contiguous timestamps, stop/timeout", result["output"])
