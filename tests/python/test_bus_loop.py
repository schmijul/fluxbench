"""Simulated bench. Kirchhoff references computed without a FluxBench model."""
import unittest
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

    def test_constant_speed_reference(self):
        for d in (.42,.45,.50,.54,.60,.65):
            with self.subTest(dropout=d):
                doc = bench(d)
                doc["connections"] = [c for c in doc["connections"] if c["to"] != "right_motor.speed"]
                doc["domains"]["right_motor"]["parameters"]["speed"]["value"] = FREE
                r = traces(shared.seal(doc))
                self.assertAlmostEqual(min(r["battery"].values()), JAM, delta=.010)
                self.assertEqual(any(r["supervisor"].values()),d>=.60)

    def test_free_wheel_slows(self):
        r = traces(bench(.38))
        self.assertAlmostEqual(r["battery"][500000000], STEADY, delta=.002)
        self.assertAlmostEqual(r["right_wheel"][500000000], 3*STEADY/10.6, delta=.002)

    def test_no_operating_point(self):
        doc = scenario()
        doc["duration_ns"] = 1000000
        doc["events"].clear()
        doc["domains"]["bridge"]["parameters"]["idle"]["value"] = 20
        report = shared.run(shared.seal(doc))
        for domain in ("battery","bridge","left_motor","right_motor"):
            rows = [r for r in report["results"] if r["domain"] == domain]
            self.assertTrue(rows)
            for row in rows:
                self.assertEqual(row["status"],"not checked")
                self.assertIsNone(row["value"])
                self.assertIn("converge",row["reason"])

    def test_archived_v3(self):
        doc = bench(.65)
        doc["format"] = shared.V3
        r = traces(shared.seal(doc))
        self.assertAlmostEqual(min(r["battery"].values()),3.40440468,places=7)
        from test_fluxbot import events
        times = events(r)
        self.assertEqual(times, sorted(set(times)))
