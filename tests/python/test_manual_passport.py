"""January protocol, independent SPICE and injected synthetic errors."""
import unittest
import sys
from pathlib import Path
from contextlib import redirect_stdout
import io
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import passport as p
from fluxbench.passport.__main__ import report
from test_diode import direct


class Manual(unittest.TestCase):
    def test_temperature_and_current(self):
        for temp, factor in [(18,.9), (23.7,1.076), (28,1.1)]:
            run = p.synthetic()
            self.assertEqual(len(run["points"]), 12)
            run["temperature_C"] = temp
            for row in run["points"]:
                amps = factor * row["target_A"]
                row["supply_V"] = amps * row["series_ohm"] + max(row["raw_V"]) + .05
                row["raw_A"] = [amps + v/run["input_ohm"] for v in row["raw_V"]]
            for row in p.analyze(run)["points"]:
                # Independent voltage drive and search for the required current.
                current = row["diode_A"]
                v = row["predicted_V"]
                solved = direct(temp, current*1000+v, "op\nlet result=v(out)\nprint result")[0]
                self.assertAlmostEqual(v, solved, delta=.0001)
        for temp in (17.99,28.01):
            with self.assertRaises(ValueError):
                p.analyze(dict(run, temperature_C=temp))
        run["points"][0]["raw_A"][0] *= 1.01
        with self.assertRaises(ValueError):
            p.analyze(run)

    def test_verdict(self):
        for offset, alternating in [(0,False),(.1,False),(.1,True)]:
            run = p.synthetic()
            for i, row in enumerate(run["points"]):
                delta = offset * (-1 if alternating and i%2 else 1)
                row["raw_V"] = [v+delta for v in row["raw_V"]]
            result = p.analyze(run)
            output = io.StringIO()
            with redirect_stdout(output):
                report(result)
            expected = "failed" if offset else "passed"
            self.assertEqual(result["verdict"],expected)
            self.assertIn(expected,output.getvalue())

    def test_protection(self):
        run = p.synthetic()
        for row in run["points"]:
            r = 10000 if row["target_A"] <= .001 else 1000
            self.assertEqual(row["series_ohm"], r)
            self.assertLessEqual(row["supply_V"],12)
            self.assertLess(12**2/(.99*r), .25)
        for field,value in [("supply_V",12.1),("series_ohm",330),("limit_A",.006)]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                bad = p.synthetic()
                bad["points"][0][field] = value
                p.analyze(bad)

    def test_inclusive_decimal_boundary(self):
        for delta in (.04,-.04,.040001,-.040001):
            run = p.synthetic()
            for row, prediction in zip(run["points"],p.verify()["points"]):
                v = round(prediction["grid_V"][9][1]+delta, 8)
                row["raw_V"] = [v]*3
                row["raw_A"] = [row["target_A"]+v/run["input_ohm"]]*3
            expected = "passed" if abs(delta)==.04 else "failed"
            self.assertEqual(p.analyze(run)["verdict"],expected)

    def test_fractional_ambient_boundary(self):
        from decimal import Decimal
        for sign in (-1,1):
            run = p.synthetic()
            run["temperature_C"] = 27.5
            for row, prediction in zip(run["points"],p.verify()["points"]):
                a,b = [Decimal(str(v[1])) for v in prediction["grid_V"][-2:]]
                v = float((a+b)/2 + sign*Decimal(".04"))
                row["raw_V"] = [v]*3
                row["raw_A"] = [row["target_A"]+v/run["input_ohm"]]*3
            self.assertEqual(p.analyze(run)["verdict"],"passed")
