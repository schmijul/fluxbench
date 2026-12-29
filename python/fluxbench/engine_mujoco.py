"""MuJoCo rigid-body engine for shared robotics v2. Native bindings are optional."""

from __future__ import annotations

from copy import copy
import math
import re
from uuid import uuid4
from xml.etree import ElementTree as ET

from .engines import Engine, register_engine


# Project XML is a small data language. Compile only a rebuilt tree, never the
# original bytes. No external resources, callbacks, plugins or model expansion.
_TAGS = {
    "mujoco",
    "option",
    "worldbody",
    "body",
    "inertial",
    "joint",
    "freejoint",
    "geom",
    "site",
    "actuator",
    "motor",
    "general",
    "position",
    "velocity",
}
_ATTRS = set(
    """
    model name timestep gravity integrator solver cone jacobian density viscosity
    type pos quat euler axisangle fromto size mass diaginertia fullinertia
    axis damping stiffness springref frictionloss armature limited range ref
    friction condim contype conaffinity solref solimp margin gap rgba
    joint gear ctrlrange ctrllimited forcerange forcelimited
    dyntype dynprm gaintype gainprm biastype biasprm kp kv
""".split()
)


def _inline_xml(xml):
    if not isinstance(xml, str) or len(xml) > 65536 or "<!" in xml or "<?" in xml:
        raise ValueError("Expected bounded inline MJCF without declarations or comments")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as exc:
        raise ValueError("Invalid inline MJCF") from exc
    if root.tag != "mujoco":
        raise ValueError("Expected MJCF")
    for count, node in enumerate(root.iter(), 1):
        if count > 128 or node.tag not in _TAGS or not node.attrib.keys() <= _ATTRS:
            raise ValueError("Unsupported MJCF element, attribute or size")
        if (node.text or "").strip() or (node.tail or "").strip():
            raise ValueError("Unexpected MJCF text")
        for field, value in node.attrib.items():
            if not re.fullmatch(r"[a-zA-Z0-9_ .+\-]{1,256}", value):
                raise ValueError("Unsupported MJCF value")
            if field in ("dyntype", "gaintype", "biastype") and value.strip() == "user":
                raise ValueError("User callbacks are not supported")
            if field not in ("name", "model", "joint"):
                for word in value.split():
                    try:
                        number = float(word)
                    except ValueError:
                        continue  # MuJoCo checks enum strings and vector dimensions.
                    if not math.isfinite(number):
                        raise ValueError("Nonfinite MJCF value")
    return ET.tostring(root, encoding="unicode")


@register_engine
class MuJoCo(Engine):
    """Broadcast a signed drive command. Report signed linear velocity in m/s."""

    domain, version, name = "robotics", 2, "MuJoCo"
    parameter_units = {"drive": "1"}
    input_ports = ("drive",)
    output = ("speed", "m/s")
    extra_fields = ("mjcf", "speed_joint")

    @classmethod
    def accepts(cls, port, value):
        return super().accepts(port, value) and -1 <= value <= 1

    @classmethod
    def validate(cls, model):
        _inline_xml(model["mjcf"])
        if model["step_ns"] > 10**12:
            raise ValueError("Invalid step")
        if not isinstance(model["speed_joint"], str) or not re.fullmatch(
            r"[a-zA-Z0-9_ .+\-]{1,256}", model["speed_joint"]
        ):
            raise ValueError("Expected a named slide or free joint")

    @classmethod
    def from_compiled(cls, physics, *, speed_joint, step_ns):
        """Python-only entry for an already trusted native MjModel."""
        import mujoco as mj

        if not isinstance(physics, mj.MjModel) or physics.nplugin:
            raise ValueError("Expected a plugin-free MuJoCo model")
        if type(step_ns) is not int or not 1 <= step_ns <= 10**12:
            raise ValueError("Invalid step")
        robot = cls()
        # Scope snapshots to this binding. A different native model can have
        # identical dimensions and joint names but different dynamics.
        robot.model = dict(
            binding=uuid4(),
            step_ns=step_ns,
            speed_joint=speed_joint,
            parameters=dict(drive=dict(value=0.0, unit="1")),
        )
        robot.data = mj.MjData(copy(physics))
        robot.seed(0)
        return robot

    def _start(self):
        import mujoco as mj

        if "mjcf" in self.model:
            physics = mj.MjModel.from_xml_string(_inline_xml(self.model["mjcf"]))
        else:
            physics = self.data.model
        physics.opt.timestep = self.model["step_ns"] / 1e9
        index = mj.mj_name2id(physics, mj.mjtObj.mjOBJ_JOINT, self.model["speed_joint"])
        if index < 0 or physics.jnt_type[index] not in (
            mj.mjtJoint.mjJNT_SLIDE,
            mj.mjtJoint.mjJNT_FREE,
        ):
            raise ValueError("speed_joint must identify a slide or free joint")
        self.speed_dof = int(physics.jnt_dofadr[index])
        # Engine.snapshot deep-copies MjData, including its model, warm start,
        # activation and applied forces. Keep just one owner of the native model.
        self.data = mj.MjData(physics)

    def _advance(self, until_ns):
        import mujoco as mj

        data = self.data
        physics = data.model
        step = self.model["step_ns"]
        whole, tail = divmod(until_ns - self.time_ns, step)
        if whole + bool(tail) > 1000:
            raise ValueError("MuJoCo step budget exceeded")
        data.ctrl[:] = self.params["drive"]
        physics.opt.timestep = step / 1e9
        if whole:
            mj.mj_step(physics, data, nstep=whole)
        if tail:
            physics.opt.timestep = tail / 1e9
            try:
                mj.mj_step(physics, data)
            finally:
                physics.opt.timestep = step / 1e9
        if any(data.warning.number):
            raise RuntimeError("MuJoCo simulation warning. Check model and time step")
        return data.qvel[self.speed_dof]
