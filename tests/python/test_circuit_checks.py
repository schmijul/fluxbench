"""Original seeded DC dividers. Expected values follow from Ohm's law."""
import random
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.circuit_checks import check_circuit, from_kicad
from fluxbench.kicad import parse_netlist


def part(ref, a, b, value):
    return dict(id=ref, a=a, b=b, value=value)


def cases():
    rng = random.Random(31030)
    for i in range(40):
        v = rng.choice([3.3, 5, 9, 12])
        r = rng.randrange(100, 5000)
        s = rng.randrange(100, 5000)
        current = v / (r+s)
        node = "Net-(R1-Pad2)"
        parts = [part("V1", "+V", "0", v), part("R1", "+V", node, r),
                 part("R2", node, "0", s)]
        model = dict(mode="op", parts=parts, probe=node)
        limits = dict(voltage_v=current*s*1.1, current_a=current*1.1,
                      power_w=current**2*s*1.1)
        pin = dict(net=node, level="high", vih_v=current*s*.9)
        args = dict(model=model, ratings={"R2": limits}, inputs={"U1.1": pin})
        yield args, []
        code = ("overvoltage", "overcurrent", "overpower", "wrong_level",
                "open_input", "missing_ground")[i % 6]
        ref = "R2"
        if code.startswith("over"):
            key = list(limits)[i % 6]
            limits[key] *= .7
        elif code == "missing_ground":
            ref = "0"
            parts[0]["b"] = parts[2]["b"] = "return"
        else:
            ref = "U1.1"
            if code == "open_input":
                pin["net"] = "unused"
            else:
                pin["vih_v"] = (v+current*s)/2
        yield args, [(code, ref)]


class Checks(unittest.TestCase):
    def test_seeded(self):
        for i, (args, expected) in enumerate(cases()):
            with self.subTest(case=i):
                report = check_circuit(**args)
                self.assertEqual([(f["code"], f["ref"]) for f in report["faults"]], expected)
                if not expected:
                    self.assertEqual(len(report["table"]), 3)
                    for key in args["ratings"]["R2"]:
                        self.assertAlmostEqual(report["table"]["R2"][key]["percent"], 100/1.1)

    def test_kicad(self):
        project = parse_netlist("""<export><components>
        <comp ref="J1"><value>USB</value></comp><comp ref="R1"><value>1k</value></comp>
        </components><nets><net name="+5V"><node ref="J1" pin="1"/><node ref="R1" pin="2"/></net>
        <net name="GND"><node ref="J1" pin="2"/><node ref="R1" pin="1"/></net>
        </nets></export>""")
        model = from_kicad(project, {"V1": ("J1","1","2",5), "R1": ("R1","1","2",1000)}, "GND")
        result = check_circuit(model, {"R1":{"power_w":.025}, "V1":{"current_a":.004}})
        self.assertEqual(result["table"]["R1"]["power_w"]["percent"], 100)
        self.assertEqual(result["table"]["V1"]["power_w"]["actual"], 0)
        self.assertEqual(result["faults"], [dict(code="overcurrent",ref="V1")])

    def test_open_via_cap_and_floating_return(self):
        model = dict(mode="op",probe="v",parts=[part("V1","v","0",5),
                     part("R1","x","y",100), part("C1","y","0",1e-6)])
        result = check_circuit(model, {}, inputs={"IN":{"net":"x"}}, grounds={"U1.GND":"y"})
        self.assertIn(dict(code="open_input", ref="IN"),result["faults"])
        self.assertIn(dict(code="missing_ground", ref="U1.GND"),result["faults"])
        self.assertIsNone(result["table"]["R1"]["voltage_v"]["actual"])

    def test_diode_and_capacitor(self):
        diode = dict(part("D1", "a", "0", 1e-14), emission=1, rs=1,
                     cjo=0, m=.5, tt=0, bv=50, ibv=.001)
        model = dict(mode="op", probe="a", parts=[part("I1", "0", "a", .001),
                     diode, part("C1", "0", "a", 1e-6)])
        result = check_circuit(model, {"D1":{"current_a":.0005}, "C1":{"voltage_v":.5}})
        self.assertAlmostEqual(result["table"]["D1"]["current_a"]["percent"], 200)
        self.assertEqual(result["table"]["C1"]["current_a"]["actual"], 0)
        self.assertEqual(result["faults"], [dict(code="overcurrent",ref="D1"),
                                            dict(code="overvoltage",ref="C1")])

    def test_unreferenced_supply(self):
        model = dict(mode="op", probe="a", parts=[part("V1", "a", "b", 5),
                     part("R1", "a", "b", 10), part("R2", "c", "0", 10)])
        report = check_circuit(model, {})
        self.assertFalse(report["solved"])
        self.assertEqual(report["faults"], [dict(code="missing_ground",ref="V1")])

    def test_low_and_invalid(self):
        model = dict(mode="op",probe="v",parts=[part("V1","v","0",.9)])
        result = check_circuit(model, {}, inputs={"IN":dict(net="v",level="low",vil_v=.8)})
        self.assertEqual(result["faults"], [dict(code="wrong_level",ref="IN")])
        for bad in [{"X":{}},{"V1":{"power_w":0}},{"V1":{"current_a":float("nan")}}]:
            with self.assertRaises(ValueError):
                check_circuit(model,bad)


if __name__ == "__main__":
    unittest.main()
