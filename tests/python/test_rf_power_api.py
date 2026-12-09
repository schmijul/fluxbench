import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from test_breadboard_api import ROOT
from fluxbench import FluxBenchError, run_rf_power_project


WIRED = ROOT / "dist/examples/rf-probe.fluxbench.json"
AIR_PATH = ROOT / "dist/examples/free-space-link.fluxbench.json"


class RfPowerApiTest(unittest.TestCase):
    def test_existing_wired_project_by_path_and_dict(self):
        project = json.loads(WIRED.read_text(encoding="utf-8"))
        result = run_rf_power_project(WIRED)
        self.assertEqual(result, run_rf_power_project(project))
        self.assertEqual(result["received"], {"tx": None, "rx": -18})
        self.assertEqual(result["filterInputs"], {"bpf": -22})
        self.assertEqual(result["rfAirPaths"], {})
        self.assertEqual(result["rfWireSignals"]["after-amp"], {"launchDbm": -14, "lossDb": 4})

    def test_exported_directional_link_power_changes_with_geometry_and_feeder_loss(self):
        result = run_rf_power_project(AIR_PATH)
        self.assertEqual(result["schemaVersion"], 1)
        self.assertEqual(result["warnings"], [])
        self.assertIsNone(result["received"]["tx"])
        self.assertAlmostEqual(result["received"]["rx"], -52.676, places=3)
        path = result["rfAirPaths"]["air"]
        self.assertEqual(path["distanceM"], 10)
        self.assertEqual(path["frequencyHz"], 915_000_000)
        self.assertEqual((path["txGainDbi"], path["rxGainDbi"]), (8, 8))
        self.assertAlmostEqual(path["freeSpaceLossDb"], 51.676, places=3)
        self.assertEqual(path["inputDbm"], -16)
        self.assertAlmostEqual(path["outputDbm"], -51.676, places=3)
        self.assertEqual(result["rfWireSignals"]["feed-rx"]["lossDb"], 1)

        edited = json.loads(AIR_PATH.read_text(encoding="utf-8"))
        path_part = next(part for part in edited["parts"] if part["id"] == "air")
        path_part["props"]["txAzimuthDeg"] = 180
        edited["wires"][1]["lengthM"] = 3
        changed = run_rf_power_project(edited)
        self.assertEqual(changed["rfAirPaths"]["air"]["txGainDbi"], -17)
        self.assertAlmostEqual(changed["received"]["rx"] - result["received"]["rx"], -27)

        path_part["props"]["rxXM"] = path_part["props"]["txXM"]
        invalid = run_rf_power_project(edited)
        self.assertIsNone(invalid["received"]["rx"])
        self.assertNotIn("air", invalid["rfAirPaths"])
        self.assertTrue(invalid["warnings"])

    def test_paths_resolve_from_the_callers_cwd(self):
        env = dict(os.environ, PYTHONPATH=str(ROOT / "python"))
        code = ("from fluxbench import run_rf_power_project; "
                "assert run_rf_power_project('fixture.fluxbench.json')['received']['rx'] == -18")
        with tempfile.TemporaryDirectory() as work:
            (Path(work) / "fixture.fluxbench.json").write_bytes(WIRED.read_bytes())
            proc = subprocess.run([sys.executable, "-c", code], env=env, cwd=work,
                                  capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_limits_and_errors(self):
        project = json.loads(WIRED.read_text(encoding="utf-8"))
        with self.assertRaisesRegex(FluxBenchError, "unsupported project version"):
            run_rf_power_project(dict(project, version=2))
        with self.assertRaisesRegex(FluxBenchError, "executable not found"):
            run_rf_power_project(project, node="absent-node-executable")
        with self.assertRaisesRegex(ValueError, "readable JSON file"):
            run_rf_power_project("/not/here")
        with self.assertRaisesRegex(ValueError, "5000000 bytes"):
            run_rf_power_project(dict(project, note="ä" * 2_500_001))
        with self.assertRaises(ValueError):
            run_rf_power_project(dict(project, note=float("nan")))
        with self.assertRaises(ValueError):
            run_rf_power_project(project, timeout=61)
        with mock.patch("fluxbench.subprocess.run", side_effect=subprocess.TimeoutExpired("node", 1)):
            with self.assertRaisesRegex(FluxBenchError, "timed out"):
                run_rf_power_project(project, timeout=1)


if __name__ == "__main__":
    unittest.main()
