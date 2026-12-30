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


def events(rows, jam=350_000_000):
    def first(domain, predicate):
        return next(t for t, v in rows[domain].items() if t > jam and predicate(v))
    reset_on = first("supervisor", bool)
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
        next(t for t, v in rows["supervisor"].items() if t > reset_on and not v),
        first("chassis", lambda x: abs(x) < .01),
    ]


class FluxBot(unittest.TestCase):
    def assert_order(self, times):
        # The winding-current and pack-voltage edges must now coincide.
        self.assertEqual(times[4], times[5])
        self.assertEqual(times[:5]+times[6:], sorted(set(times)))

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
        self.assert_order(times)
        refined = events(traces(scenario(half=True)))
        self.assert_order(refined)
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
            distance += speed * doc["domains"]["chassis"]["step_ns"] / 1e9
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

    def test_all_edges_early_and_default(self):
        def transitions(rows):
            checks = dict(supervisor=bool, packets=bool, firmware=bool,
                          battery=lambda x: x < 3.6, regulator=lambda x: x < 3,
                          left_motor=lambda x: x > 1, left_wheel=lambda x: x >= .05,
                          chassis=lambda x: abs(x) >= .01)
            edges = []
            for name, check in checks.items():
                previous = False
                for t, v in rows[name].items():
                    if check(v) != previous:
                        previous = check(v)
                        edges.append((name, previous, t))
            return edges

        for jam_ms in (350, 250, 205, 0):
            with self.subTest(jam_ms=jam_ms):
                pair = []
                for half in (False, True):
                    doc = scenario(half=half)
                    doc["events"][0]["at_ns"] = jam_ms * 1_000_000
                    r = traces(doc)
                    if jam_ms:
                        times = events(r, jam_ms * 1_000_000)
                        self.assert_order(times)
                    self.assertTrue(any(r["supervisor"].values()))
                    self.assertFalse(r["supervisor"][500_000_000])
                    self.assertEqual(r["firmware"][500_000_000], 0)
                    pair.append(transitions(r))
                for (domain, level, a), (other, state, b) in zip(*pair, strict=True):
                    self.assertEqual((domain, level), (other, state))
                    self.assertLessEqual(abs(a - b) / a, .01, (domain, level, a, b))

    def test_pack_exact_depletion_and_replay(self):
        pack = shared.engine("battery")
        pack.load(scenario()["domains"]["battery"])
        pack.apply("load", 1)
        for i in range(1, 10):
            self.assertGreater(pack.step(i * 360 * 10**9), 0)
        state = pack.snapshot()
        for _ in range(2):
            pack.restore(state)
            self.assertEqual(pack.step(3600 * 10**9), 0)
            self.assertEqual(pack.params["soc"], 0)
            pack.apply("load", 0)
            self.assertEqual(pack.step(3601 * 10**9), 0)

    def test_joule_heat_only_while_connected(self):
        doc = scenario()
        params = doc["domains"]["battery"]["parameters"]
        params["capacity"]["value"] = .001
        params["coefficient"]["value"] = 0
        pack = shared.engine("battery")
        pack.load(shared.seal(doc)["domains"]["battery"])
        pack.apply("load", 2)
        self.assertAlmostEqual(pack.step(900_000_000), 2.92)
        state = pack.snapshot()
        for end in (1_800_000_000, 2_700_000_000):
            with self.subTest(end=end):
                pack.restore(state)
                self.assertEqual(pack.step(end), 0)
                self.assertEqual(pack.params["soc"], 0)
                self.assertAlmostEqual(pack.params["temperature"], 25.02448)
                self.assertEqual(pack.step(3_600_000_000), 0)
                self.assertAlmostEqual(pack.params["temperature"], 25.02448)
        params["soc"]["value"] = 0
        pack.load(shared.seal(doc)["domains"]["battery"])
        pack.apply("load", 2)
        self.assertEqual(pack.step(1_000_000_000), 0)
        self.assertEqual(pack.params["temperature"], 25)
