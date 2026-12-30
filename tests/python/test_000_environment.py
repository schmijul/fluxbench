"""Run first in unittest discovery, before any version-specific fixtures."""
from importlib.metadata import PackageNotFoundError, version
import sys
import unittest


class Prerequisites(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            installed = version("mujoco")
        except PackageNotFoundError:
            installed = "missing"
        if installed != "3.3.7":
            sys.exit(f"MuJoCo {installed}. The reference suite requires MuJoCo 3.3.7. "
                     f"Install it with {sys.executable} -m pip install mujoco==3.3.7")

    def test_mujoco_reference_version(self):
        self.assertEqual(version("mujoco"), "3.3.7")
