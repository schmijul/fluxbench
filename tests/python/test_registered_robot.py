"""Fresh-process integration of the built-in robotics adapter."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import shared


class RobotCommand(unittest.TestCase):
    def test_constant_force(self):
        # A simulated frictionless 2 kg sled. F = 4 x 0.5 N, so dv = 0.01 m/s.
        xml = """<mujoco><worldbody><body>
          <joint name="x" type="slide" axis="1 0 0"/>
          <geom type="sphere" size=".1" mass="2"/>
          </body></worldbody><actuator><motor joint="x" gear="4"/></actuator></mujoco>"""
        robot = dict(version=2, source="simulated", step_ns=10000000, mjcf=xml,
                     speed_joint="x", parameters={"drive": {"value": 0.5, "unit": "1"}},
                     minimum={"value": 0.009, "unit": "m/s"})
        doc = shared.seal(dict(format=shared.FORMAT, name="sled", seed=1, duration_ns=20000000,
                               domains={"robotics": robot}, events=[], connections=[]))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "sled.json"
            path.write_text(shared.encode(doc))
            env = dict(os.environ, PYTHONPATH=os.pathsep.join(
                [str(ROOT / "python"), os.environ.get("PYTHONPATH", "")]))
            out = subprocess.check_output([sys.executable, "-m", "fluxbench", "project",
                                           "run", str(path)], cwd=folder, env=env)
        rows = json.loads(out)["results"]
        self.assertEqual(len(rows), 2)
        for row, expected in zip(rows, (0.01, 0.02)):
            self.assertEqual(row["engine"], "MuJoCo")
            self.assertEqual(row["unit"], "m/s")
            self.assertAlmostEqual(row["value"], expected, places=14)
