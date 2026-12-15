import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from test_breadboard_api import ROOT
from fluxbench import FluxBenchError, run_digital_project


class DigitalApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        code = ("import { serializeProject } from './dist/project/codec.js';"
                "import { createButtonLedExample } from './dist/examples/button-led.js';"
                "console.log(serializeProject(createButtonLedExample()));")
        result = subprocess.run(["node", "--input-type=module", "-e", code],
                                cwd=ROOT, capture_output=True, text=True, check=True)
        cls.project = json.loads(result.stdout)

    def test_real_project_object_and_file_low_high_low(self):
        steps = [{"advanceMs": 40, "buttons": {"button-led-button": False}},
                 {"advanceMs": 40, "buttons": {"button-led-button": True}},
                 {"advanceMs": 40, "buttons": {"button-led-button": False}}]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "button.fluxbench.json"
            path.write_text(json.dumps(self.project))
            for source in (self.project, path):
                with self.subTest(source=type(source).__name__):
                    result = run_digital_project(source, steps)
                    self.assertEqual(result["schemaVersion"], 1)
                    self.assertEqual([x["timeMs"] for x in result["states"]], [40, 80, 120])
                    self.assertEqual([bool(x["outputs"]["button-led-uno"]["13"]) for x in result["states"]],
                                     [False, True, False])
                    self.assertEqual([x["active"]["button-led-led"] for x in result["states"]],
                                     [False, True, False])

    def test_conflict_and_mode_release_are_independent_of_wire_order(self):
        project = {
            "format": "fluxbench", "version": 1, "name": "GPIO contention",
            "parts": [{"id": id, "type": kind, "x": i * 100, "y": 0, "props": {}}
                      for i, (id, kind) in enumerate((("high", "arduino"), ("low", "arduino"), ("led", "led")))],
            "scripts": {
                "high": ("void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); delay(10); "
                         "pinMode(13, INPUT); delay(5); pinMode(13, OUTPUT); } void loop() { delay(100); }"),
                "low": ("void setup() { pinMode(13, OUTPUT); delay(5); pinMode(13, INPUT); } "
                        "void loop() { delay(100); }"),
            },
        }
        wires = [
            {"id": f"{id}-{pin}", "from": [id, pin], "to": ["led", target]}
            for id in ("high", "low") for pin, target in (("D13", "A"), ("GND", "K"))
        ]
        observations = []
        for order in (wires, wires[::-1]):
            states = run_digital_project(dict(project, wires=order),
                                         [{"advanceMs": ms} for ms in (0, 5, 5, 5)])["states"]
            self.assertEqual([x["timeMs"] for x in states], [0, 5, 10, 15])
            self.assertEqual([x["active"]["led"] for x in states], [False, True, False, True])
            self.assertEqual([x["outputs"]["high"].get("13") for x in states], [1, 1, None, 1])
            self.assertEqual([x["outputs"]["low"].get("13") for x in states], [0, None, None, None])
            self.assertRegex(" ".join(states[0]["warnings"]), "anode has conflicting drives")
            self.assertTrue(all(not x["warnings"] for x in states[1:]))
            observations.append(states)
        self.assertEqual(*observations)

    def test_python_authored_round_trip_example(self):
        script = ROOT / "examples" / "python" / "arduino_round_trip.py"
        env = dict(os.environ, PYTHONPATH=str(ROOT / "python"))

        def call(action, path, *, check=True):
            return subprocess.run([sys.executable, str(script), action, str(path)],
                                  check=check, env=env, capture_output=True, text=True,
                                  timeout=15)

        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "python-bench.fluxbench.json"
            call("make", path)
            original = path.read_bytes()
            self.assertNotEqual(call("make", path, check=False).returncode, 0)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(call("probe", path).stdout.splitlines(), [
                "1: D13 LOW, LED off", "2: D13 HIGH, LED off", "3: D13 LOW, LED off",
            ])
            project = json.loads(original)
            project["wires"].append({"id": "return", "from": ["uno", "GND"], "to": ["led", "K"]})
            repaired = Path(temp) / "repaired.fluxbench.json"
            repaired.write_text(json.dumps(project))
            self.assertEqual(call("probe", repaired).stdout.splitlines(), [
                "1: D13 LOW, LED off", "2: D13 HIGH, LED on", "3: D13 LOW, LED off",
            ])

    def test_sensor_updates_drive_wired_sketch_and_return_serial(self):
        path = ROOT / "dist/examples/sensor-lab.fluxbench.json"
        steps = [{"advanceMs": 50},
                 {"advanceMs": 50, "sensors": {"temp": {"temperatureC": 40}}},
                 {"advanceMs": 50},
                 {"advanceMs": 50, "sensors": {"temp": {"temperatureC": 22}}}]
        result = run_digital_project(path, steps)
        states = result["states"]
        self.assertEqual([state["timeMs"] for state in states], [50, 100, 150, 200])
        self.assertEqual([state["active"]["led"] for state in states], [False, True, True, False])
        self.assertEqual([state["active"]["alarm"] for state in states], [False, True, True, False])
        self.assertTrue(all("temp" in state["sensors"] for state in states))
        off, on, persistent, reset = [int(state["serial"]["uno"][-1]) for state in states]
        self.assertLess(off, on)
        self.assertEqual((on, off), (persistent, reset))
        with self.assertRaisesRegex(FluxBenchError, 'Step 0: sensor "temp"'):
            run_digital_project(path, [{"advanceMs": 0, "sensors": {"temp": {"temperatureC": "40"}}}])

    def test_limits_and_invalid_request(self):
        with self.assertRaises(ValueError): run_digital_project({}, "bad")
        with self.assertRaises(ValueError): run_digital_project({}, [{}] * 129)
        with self.assertRaises(ValueError): run_digital_project({"x": "a" * 5_000_001}, [])
        with self.assertRaises(ValueError): run_digital_project("/not/here", [])
        with self.assertRaises(ValueError): run_digital_project({}, [], timeout=0)
        with self.assertRaises(FluxBenchError): run_digital_project(self.project, [], node="no-such-node")
        with self.assertRaises(FluxBenchError): run_digital_project(self.project, [{"advanceMs": -1}])
        with self.assertRaises(FluxBenchError): run_digital_project(self.project, [{"advanceMs": 40, "buttons":{"missing":True}}])


if __name__ == "__main__":
    unittest.main()
