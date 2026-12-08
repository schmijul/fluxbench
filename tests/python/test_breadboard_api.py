import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import FluxBenchError, run_breadboard


class BreadboardApiTest(unittest.TestCase):
    def test_roundtrip_real_shared_runtime(self):
        actions = [
            {"action": "read"},
            {"action": "press", "pressed": True},
            {"action": "move_ground", "hole": "GND10"},
            {"action": "move_ground", "hole": "GND5"},
            {"action": "press", "pressed": False},
        ]
        states = run_breadboard(actions)
        self.assertEqual([(x["d13"], x["led"], x["groundConnected"]) for x in states], [
            ("LOW", False, True), ("HIGH", True, True), ("HIGH", False, False),
            ("HIGH", True, True), ("LOW", False, True),
        ])
        self.assertTrue(all(x["schemaVersion"] == 1 for x in states))
        self.assertEqual(run_breadboard([{"action":"read"}])[0]["d13"], "LOW")

    def test_import_from_an_unrelated_working_directory(self):
        code = ("from fluxbench import run_breadboard; "
                "s=run_breadboard([{'action':'press','pressed':True}]); "
                "assert s[0]['led'] and s[0]['d13']=='HIGH'")
        env = dict(os.environ, PYTHONPATH=str(ROOT / "python"))
        with tempfile.TemporaryDirectory() as work:
            result = subprocess.run([sys.executable, "-c", code], cwd=work, env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_action_and_hole_do_not_execute(self):
        for action in ({"action":"press","pressed":"true"},
                       {"action":"move_ground","hole":"GND99"},
                       {"action":"press","pressed":True,"code":"bad"},
                       {"action":"read","extra":True}):
            with self.subTest(action=action), self.assertRaises(FluxBenchError):
                run_breadboard([action])

    def test_local_limits_and_dependency_errors(self):
        with self.assertRaises(ValueError): run_breadboard("read")
        with self.assertRaises(ValueError): run_breadboard([{"action":"read"}]*257)
        with self.assertRaises(ValueError): run_breadboard([{"action":"read","padding":"a"*65536}])
        with self.assertRaises(ValueError): run_breadboard([{"action":"read"}], timeout=0)
        with self.assertRaises(FluxBenchError): run_breadboard([], repo_root="/missing/fluxbench")
        with self.assertRaises(FluxBenchError): run_breadboard([], node="definitely-not-a-node-binary")
        with mock.patch("fluxbench.subprocess.run", side_effect=subprocess.TimeoutExpired("node", 1)):
            with self.assertRaises(FluxBenchError): run_breadboard([], timeout=1)

    def test_bridge_rejects_bad_json(self):
        result = subprocess.run(["node", str(ROOT / "cli/breadboard-json.mjs")], input="{oops",
                                capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("error", json.loads(result.stderr))


if __name__ == "__main__":
    unittest.main()
