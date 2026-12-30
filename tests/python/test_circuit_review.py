"""Independent D2 pairs 41–50. All circuits are original synthetic examples."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

from fluxbench.circuit_checks import check_circuit


def p(ref, a, b, value):
    return dict(id=ref, a=a, b=b, value=value)


def trials(bad):
    # A capacitor spanning opposite rails sees the full rail separation.
    yield "overvoltage", "C1", [
        p("V1", "+", "0", 5), p("V2", "-", "0", -6 if bad else -5),
        p("C1", "-", "+", 1e-6)], {"C1": dict(voltage_v=10)}, {}, (11 if bad else 10)

    # Parallel loads draw 10 mA apiece from one supply.
    yield "overcurrent", "V1", [
        p("V1", "rail", "0", 5), p("R1", "rail", "0", 500),
        p("R2", "0", "rail", 500 if bad else 1000)], {
            "V1": dict(current_a=.016)}, {}, (.020 if bad else .015)

    # A lower voltage source absorbs the current through a 10 ohm ballast.
    yield "overpower", "V2", [
        p("V1", "bus", "0", 8 if bad else 6), p("R1", "bus", "bat", 10),
        p("V2", "bat", "0", 5)], {"V2": dict(power_w=1)}, {}, (1.5 if bad else .5)

    # Two mA into a shunt produces 0.8 V or 0.82 V.
    yield "wrong_level", "EN", [
        p("I1", "0", "en", .002), p("R1", "en", "0", 410 if bad else 400)], {}, {
            "inputs": {"EN": dict(net="en", level="low", vil_v=.8)}}, None

    # Removing a bleed resistor leaves only a DC blocking capacitor.
    yield "open_input", "CLK", [
        p("V1", "drive", "0", 3), p("C1", "drive", "clk", 1e-9)] + (
            [] if bad else [p("R1", "clk", "0", 10000)]), {}, {
                "inputs": {"CLK": dict(net="clk")}}, None

    # A live rail is not the ground pin's required reference.
    yield "missing_ground", "IC.GND", [p("V1", "v", "0", 3.3)], {}, {
        "grounds": {"IC.GND": "v" if bad else "0"}}, None

    # A reversed resistor on a negative supply dissipates V squared / R.
    yield "overpower", "R1", [
        p("V1", "neg", "0", -12), p("R1", "0", "neg", 360 if bad else 720)], {
            "R1": dict(power_w=.25)}, {}, (.4 if bad else .2)

    # KCL forces the full current through the sole diode branch.
    diode = dict(p("D1", "a", "0", 1e-14), emission=1, rs=2,
                 cjo=0, m=.5, tt=0, bv=50, ibv=.001)
    yield "overcurrent", "D1", [
        p("I1", "0", "a", .006 if bad else .004), diode], {
            "D1": dict(current_a=.005)}, {}, (.006 if bad else .004)

    # A sinking load drops 1 or 2 V across the pull-up.
    yield "wrong_level", "CS", [
        p("V1", "v", "0", 3.3), p("R1", "v", "cs", 1000),
        p("I1", "cs", "0", .002 if bad else .001)], {}, {
            "inputs": {"CS": dict(net="cs", level="high", vih_v=2)}}, None

    # Capacitive coupling between two supplies leaves one return floating.
    ret = "ret" if bad else "0"
    yield "missing_ground", "V2", [
        p("V1", "x", "0", 5), p("V2", "y", ret, 3.3),
        p("C1", "x", "y", 1e-6), p("R1", "y", ret, 100)], {}, {}, None


class Review(unittest.TestCase):
    def test_pairs(self):
        for bad in (False, True):
            for i, (code, ref, parts, ratings, kwargs, actual) in enumerate(trials(bad), 41):
                with self.subTest(case=i, fault=bad):
                    model = dict(mode="op", parts=parts, probe=parts[0]["b"]
                                 if parts[0]["a"] == "0" else parts[0]["a"])
                    report = check_circuit(model, ratings, **kwargs)
                    self.assertEqual(report["faults"], [dict(code=code, ref=ref)] if bad else [])
                    self.assertEqual(set(report["table"]), {part["id"] for part in parts})
                    if not bad:
                        self.assertTrue(report["solved"])
                    if actual is not None:
                        key, limit = next(iter(ratings[ref].items()))
                        self.assertAlmostEqual(report["table"][ref][key]["percent"],
                                               100 * actual / limit, places=5)


if __name__ == "__main__":
    unittest.main()
