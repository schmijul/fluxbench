"""Receive-only checks with synthetic frames and a scripted SCPI meter."""
from dataclasses import replace
import json
import math
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import Recording, run_ofdm, compare_hardware
from fluxbench.calibration import fit_level, level_dbfs
from fluxbench.instruments import capture_profile


def capture(level):
    value = 10 ** (level / 20)
    return Recording([value, value * 1j], 20e6, 915e6, 10, "synthetic")


SETUP = dict(serial="001", reference="Test meter", reference_standard_db=.2, max_residual_db=.25)
POINTS = [(capture(-30), -50.1), (capture(-20), -40), (capture(-10), -29.9)]
PROFILE = dict(radio_id="B200mini", serial="001", setup="Synthetic frames", repeats=2,
               evm_standard_pct=.2)
CONFIG = dict(channel="ideal", fft=128, cp=16, seed=7, symbols=4)


class CalibrationTest(unittest.TestCase):
    def test_level_and_uncertainty(self):
        fit = fit_level(POINTS, **SETUP)
        self.assertAlmostEqual(fit.offset_db, -20)
        self.assertAlmostEqual(fit.scatter_db, .1)
        self.assertAlmostEqual(fit.worst_residual_db, .1)
        result = fit.apply(capture(-18), serial="001")
        self.assertAlmostEqual(result["inputDbm"], -38)
        self.assertAlmostEqual(result["expandedDb"], 2 * math.hypot(.2, .1 * math.sqrt(4/3)))
        self.assertEqual(result["coverageFactor"], 2)

    def test_level_rejects_bad_data(self):
        for samples in ([], [0j], [complex(math.nan, 0)], [1j], [-1], [float("inf")]):
            with self.assertRaises(ValueError):
                level_dbfs(samples)
        for points in (POINTS[:2], POINTS[:1]*3, POINTS+[(capture(-20), -45)],
                       POINTS+[(replace(capture(-20), gain=5), -40)]):
            with self.assertRaises(ValueError):
                fit_level(points, **SETUP)
        for settings in (dict(serial=""), dict(reference_standard_db=-1), dict(max_residual_db=math.nan)):
            with self.assertRaises(ValueError):
                fit_level(POINTS, **{**SETUP, **settings})

    def test_no_extrapolation_or_mismatched_metadata(self):
        fit = fit_level(POINTS, **SETUP)
        recording = capture(-15)
        with self.assertRaises(ValueError):
            fit.apply(recording, serial="002")
        for changed in (capture(-40), capture(-5), replace(recording, rate=1e6),
                        replace(recording, frequency=920e6), replace(recording, gain=12),
                        replace(recording, backend="another")):
            with self.assertRaises(ValueError):
                fit.apply(changed, serial="001")

    def test_repeated_profile_to_js_comparison(self):
        frame = run_ofdm(CONFIG, traces=True)["tx"]
        captures = iter(replace(capture(-20), samples=[scale * z for z in frame]) for scale in (.4, .41))
        meter = Mock()
        meter.query.side_effect = ["Synthetic", "-40", "Synthetic", "-39.8"]
        evidence = capture_profile(CONFIG, lambda: next(captures),
                                   calibration=fit_level(POINTS, **SETUP), meter=meter, **PROFILE)
        self.assertEqual(evidence["frames"][0]["meter"]["reading"], -40)
        self.assertAlmostEqual(evidence["frames"][0]["power"]["inputDbm"], -40, delta=1)
        self.assertEqual(evidence["frames"][1]["errors"], 0)
        radio = dict(id="B200mini", name="Test radio", evidence=json.loads(json.dumps(evidence)))
        result = compare_hardware(dict(evmPct=1, ber=.01), [radio])[0]
        self.assertEqual(result["status"], "pass")
        self.assertGreater(result["evidence"]["ber"], 0)
        self.assertAlmostEqual(result["evidence"]["expanded"], .4, places=5)
        self.assertEqual(compare_hardware(dict(evmPct=.3), [radio])[0]["status"], "fail")
        self.assertEqual(compare_hardware(dict(ber=0), [radio])[0]["status"], "fail")

    def test_reject_replays_and_changed_setup(self):
        recording = replace(capture(-20), samples=run_ofdm(CONFIG, traces=True)["tx"])
        with self.assertRaisesRegex(ValueError, "Repeated capture"):
            capture_profile(CONFIG, lambda: recording, **PROFILE)
        captures = iter([recording, replace(recording, gain=20)])
        with self.assertRaisesRegex(ValueError, "settings changed"):
            capture_profile(CONFIG, lambda: next(captures), **PROFILE)
        for values in (dict(repeats=1), dict(repeats=65), dict(evm_standard_pct=-1), dict(serial="")):
            with self.assertRaises(ValueError):
                capture_profile(CONFIG, lambda: recording, **{**PROFILE, **values})
