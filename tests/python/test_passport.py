"""A2. Offline 1N4148 passport."""
import hashlib
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.passport import legacy as passport


class Passport(unittest.TestCase):
    def test_freeze(self):
        frozen = passport.verify()
        self.assertEqual(frozen, passport.predict())
        self.assertEqual(hashlib.sha256(passport.FILE.read_bytes()).hexdigest(), passport.DIGEST)
        points = frozen["points"]
        self.assertGreaterEqual(len(set(p["target_A"] for p in points)), 20)
        self.assertTrue(all(.35 < p["V"] < .8 and p["u_V"] > 0 for p in points))
        self.assertEqual(frozen["trust"], "V2")

    def test_blind(self):
        run = passport.synthetic()
        for key, value in (("freeze_sha256", None), ("freeze_sha256", "0"*64),
                           ("started_utc", "2026-01-01T00:00:00Z")):
            with self.assertRaises(ValueError):
                passport.analyze(dict(run, **{key: value}))

    def test_split(self):
        run = passport.synthetic()
        result = passport.analyze(run)
        self.assertEqual(result["origin"], "synthetic")
        self.assertTrue(result["held_out"])
        self.assertFalse(set(result["train"]) & set(result["held_out"]))
        run["points"][result["held_out"][0]]["raw_V"][0] += .01
        changed = passport.analyze(run)
        self.assertEqual(result["fit"], changed["fit"])
        self.assertNotEqual(result["validation_rmse_V"], changed["validation_rmse_V"])
        self.assertEqual(passport.evaluate(result, .001, 27)["trust"], "V2")
        self.assertEqual(passport.evaluate(result, .01, 27)["trust"], "V0")

    def test_shutdown(self):
        for fault in ("nan", "0.91", "1.5", "-0.1"):
            bench = passport.MockBench()
            bench.voltmeter.query = lambda command: fault
            with self.assertRaises(ValueError):
                passport.acquire(bench)
            self.assertEqual(bench.supply.commands[-1], "OUTP OFF")
        bench = passport.MockBench()
        def fail(command):
            raise TimeoutError
        bench.ammeter.query = fail
        with self.assertRaises(TimeoutError):
            passport.acquire(bench)
        self.assertEqual(bench.supply.commands[-1], "OUTP OFF")

    def test_limits(self):
        for current, voltage in ((.005, 2.5), (.002, 2.6), (.002, float("nan")), (-1, 2)):
            bench = passport.MockBench()
            with self.assertRaises(ValueError):
                passport.set_output(bench, current, voltage)
            self.assertNotIn("OUTP ON", bench.supply.commands)

    def test_bad_input(self):
        from unittest.mock import patch
        run = passport.synthetic()
        with patch.object(passport.FILE.__class__, "read_bytes", return_value=b"{}"):
            with self.assertRaises(ValueError):
                passport.analyze(run)
        for key in ("setup", "photo", "temperature_C", "instruments", "origin"):
            with self.assertRaises(ValueError):
                passport.analyze({k: v for k, v in run.items() if k != key})
        with self.assertRaises(ValueError):
            passport.analyze(dict(run, origin="measurement"))
        run["points"].reverse()
        with self.assertRaises(ValueError):
            passport.analyze(run)

    def test_numeric(self):
        import math
        run = passport.synthetic()
        result = passport.analyze(run)
        self.assertEqual(len(result["held_out"]), 6)
        self.assertAlmostEqual(result["fit"]["slope_V"], .046, delta=.0001)
        p = result["points"][0]
        self.assertAlmostEqual(p["diode_A"], .0001, delta=1e-10)
        self.assertAlmostEqual(p["u_V"], math.sqrt((.001**2+.0005**2+.0001138**2)/3),
                               delta=1e-7)
        self.assertEqual(result["trust"], "V2")
        self.assertIsNone(passport.evaluate(result, .001, 28)["fit_V"])
        self.assertLess(result["validation_rmse_V"], .001)
        example = Path(__file__).resolve().parents[2] / "docs/lab/synthetic.json"
        self.assertEqual(json.loads(example.read_bytes()), run)

    def test_scpi(self):
        bench = passport.MockBench()
        passport.acquire(bench)
        self.assertEqual(bench.supply.commands.count("OUTP ON"), 24)
        self.assertEqual(bench.ammeter.commands.count("READ?"), 72)
        self.assertEqual(bench.voltmeter.commands.count("READ?"), 72)
        self.assertEqual(bench.delays, [2, 10] * 24)
        self.assertEqual(bench.supply.commands[-1], "OUTP OFF")
