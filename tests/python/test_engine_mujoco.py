"""B-01 reference runs use the native MuJoCo API with the original MJCF."""

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

import mujoco as mj
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import engine_mujoco, shared

XML = """<mujoco>
  <option timestep="0.001" integrator="implicitfast"/>
  <worldbody>
    <geom type="plane" size="1 1 .1"/>
    <body pos="0 0 .049">
      <joint name="height" type="slide" axis="0 0 1"/>
      <joint name="travel" type="slide" axis="1 0 0" damping=".12"/>
      <geom type="sphere" size=".05" mass=".25"/>
    </body>
  </worldbody>
  <actuator>
    <general joint="travel" dyntype="filterexact" dynprm=".005" gainprm="8"/>
  </actuator>
</mujoco>"""


def project(xml=XML):
    return shared.seal(
        dict(
            format=shared.FORMAT,
            name="test sled",
            seed=9,
            duration_ns=4_500_000,
            domains=dict(
                robotics=dict(
                    version=2,
                    source="simulated",
                    step_ns=1_000_000,
                    mjcf=xml,
                    speed_joint="travel",
                    parameters=dict(drive=dict(value=0.5, unit="1")),
                )
            ),
            events=[
                dict(
                    at_ns=1_625_000,
                    domain="robotics",
                    port="drive",
                    input=dict(value=-0.75, unit="1"),
                )
            ],
            connections=[],
        )
    )


def state(data):
    spec = mj.mjtState.mjSTATE_INTEGRATION
    values = np.empty(mj.mj_stateSize(data.model, spec))
    mj.mj_getState(data.model, data, values, spec)
    return values.tobytes()


class MuJoCoTests(unittest.TestCase):
    def test_native_trajectory_and_repeated_restore(self):
        model = mj.MjModel.from_xml_string(XML)
        direct = mj.MjData(model)
        robot = shared.engine("robotics")
        robot.load(project()["domains"]["robotics"])
        robot.seed(45)
        initial = state(direct)
        expected = []
        for i in range(160):
            drive = np.cos(i / 11).item()
            direct.ctrl[:] = drive
            robot.apply("drive", drive)
            if i == 53:
                # Include pending input, external forces and nonzero activation.
                direct.qfrc_applied[1] = robot.data.qfrc_applied[1] = 0.125
                checkpoint = robot.snapshot()
                self.assertTrue(direct.act[0])
                self.assertTrue(np.any(direct.qacc_warmstart))
            mj.mj_step(model, direct)
            speed = robot.step((i + 1) * 1_000_000)
            self.assertEqual(state(robot.data), state(direct))
            self.assertEqual(np.float64(speed).tobytes(), direct.qvel[1].tobytes())
            expected.append((drive, state(direct)))
        for _ in range(2):
            robot.seed(72)
            robot.restore(checkpoint)
            self.assertEqual((robot.initial_seed, robot.time_ns), (45, 53_000_000))
            for i, (drive, target) in enumerate(expected[53:], 53):
                if i > 53:
                    robot.apply("drive", drive)
                robot.step((i + 1) * 1_000_000)
                self.assertEqual(state(robot.data), target)
        robot.reset()
        self.assertEqual(state(robot.data), initial)
        robot.load(project(XML.replace('mass=".25"', 'mass=".4"'))["domains"]["robotics"])
        with self.assertRaises(ValueError):
            robot.restore(checkpoint)

    def test_trusted_compiled_model(self):
        xml = """<mujoco><worldbody><body>
          <freejoint name="base"/><geom type="box" size=".1 .1 .1"/>
        </body></worldbody></mujoco>"""
        model = mj.MjModel.from_xml_string(xml)
        direct = mj.MjData(model)
        robot = engine_mujoco.MuJoCo.from_compiled(model, speed_joint="base", step_ns=2_000_000)
        direct.xfrc_applied[1, 0] = robot.data.xfrc_applied[1, 0] = 2.0
        mj.mj_step(model, direct, nstep=5)
        checkpoint = robot.snapshot()
        for _ in range(2):
            self.assertEqual(robot.step(10_000_000), direct.qvel[0])
            self.assertEqual(state(robot.data), state(direct))
            robot.restore(checkpoint)
        robot.reset()
        self.assertEqual(state(robot.data), state(mj.MjData(model)))
        robot.step(500_000)
        self.assertEqual(model.opt.timestep, 0.002)
        self.assertIsNot(robot.data.model, model)

    def test_split_intervals_in_shared_run(self):
        model = mj.MjModel.from_xml_string(XML)
        data = mj.MjData(model)
        end = 0
        rows = shared.run(project())["results"]
        times = [1_000_000, 1_625_000, 2_000_000, 3_000_000, 4_000_000, 4_500_000]
        self.assertEqual([r["time_ns"] for r in rows], times)
        for row, t in zip(rows, times):
            model.opt.timestep = (t - end) / 1e9
            data.ctrl[:] = 0.5 if end < 1_625_000 else -0.75
            mj.mj_step(model, data)
            self.assertEqual(row["unit"], "m/s")
            self.assertEqual(np.float64(row["value"]).tobytes(), data.qvel[1].tobytes())
            end = t

    def test_no_project_files_plugins_or_expansion(self):
        for tag in (
            '<include file="foo"/>',
            '<extension><plugin plugin="x"/></extension>',
            '<asset><mesh file="/etc/passwd"/></asset>',
            '<replicate count="999999"/>',
            '<compiler meshdir="abc"/>',
            '<size memory="1G"/>',
            '<option iterations="999999999"/>',
            '<body xmlns="foo"/>',
        ):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                project(XML.replace("<worldbody>", tag + "<worldbody>"))
        for xml in (XML.replace("filterexact", "user"), XML.replace(".005", "NaN")):
            with self.assertRaises(ValueError):
                project(xml)
        with self.assertRaises(ValueError):
            project('<!DOCTYPE mujoco [<!ENTITY x "x">]>' + XML)

    def test_unavailable_or_invalid_run_never_passes(self):
        with patch.dict(sys.modules, mujoco=None):
            self.assertEqual(shared.run(project())["status"], "not checked")
        doc = project()
        doc["domains"]["robotics"].update(speed_joint="oops", minimum=dict(value=-10, unit="m/s"))
        self.assertEqual(shared.run(shared.seal(doc))["status"], "not checked")
