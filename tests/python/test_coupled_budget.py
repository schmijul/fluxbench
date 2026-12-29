"""Bound the resolution used for closed-loop convergence checks."""
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import shared


class StepBudget(unittest.TestCase):
    def test_refined_coupled_v3(self):
        p = shared.load(ROOT / "examples/rc-radio.json")
        for model in p["domains"].values():
            model["step_ns"] = 100_000
        p["duration_ns"] = 500_000_000
        with self.assertRaisesRegex(ValueError, "Step budget"):
            shared.seal(p)
        p["format"] = shared.FORMAT
        shared.seal(p)
        p["duration_ns"] += 1
        with self.assertRaisesRegex(ValueError, "Step budget"):
            shared.seal(p)
        p["duration_ns"] -= 1
        p["connections"] = []
        with self.assertRaisesRegex(ValueError, "Step budget"):
            shared.seal(p)
