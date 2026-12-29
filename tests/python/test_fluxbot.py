"""Simulated assumptions only. No physical acceptance or runtime claims."""
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import engine_firmware, shared

EXAMPLE = ROOT / "examples/fluxbot-one-coupled.json"


def scenario(*, dropout=.65, block=True, fade=False, half=False):
    doc = shared.load(EXAMPLE)
    if not block:
        doc["events"].clear()
    if fade:
        doc["events"].append(dict(domain="radio", port="amplitude", at_ns=350_000_000,
                                  input=dict(value=0, unit="sqrt(mW)")))
    doc["domains"]["regulator"]["parameters"]["dropout"]["value"] = dropout
    if half:
        for model in doc["domains"].values():
            model["step_ns"] //= 2
        doc["domains"]["radio"]["parameters"]["rate"]["value"] *= 2
    return shared.seal(doc)


def traces(doc):
    output = shared.run(doc)
    rows = {}
    for r in output["results"]:
        if r["value"] is None or not r["simulated"] or "simulated assumption" not in r["source"]:
            raise AssertionError(r)
        rows.setdefault(r["domain"], {})[r["time_ns"]] = r["value"]
    return rows


def events(rows):
    def first(domain, predicate):
        return next(t for t, v in rows[domain].items() if t > 350_000_000 and predicate(v))
    return [
        next(t for t, v in rows["packets"].items() if v),
        next(t for t, v in rows["firmware"].items() if v),
        next(t for t, v in rows["firmware"].items() if v == 1),
        first("left_wheel", lambda x: x < .05),
        first("left_motor", lambda x: x > 1),
        first("battery", lambda x: x < 3.6),
        first("regulator", lambda x: x < 3),
        first("supervisor", bool),
        first("firmware", lambda x: not x),
        first("chassis", lambda x: abs(x) < .01),
    ]


class FluxBot(unittest.TestCase):
    def test_only_wheel_obstructed(self):
        doc = scenario()
        self.assertEqual([(e["domain"], e["port"]) for e in doc["events"]],
                         [("left_wheel", "blocked")])
        r = traces(doc)
        self.assertEqual(r, traces(doc))
        self.assertGreater(r["chassis"][350_000_000], .4)
        self.assertLess(r["left_motor"][350_000_000], .5)
        self.assertFalse(any(v for t, v in r["supervisor"].items() if t <= 350_000_000))
        self.assertTrue(all(v == 0 for t, v in r["firmware"].items() if t >= 400_000_000))
        self.assertLess(abs(r["right_wheel"][500_000_000]), .01)
        times = events(r)
        self.assertEqual(times, sorted(set(times)))
        refined = events(traces(scenario(half=True)))
        self.assertEqual(refined, sorted(set(refined)))
        for a, b in zip(times, refined, strict=True):
            self.assertLessEqual(abs(a - b) / a, .01)

    def test_adequate_and_unblocked_controls(self):
        for opts in (dict(dropout=.15), dict(block=False)):
            r = traces(scenario(**opts))
            self.assertFalse(any(r["supervisor"].values()))
            self.assertGreater(r["right_wheel"][500_000_000], .4)
            self.assertEqual(r["firmware"][500_000_000], 1)
            if "dropout" in opts:
                self.assertGreater(r["left_motor"][500_000_000], 1)
                self.assertLess(r["battery"][500_000_000], 3.6)

    def test_loss_of_rf_heartbeat(self):
        r = traces(scenario(block=False, fade=True))
        self.assertFalse(any(r["supervisor"].values()))
        self.assertGreater(r["firmware"][350_000_000], 0)
        self.assertEqual(r["firmware"][390_000_000], 0)
        self.assertLess(abs(r["chassis"][500_000_000]), .01)
        for trace in (r, traces(scenario(block=False, fade=True, half=True))):
            self.assertEqual(max(t for t, v in trace["packets"].items() if v), 335_000_000)
            self.assertEqual(next(t for t, v in trace["firmware"].items()
                                  if t > 350_000_000 and not v), 380_000_000)

    def test_motion_out_of_range(self):
        doc = scenario(block=False)
        doc["domains"]["packets"]["parameters"]["floor"]["value"] = .7
        r = traces(shared.seal(doc))
        self.assertEqual(set(r["radio"].values()), {1})
        self.assertFalse(any(r["supervisor"].values()))
        # Independently integrate radial displacement at each transmission.
        distance = 1.
        accepted = []
        speed = 0.
        for t, v in r["chassis"].items():
            distance += speed / 1000
            speed = v
            if t % 40_000_000 == 0 and distance <= (1 / .7) ** .5:
                accepted.append(t + 15_000_000)
        self.assertEqual([t for t, v in r["packets"].items() if v], accepted)
        self.assertGreater(r["firmware"][300_000_000], 0)
        self.assertEqual(r["firmware"][400_000_000], 0)
        self.assertLess(r["chassis"][500_000_000], .01)

    def test_pack_charge_heat_and_snapshot(self):
        pack = shared.engine("battery")
        pack.load(scenario()["domains"]["battery"])
        self.assertIsInstance(pack, engine_firmware.Battery)
        pack.apply("load", 1)
        self.assertAlmostEqual(pack.step(3_000_000_000), 4.199 - .34)
        self.assertAlmostEqual(pack.params["soc"], 1 - 3 / 3600)
        self.assertAlmostEqual(pack.params["temperature"], 25 + .34 * 3 / 100)
        state = pack.snapshot()
        next_voltage = pack.step(6_000_000_000)
        self.assertLess(pack.params["resistance"], .34)
        pack.restore(state)
        self.assertEqual(pack.step(6_000_000_000), next_voltage)

    def test_controller_consumes_each_heartbeat_once(self):
        controller = shared.engine("firmware")
        controller.load(scenario()["domains"]["firmware"])
        controller.apply("heartbeat", 1)
        for t in range(1, 45):
            self.assertGreater(controller.step(t * 1_000_000), 0)
        self.assertEqual(controller.step(45_000_000), 0)
        self.assertEqual(controller.fault, "watchdog")
        controller.apply("heartbeat", 1)
        self.assertEqual(controller.step(46_000_000), 0)
        controller.reset()
        controller.apply("heartbeat", 1)
        controller.apply("reset", 1)
        self.assertEqual(controller.step(1_000_000), 0)
        self.assertEqual(controller.fault, "brownout")
        self.assertIsNone(controller.armed_ns)
