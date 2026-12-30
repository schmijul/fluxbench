"""End-to-end tests; every capture in this file is synthetic."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF validation requires the NumPy extra")

ROOT = Path(__file__).resolve().parents[2]


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.manifest = self.folder / "trial.json"
        rate = 1e6
        rng = np.random.default_rng(42)
        iq = .1 * (rng.choice([-1, 1], 2048) + 1j * rng.choice([-1, 1], 2048))
        metadata = dict(radio_profile="b210", sample_rate_hz=rate, center_frequency_hz=915e6,
                        rx_gain_db=0, stimulus_id="synthetic-seed42", alignment_id="same-index",
                        sample_count=len(iq))

        def capture(name, samples, origin):
            data = samples.astype("<c8").tobytes()
            (self.folder / name).write_bytes(data)
            return dict(path=name, sha256=hashlib.sha256(data).hexdigest(), format="cf32_le",
                        origin=origin, source="synthetic fixture only", metadata=metadata.copy(),
                        clip_level=.99)
        self.data = dict(format="fluxbench.rf-validation.v1", trial_id="synthetic-test",
                         recorded=capture("standin.cf32", 1.05 * iq * np.exp(
                             2j * np.pi * 225 * np.arange(len(iq)) / rate), "synthetic"),
                         simulated=capture("virtual.cf32", iq, "simulated"),
                         tolerances=dict(gain_error_db=.5, residual_cfo_hz=300, evm_pct=2,
                                         recorded_clip_fraction=0))

    def run_cli(self):
        self.manifest.write_text(json.dumps(self.data))
        return subprocess.run([sys.executable, "-B", "-m", "fluxbench.validation_manifest", str(self.manifest)],
                              env={**os.environ, "PYTHONPATH": str(ROOT / "python")},
                              text=True, capture_output=True, check=False)

    def test_success_and_repeatability(self):
        a, b = self.run_cli(), self.run_cli()
        self.assertEqual(a.returncode, 0, a.stderr)
        self.assertEqual(a.stdout, b.stdout)
        result = json.loads(a.stdout)
        self.assertEqual(result["provenance"], "synthetic")
        self.assertFalse(result["hardware_validated"])
        self.assertEqual(result["recorded"]["sha256"], self.data["recorded"]["sha256"])
        self.assertEqual(result["manifest_sha256"], hashlib.sha256(self.manifest.read_bytes()).hexdigest())
        self.assertAlmostEqual(result["comparison"]["residual_cfo_hz"], 225, places=3)
        self.assertAlmostEqual(result["comparison"]["gain_error_db"], .423786, places=5)
        self.assertLess(result["comparison"]["evm_pct"], .001)

    def test_failure_is_a_report(self):
        self.data["tolerances"]["gain_error_db"] = .1
        result = self.run_cli()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertFalse(json.loads(result.stdout)["comparison"]["passed"])

    def test_metadata_mismatch(self):
        self.data["simulated"]["metadata"]["stimulus_id"] = "different"
        result = self.run_cli()
        self.assertEqual(result.returncode, 2)
        self.assertIn("metadata mismatch", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_missing_metadata(self):
        del self.data["recorded"]["metadata"]["alignment_id"]
        self.assertEqual(self.run_cli().returncode, 2)

    def test_digest_mismatch(self):
        self.data["recorded"]["sha256"] = "0" * 64
        result = self.run_cli()
        self.assertEqual(result.returncode, 2)
        self.assertIn("SHA-256 mismatch", result.stderr)

    def test_capture_count(self):
        self.data["recorded"]["metadata"]["sample_count"] += 1
        self.assertEqual(self.run_cli().returncode, 2)

    def test_required_tolerance(self):
        del self.data["tolerances"]["evm_pct"]
        self.assertEqual(self.run_cli().returncode, 2)

    def test_path_boundary(self):
        self.data["recorded"]["path"] = "../not-a-capture.cf32"
        self.assertEqual(self.run_cli().returncode, 2)

    def test_missing_origin(self):
        del self.data["recorded"]["origin"]
        self.assertEqual(self.run_cli().returncode, 2)

    def test_nonfinite_input(self):
        self.data["tolerances"]["evm_pct"] = float("nan")
        self.assertEqual(self.run_cli().returncode, 2)


if __name__ == "__main__":
    unittest.main()
