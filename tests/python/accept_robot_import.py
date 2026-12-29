"""Run explicitly against the pinned checkout in docs/robot-import.md."""

from hashlib import sha256
import json
import os
from pathlib import Path
import unittest

import mujoco as mj
import numpy as np

from fluxbench.robot_import import import_robot


class Menagerie(unittest.TestCase):
    def test_models(self):
        root = Path(os.environ["FLUXBENCH_MENAGERIE"])
        manifest = json.loads(Path(__file__).with_name("menagerie.json").read_text())
        source = f"{manifest['repository']}/blob/{manifest['revision']}"
        wheeled = set()
        loaded = {}
        for case in manifest["models"]:
            path = root / case["file"]
            with self.subTest(model=path):
                license_bytes = path.with_name("LICENSE").read_bytes()
                self.assertEqual(sha256(license_bytes).hexdigest(), case["license_sha256"])
                self.assertEqual(sha256(path.read_bytes()).hexdigest(), case["sha256"])
                robot = import_robot(path, license_text=license_bytes.decode(),
                                     source=f"{source}/{case['file']}")
                self.assertEqual(robot.sha256, case["sha256"])
                self.assertEqual(robot.license_text.encode(), license_bytes)
                model = robot.model
                self.assertEqual(model.nbody, case["nbody"])
                self.assertEqual(model.njnt, case["njnt"])
                self.assertGreater(model.nmesh, 0)
                data = mj.MjData(model)
                mj.mj_step(model, data)
                self.assertTrue(np.isfinite(data.qacc).all())
                for wheel in case["wheels"]:
                    joint = model.joint(wheel)
                    self.assertEqual(joint.type[0], mj.mjtJoint.mjJNT_HINGE)
                    self.assertIn(joint.id, model.actuator_trnid[:, 0])
                    wheeled.add(robot.source)
                loaded[robot.source] = robot.license_text
                print(case["file"], case["license"], case["wheels"])
        self.assertEqual(len(loaded), 5)
        self.assertGreaterEqual(len(wheeled), 2)


if __name__ == "__main__":
    unittest.main()
