import json
from pathlib import Path
import subprocess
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
