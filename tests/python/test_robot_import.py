"""B-02. Real models require the checkout described in docs/robot-import.md."""

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest

import mujoco as mj
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.engine_mujoco import MuJoCo
from fluxbench.robot_import import import_robot


URDF = """<robot name="sled">
  <link name="rail"/>
  <link name="car">
    <inertial>
      <mass value="2"/>
      <inertia ixx="3" iyy="3" izz="4" ixy="0.5" ixz="0" iyz="0"/>
    </inertial>
  </link>
  <joint type="prismatic" name="travel">
    <parent link="rail"/><child link="car"/>
    <axis xyz="1 0 0"/>
    <limit lower="-1" upper="1" velocity="1" effort="3"/>
  </joint>
</robot>"""

MJCF = """<mujoco>
  <compiler balanceinertia="true" boundmass=".1" boundinertia=".1"/>
  <worldbody><body name="car">
    <joint name="travel" type="slide"/>
    <inertial pos="0 0 0" mass="2" diaginertia="3 3 4"/>
  </body></worldbody>
</mujoco>"""


class ImportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "robot.xml"

    def load(self, xml):
        self.path.write_text(xml)
        return import_robot(self.path, license_text="Local test fixture")

    def test_native_formats_and_provenance(self):
        for xml, fmt, inertia in [(URDF, "URDF", [2.5, 3.5, 4]), (MJCF, "MJCF", [3, 3, 4])]:
            with self.subTest(fmt=fmt):
                robot = self.load(xml)
                self.assertEqual(robot.format, fmt)
                self.assertEqual(robot.source, str(self.path.resolve()))
                self.assertEqual(robot.sha256, hashlib.sha256(self.path.read_bytes()).hexdigest())
                self.assertEqual(robot.license_text, "Local test fixture")
                body = robot.model.body("car")
                self.assertEqual(body.mass[0], 2)
                np.testing.assert_allclose(sorted(body.inertia), inertia)
                engine = MuJoCo.from_compiled(robot.model, speed_joint="travel", step_ns=1000000)
                self.assertEqual(engine.data.model.njnt, 1)

    def test_no_license_no_import(self):
        self.path.write_text(MJCF)
        for license_text in (None, "", "  ", 42):
            with self.assertRaisesRegex(ValueError, "license"):
                import_robot(self.path, license_text=license_text)

    def test_planar_inertia_equality(self):
        # Eigenvalues 1, 4 and 5 are exactly on the triangle boundary.
        for xml in (MJCF.replace('diaginertia="3 3 4"', 'fullinertia="3 3 4 2 0 0"'),
                    URDF.replace('ixy="0.5"', 'ixy="2"')):
            self.assertEqual(self.load(xml).model.njnt, 1)

    def test_bad_values_before_compiler_repairs_or_fuses_bodies(self):
        for value in ("0", "-1", "inf", "nan"):
            for xml in (MJCF, URDF):
                with self.subTest(value=value, xml=xml), self.assertRaisesRegex(ValueError, "mass"):
                    self.load(xml.replace('"2"', f'"{value}"'))
        for xml in (
            MJCF.replace("3 3 4", "1 1 3"),
            MJCF.replace('diaginertia="3 3 4"', ''),
            MJCF.replace("3 3 4", "nan 1 1"),
            MJCF.replace("3 3 4", "0 1 1"),
            MJCF.replace('diaginertia="3 3 4"', 'fullinertia="3 3 4 2.5 0 0"'),
            URDF.replace('ixy="0.5"', 'ixy="2.5"'),
            URDF.replace('ixy="0.5"', 'ixy="5"'),
            URDF.replace('izz="4"', 'izz="inf"'),
        ):
            with self.subTest(xml=xml), self.assertRaisesRegex(ValueError, "inertia"):
                self.load(xml)

    def test_inferred_mass_and_visual_geom(self):
        xml = MJCF.replace('<inertial pos="0 0 0" mass="2" diaginertia="3 3 4"/>',
                           '<geom size="1" mass="0"/><geom type="box" size="1 1 1" density="2"/>')
        self.assertEqual(self.load(xml).model.body("car").mass[0], 16)
        with self.assertRaisesRegex(ValueError, "density"):
            self.load(xml.replace('density="2"', 'density="-2"'))

    def test_armature_inertia(self):
        sphere = """<mujoco>{defaults}<worldbody><body><joint name="j" {joint}/>
          <geom type="sphere" size=".5" mass="5"/>
          </body></worldbody>{tendon}</mujoco>"""
        for value in ("-1", "nan", "inf", "0", ".25"):
            attr = f'armature="{value}"'
            for kind, defaults, joint, tendon, ratio in [
                ("hinge", "", attr, "", 1),
                ("default", f"<default><joint {attr}/></default>", "", "", 1),
                ("tendon", "", "", f'<tendon><fixed {attr}><joint joint="j" coef="2"/>'
                 '</fixed></tendon>', 2),
            ]:
                with self.subTest(kind=kind, value=value):
                    xml = sphere.format(defaults=defaults, joint=joint, tendon=tendon)
                    if value in ("-1", "nan", "inf"):
                        with self.assertRaisesRegex(ValueError, "armature"):
                            self.load(xml)
                    else:
                        model = self.load(xml).model
                        data = mj.MjData(model)
                        mj.mj_forward(model, data)
                        # Sphere inertia + armature reflected through the transmission.
                        self.assertAlmostEqual(data.qM[0], .5 + ratio**2 * float(value))

    def test_invalid_reference_inertia(self):
        for joint in ('<joint ref="nan"/>', '<joint axis="1 nan 0"/>', '<joint/><joint/>'):
            with self.subTest(joint=joint), self.assertRaisesRegex(ValueError, "inertia"):
                self.load(MJCF.replace('<joint name="travel" type="slide"/>', joint))

    def test_no_plugin_or_callback(self):
        for tag in ('<extension><plugin plugin="foo"/></extension>',
                    '<actuator><general joint="travel" gaintype="user"/></actuator>'):
            with self.assertRaisesRegex(ValueError, "Unsupported"):
                self.load(MJCF.replace("</mujoco>", tag + "</mujoco>"))

if __name__ == "__main__":
    unittest.main()
