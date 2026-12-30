"""Simulate another installed distribution without installing a second engine."""
from pathlib import Path
import os
import subprocess
import sys
import tempfile
import unittest


class Environment(unittest.TestCase):
    def test_wrong_version_stops_before_suite(self):
        with tempfile.TemporaryDirectory() as temp:
            dist = Path(temp, "mujoco-4.2.0.dist-info")
            dist.mkdir()
            (dist / "METADATA").write_text("Name: mujoco\nVersion: 4.2.0\n")
            env = dict(os.environ, PYTHONPATH=temp+os.pathsep+os.getenv("PYTHONPATH",""))
            result = subprocess.run([sys.executable, "-m", "unittest", "discover",
                "-s", str(Path(__file__).parent), "-p", "test_000_environment.py"],
                capture_output=True, text=True, env=env)
            self.assertNotEqual(result.returncode,0)
            self.assertIn("MuJoCo 4.2.0",result.stderr)
            self.assertIn("mujoco==3.3.7",result.stderr)
            self.assertNotIn("Traceback",result.stderr)
