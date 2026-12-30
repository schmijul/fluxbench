"""Simulated bench. Kirchhoff references computed without a FluxBench model."""
import unittest
from unittest.mock import patch
from test_fluxbot import scenario, shared, traces


def bench(dropout, us=200, duration=500):
    doc = scenario(dropout=dropout)
    doc["duration_ns"] = duration*10**6
    for model in doc["domains"].values():
        model["step_ns"] = us*1000
    return shared.seal(doc)


# Free wheel at steady speed before the obstruction. k=3, drag=0.8,
# Rmotor=2, Rpack=.34, idle=.05 A. Both branches conduct at full duty.
FREE = 3*(4.2-.34*.05)/(9+2*.8+2*.34*.8)
JAM = (4.2-.34*.05+.34*3*FREE/2)/(1+.34)
STEADY = (4.2-.34*.05)/(1+.34*(.5+.8/10.6))


class BusLoop(unittest.TestCase):
    def test_jam(self):
        for step in (200,100,50,20):
            with self.subTest(us=step):
                r = traces(bench(.65, step, 353))
                self.assertAlmostEqual(min(r["battery"].values()), JAM, delta=.010)
                self.assertAlmostEqual(max(r["left_motor"].values()), JAM/2, delta=.010)
                self.assertTrue(any(r["supervisor"].values()))

    def test_dropout(self):
        for dropout in (.42,.45,.50,.54,.60,.65):
            with self.subTest(dropout=dropout):
                r = traces(bench(dropout))
                self.assertEqual(any(r["supervisor"].values()), dropout >= .60)
