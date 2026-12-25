import json
import tempfile
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

from fluxbench import Experiment


class ExperimentTests(unittest.TestCase):
    def test_seeded_grid_and_replay(self):
        exp = Experiment(seed=42, packet_bits=128).sweep(
            radio=["ideal", "b210", "plutosdr", "hackrf"],
            channel=["awgn", "rayleigh", "rician"],
            snr_db=[-7, 18],
            clock_offset_ppm=[0, 40],
            trials=2,
        )
        results = exp.run()
        self.assertEqual(len(results.rows), 48)
        self.assertEqual(len(results.trials), 96)
        self.assertEqual(len({trial.seed for trial in results.trials}), 96)
        self.assertEqual(results, exp.run())
        self.assertTrue(results.failures)
        self.assertEqual(exp.replay(results.failures[0]), results.failures[0])
        self.assertEqual(results.rows[2].ber, 0)
        self.assertGreater(results.rows[0].ber, 0.1)
        self.assertEqual(results.rows[0].per, 1)
        self.assertGreater(results.rows[2].ber_interval[1], 0)
        self.assertTrue(all(row.compared_bits == 256 for row in results.rows))

    def test_custom_callbacks_and_failure_report(self):
        def modulate(bits):
            return np.repeat(0.5 - bits, 2)

        def demodulate(samples):
            return samples[::2].real < 0

        exp = Experiment(transmitter=modulate, receiver=demodulate)
        self.assertEqual(exp.sweep(snr_db=60, trials=2).run().rows[0].per, 0)

        def invalid_packet(_samples):
            raise RuntimeError("<script>alert(1)</script>")

        exp = Experiment(transmitter=modulate, receiver=invalid_packet, packet_bits=16)
        results = exp.sweep(snr_db=60, trials=2).run()
        self.assertIsNone(results.rows[0].ber)
        self.assertEqual(results.rows[0].per, 1)
        self.assertEqual(len(results.failures), 2)
        self.assertEqual(exp.replay(results.failures[0]), results.failures[0])
        with tempfile.TemporaryDirectory() as output:
            json_path = Path(output) / "sweep.json"
            results.to_json(json_path)
            report = json.loads(json_path.read_text())
            self.assertEqual(report["schemaVersion"], 3)
            self.assertTrue(report["trials"][0]["failed"])
            self.assertIsNone(report["rows"][0]["ber"])
            path = results.dashboard(Path(output) / "sweep.html")
            html = path.read_text()
            self.assertIn("Packet failures and replay seeds", html)
            self.assertIn("BER versus SNR", html)
            self.assertIn("Raw EVM", html)
            self.assertIn("RX saturation", html)
            self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html)
            self.assertNotIn("<script>alert(1)</script>", html)

    def test_waveform_measurements(self):
        exp = Experiment(seed=42).sweep(snr_db=[0, 60], trials=3)
        low, high = exp.run().rows
        self.assertGreater(low.evm, 0.5)
        self.assertLess(high.evm, 0.01)
        self.assertEqual(high.saturation_fraction, 0)
        self.assertEqual(high.rx_samples, 3 * 256)

        clipped = Experiment(gain=20).sweep(radio="b210", snr_db=60, trials=2).run()
        self.assertEqual(clipped.rows[0].saturation_fraction, 1)
        self.assertEqual(clipped.trials[0].saturation_fraction, 1)
        self.assertEqual(clipped.to_dict()["trials"][0]["saturation_fraction"], 1)

        silent = Experiment(transmitter=lambda bits: np.zeros(bits.size))
        row = silent.sweep(snr_db=60, trials=1).run().rows[0]
        self.assertIsNone(row.evm)
        self.assertEqual(row.saturation_fraction, 0)

    def test_sweep_validation(self):
        for parameters in (
            {"trials": True}, {"channel": []}, {"radio": "unknown"}, {"snr_db": [float("nan")]},
        ):
            with self.subTest(parameters=parameters), self.assertRaises(ValueError):
                Experiment().sweep(**parameters)


if __name__ == "__main__":
    unittest.main()
