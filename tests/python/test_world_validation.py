"""Paired SDR waveform validation using synthesized hardware-like recordings."""
import json
from pathlib import Path
import sys
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.instruments import Recording
from fluxbench.validation import compare_recordings


class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.rate = 1e6
        rng = np.random.default_rng(42)
        self.reference = 0.2 * (rng.choice([-1, 1], 1024) + 1j * rng.choice([-1, 1], 1024))

    def capture(self, samples, rate=None):
        return Recording(samples, self.rate if rate is None else rate, 915e6, 0, "test")

    def test_recovers_off_grid_frequency_gain_and_phase(self):
        for cfo in (1234.56, -18567.3, 499900.15):
            phase = np.deg2rad(28)
            actual = 1.5 * self.reference * np.exp(
                1j * (2 * np.pi * cfo * np.arange(len(self.reference)) / self.rate + phase)
            )
            with self.subTest(cfo=cfo):
                result = compare_recordings(self.capture(actual), self.capture(self.reference),
                                            tolerances={"evm_pct": 0.001, "gain_error_db": 4.0})
                self.assertAlmostEqual(result["residual_cfo_hz"], cfo, places=5)
                self.assertAlmostEqual(result["gain_error_db"], 20 * np.log10(1.5), places=5)
                self.assertAlmostEqual(result["phase_error_deg"], 28, places=5)
                self.assertTrue(result["passed"])
                json.dumps(result, allow_nan=False)

    def test_clipping_and_tolerances(self):
        actual = self.reference.copy()
        actual[432] = 0.995 + 1j
        result = compare_recordings(self.capture(actual), self.capture(self.reference),
                                    tolerances={"clip_fraction_delta": 0, "evm_pct": 100})
        self.assertEqual(result["recorded_clipped"], 1)
        self.assertEqual(result["simulated_clipped"], 0)
        self.assertFalse(result["checks"]["clip_fraction_delta"]["passed"])
        self.assertTrue(result["checks"]["evm_pct"]["passed"])
        self.assertFalse(result["passed"])

    def test_diagnostics_and_unjudged_report(self):
        reference = self.capture(self.reference)
        self.assertIsNone(compare_recordings(reference, reference)["passed"])
        with self.assertRaisesRegex(ValueError, "sample rates"):
            compare_recordings(reference, self.capture(self.reference, rate=1.1e6))
        with self.assertRaisesRegex(ValueError, "equal sample counts"):
            compare_recordings(reference, self.capture(self.reference[:-1]))
        with self.assertRaisesRegex(ValueError, "nonzero energy"):
            compare_recordings(reference, self.capture(np.zeros(len(self.reference))))
        with self.assertRaisesRegex(ValueError, "Unknown validation tolerance"):
            compare_recordings(reference, reference, tolerances={"typo": 12})


if __name__ == "__main__":
    unittest.main()
