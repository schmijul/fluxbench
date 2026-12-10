"""Portable fail-closed checks plus opt-in actual stock UHD integration tests."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CLI = Path(__file__).resolve().parents[2] / "native/usrp/run.py"
SPEC = importlib.util.spec_from_file_location("fluxbench_virtual_usrp", CLI)
RUN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUN)


def cli(runtime, action, *options):
    r = subprocess.run([sys.executable, CLI, "--runtime", runtime, action, *options],
                       capture_output=True, check=False, timeout=40)
    return r.returncode, json.loads(r.stdout)


class Limits(unittest.TestCase):
    def test_missing_runtime_cannot_run_or_advertise_available(self):
        with tempfile.TemporaryDirectory() as d:
            for action in ("status", "run"):
                code, result = cli(Path(d) / "missing", action)
                self.assertEqual(code, 2)
                self.assertFalse(result["available"])
                self.assertNotIn("capture", result)

    def test_runtime_manifest_mismatch_does_not_run(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            (path / "runtime.json").write_text('{"schemaVersion": 0}')
            code, result = cli(path, "run")
            self.assertEqual(code, 2)
            self.assertFalse(result["available"])

    def test_older_manifest_fails_closed_with_new_directory_remediation(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            stamp = path / "runtime.json"
            stamp.write_text('{"schemaVersion": 1}')
            code, result = cli(path, "status")
            self.assertEqual(code, 2)
            self.assertFalse(result["available"])
            self.assertIn("prepare a new directory", result["error"])
            self.assertEqual(stamp.read_text(), '{"schemaVersion": 1}')

    def test_prepare_does_not_overwrite_existing_dir(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            sentinel = path / "untouched"
            sentinel.write_text("unchanged")
            code, result = cli(path, "prepare")
            self.assertEqual(code, 2)
            self.assertFalse(result["available"])
            self.assertEqual(sentinel.read_text(), "unchanged")


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class StockUhd(unittest.TestCase):
    def setUp(self):
        self.runtime = Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve()

    def test_real_stock_tx_rx_and_model_filter(self):
        code, result = cli(self.runtime, "status")
        self.assertEqual(code, 0, result)
        self.assertTrue(result["available"])
        code, result = cli(self.runtime, "run")
        self.assertEqual(code, 0, result)
        self.assertEqual(result["device"], "FLUXBENCH-VIRTUAL-1")
        self.assertTrue(result["virtualOnly"])
        self.assertTrue(result["bypassBitExact"])
        capture = base64.b64decode(result["capture"], validate=True)
        filtered = base64.b64decode(result["filteredCapture"], validate=True)
        self.assertEqual(len(capture), 8192)
        self.assertEqual(len(filtered), 8192)
        self.assertEqual(hashlib.sha256(capture).hexdigest(), RUN.INPUT_HASH)
        self.assertEqual(result["captureSha256"], result["bypassSha256"])
        self.assertEqual(result["rxSha256"], hashlib.sha256(filtered).hexdigest())
        self.assertNotEqual(capture, filtered)
        self.assertLess(abs(result["passLossDb"]), 0.15)
        self.assertGreater(result["stopLossDb"], 50)

    def test_real_uhd_timed_streams_and_late_errors(self):
        code, result = cli(self.runtime, "timing-check")
        self.assertEqual(code, 0, result)
        self.assertTrue(result["timingVerified"])
        self.assertIn("1300 exact I/Q pairs", result["proof"])
        self.assertIn("late RX and TX metadata", result["proof"])

    def test_fixed_target_has_no_hardware_and_wrong_virtual_serial_is_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            RUN.verify_isolation(self.runtime, path)
            RUN.command([RUN.find_node(), RUN.HERE / "route.mjs", path, "fixture"])
            # This changes only the test input to the genuine stock example.
            # Production has no command-line option for a device string.
            wrong = RUN.FIXED_ARGS[:1] + ("type=soapy,driver=fluxbench,serial=DOES-NOT-EXIST",) + RUN.FIXED_ARGS[2:]
            with self.assertRaises(RUN.Unavailable):
                RUN.command([*RUN.jail(self.runtime, path), "/flux-runtime/" + RUN.FILES["tx"],
                             *wrong, "--file", "input.sc16"])
            self.assertFalse((path / "tx-wire.sc16").exists())


if __name__ == "__main__":
    unittest.main()
