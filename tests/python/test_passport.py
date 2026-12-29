"""A2. Offline 1N4148 passport."""
import hashlib
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import passport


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
