"""Simulated shared-clock acceptance against Ohm's law and complex baseband power."""

from unittest.mock import patch
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import shared, run_project

BOT = ROOT / "examples/fluxbot-one.json"


class SharedCore(unittest.TestCase):
    def setUp(self):
        self.p = shared.load(BOT)

    def test_f20_integrity_units_and_migration(self):
        self.assertEqual(set(self.p["domains"]), {"electronics", "radio", "robotics", "firmware"})
        for path in (ROOT / "dist/examples").glob("*.json"):
            original = json.loads(path.read_text())
            converted = shared.load(path)
            self.assertEqual(shared.original(shared.load(converted)), original)
            self.assertTrue(converted["domains"])
            evidence = shared.run(converted)
            if path.name == "wired-divider.fluxbench.json":
                self.assertEqual(evidence["status"], "not checked")
                self.assertIn(2.5, evidence["results"][0]["voltages"].values())
            else:
                self.assertEqual(evidence["status"], "unsupported")
            self.assertEqual(len(evidence["results"]), len(converted["domains"]))
        for doc in [
            dict(format="fluxbench-robot-design-v1", parts=[]),
            dict(format="fluxbench.world.v3", radios={}, links=[], seed=42),
        ]:
            self.assertEqual(shared.original(shared.load(doc)), doc)
        model = self.p["domains"]["electronics"]
        model["parameters"]["resistance"]["value"] = 0.8
        with self.assertRaisesRegex(ValueError, "digest"):
            shared.load(self.p)
        model["parameters"]["resistance"]["unit"] = "V"
        with self.assertRaisesRegex(ValueError, "unit"):
            shared.seal(self.p)

    def test_f21_common_contract(self):
        for name, expected in [("electronics", 4.2 - 0.3 * 0.4), ("radio", 0.5**2)]:
            engine = shared.engine(name)
            self.assertIn("snapshot", engine.capabilities())
            engine.load(self.p["domains"][name])
            engine.seed(23)
            initial = engine.snapshot()
            value = engine.step(1000000)
            self.assertAlmostEqual(value, expected, places=10)
            engine.restore(initial)
            self.assertEqual(engine.step(1000000), value)
            engine.reset()
            self.assertEqual(engine.step(1000000), value)

    def test_f21_restore_preserves_random_state(self):
        radio = self.p["domains"]["radio"]
        radio["parameters"]["snr"] = {"unit": "dB", "value": 10}
        model = shared.seal(self.p)["domains"]["radio"]
        adapter = shared.engine("radio")
        adapter.load(model)
        adapter.seed(41)
        first = adapter.step(100000)
        snapshot = adapter.snapshot()
        second = adapter.step(200000)
        self.assertNotEqual(first, second)
        adapter.restore(snapshot)
        self.assertEqual(adapter.step(200000), second)
        adapter.reset()
        self.assertEqual(adapter.step(100000), first)

    def test_f24_missing_ngspice_is_unchecked(self):
        with patch.dict(os.environ, FLUXBENCH_NGSPICE="/missing/engine"):
            report = shared.run(self.p)
        rows = [r for r in report["results"] if r["domain"] == "electronics"]
        self.assertEqual(rows[0]["status"], "not checked")
        self.assertIsNone(rows[0]["value"])
        self.assertIn("ngspice", rows[0]["reason"])

    def test_f20_reject_code_duplicate_keys_and_invalid_units(self):
        with self.assertRaises(ValueError):
            shared.parse('{"format":"x","format":"fluxbench"}')
        for raw in ("1\n.shell echo unsafe", True, -2, float("inf")):
            self.p["domains"]["electronics"]["parameters"]["resistance"]["value"] = raw
            with self.assertRaises(ValueError):
                shared.seal(self.p)

    def test_f22_clocks_and_event_order(self):
        for a, b in [(1000000, 750000), (1300000, 1700000)]:
            self.p["domains"]["electronics"]["step_ns"] = a
            self.p["domains"]["radio"]["step_ns"] = b
            project = shared.seal(self.p)
            first = shared.run(project)
            self.assertEqual(shared.encode(first), shared.encode(shared.run(project)))
            for domain, boundary, before, after in [
                ("electronics", 6000000, 4.08, 3.15),
                ("radio", 3000000, 0.25, 0.0025),
            ]:
                rows = [r for r in first["results"] if r["domain"] == domain]
                self.assertIn(boundary, [r["time_ns"] for r in rows])
                self.assertEqual(rows[-1]["time_ns"], project["duration_ns"])
                for row in rows:
                    self.assertAlmostEqual(
                        row["value"], before if row["time_ns"] <= boundary else after, places=10
                    )

    def test_f23_no_native_fmu_import(self):
        with self.assertRaisesRegex(ValueError, "FMI"):
            shared.load(Path("untrusted.fmu"))
        self.assertIn("FMI 3", (ROOT / "docs/shared-core-design.md").read_text())

    def test_f24_evidence_is_fail_closed(self):
        report = shared.run(self.p)
        self.assertEqual(report["status"], "failed")
        for r in report["results"]:
            self.assertTrue(r["simulated"])
            self.assertIsNone(r["uncertainty"])
            self.assertEqual(r["trust"], "V0")
            self.assertTrue(r["unit"])
            self.assertEqual(r["sha256"], self.p["domains"][r["domain"]]["sha256"])
            if r["domain"] in ("robotics", "firmware"):
                self.assertIsNone(r["value"])
                self.assertEqual(r["status"], "unsupported")
        self.p["domains"] = {"radio": self.p["domains"]["radio"]}
        self.p["connections"] = []
        self.p["events"] = []
        self.assertEqual(shared.run(self.p)["status"], "passed")
        del self.p["domains"]["radio"]["minimum"]
        self.assertEqual(shared.run(shared.seal(self.p))["status"], "not checked")

    def test_f25_existing_runner_writes_the_same_report(self):
        with tempfile.TemporaryDirectory() as output:
            result = run_project(BOT, backend="shared", workspace=ROOT, output_dir=output)
            self.assertEqual(result["exitCode"], 1)
            self.assertEqual(result["report"], shared.run(self.p))

    def test_f25_cli_matches_api(self):
        for action in shared.ACTIONS:
            command = [sys.executable, "-m", "fluxbench", "project", action, str(BOT)]
            result = subprocess.run(
                command,
                env={**os.environ, "PYTHONPATH": str(ROOT / "python")},
                capture_output=True,
                text=True,
                timeout=30,
            )
            self.assertEqual(result.returncode, 1 if action == "run" else 0, result.stderr)
            self.assertEqual(json.loads(result.stdout), shared.execute(action, self.p))
