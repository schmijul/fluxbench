"""Import trusted, local, single-document robot models for MuJoCo.from_compiled.

Native compilation reads referenced mesh and texture files. Never expose this
API to untrusted projects or use it to process uploads.
"""

from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256
import math
from pathlib import Path
from typing import TYPE_CHECKING
from xml.etree import ElementTree as ET

if TYPE_CHECKING:
    import mujoco


@dataclass(frozen=True)
class ImportedRobot:
    model: mujoco.MjModel
    format: str
    source: str
    sha256: str
    license_text: str


def _mass(value, *, allow_zero=False):
    try:
        number = float(value)
    except (ValueError, TypeError):
        raise ValueError(f"Invalid mass or density: {value!r}") from None
    if not math.isfinite(number) or number < 0 or (number == 0 and not allow_zero):
        raise ValueError(f"Impossible mass or density: {value!r}")


def _armature(value):
    inertia = float(value)
    if not math.isfinite(inertia) or inertia < 0:
        raise ValueError(f"Impossible armature inertia: {value!r}")


def _moments(values):
    a, b, c = sorted(values)
    if not all(math.isfinite(x) for x in (a, b, c)) or a <= 0:
        raise ValueError(f"Expected finite positive inertia: {values}")
    if c > a + b and not math.isclose(c, a + b, rel_tol=1e-14):
        raise ValueError(f"Impossible inertia (triangle inequality): {values}")


def _tensor(fields):
    import numpy as np

    try:
        values = [float(field) for field in fields]
        if len(values) not in (3, 6) or not all(map(math.isfinite, values)):
            raise ValueError
    except (ValueError, TypeError):
        raise ValueError(f"Invalid inertia: {fields}") from None
    if len(values) == 6:
        xx, yy, zz, xy, xz, yz = values
        values = np.linalg.eigvalsh([[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]])
    _moments(values)


def _check_source(root):
    # Check before compiler clamping, balancing, inference and fixed-link fusion.
    for node in root.iter():
        if node.tag in {"include", "attach", "model", "extension", "plugin"} or any(
            node.get(key, "").strip() == "user" for key in ("dyntype", "gaintype", "biastype")
        ):
            raise ValueError(f"Unsupported robot element or callback: {node.tag}")
        if "armature" in node.attrib:
            _armature(node.get("armature"))
        if node.tag in ("joint", "inertial"):
            for key in ("ref", "axis", "pos", "quat"):
                if not all(math.isfinite(float(x)) for x in node.get(key, "").split()):
                    raise ValueError(f"Nonfinite inertia reference: {key}")
        if node.tag == "geom":
            # Visual/collision geoms can make no contribution to body mass.
            for field in ("mass", "density"):
                if field in node.attrib:
                    _mass(node.get(field), allow_zero=True)
        if node.tag != "inertial":
            continue
        if root.tag == "robot":
            mass = node.find("mass")
            _mass(mass.get("value") if mass is not None else None)
            inertia = node.find("inertia")
            if inertia is None:
                raise ValueError("Missing URDF inertia")
            _tensor([inertia.get(key) for key in ("ixx", "iyy", "izz", "ixy", "ixz", "iyz")])
        else:
            _mass(node.get("mass"))
            if not {"diaginertia", "fullinertia"}.intersection(node.attrib):
                raise ValueError("Missing MJCF inertia")
            for key in ("diaginertia", "fullinertia"):
                if key in node.attrib:
                    _tensor(node.get(key).split())


def import_robot(path, *, license_text: str, source: str = None) -> ImportedRobot:
    """Load a trusted URDF or MJCF, preserving license and root XML identity."""
    import mujoco as mj

    if not isinstance(license_text, str) or not license_text.strip():
        raise ValueError("A model-specific license is required")
    path = Path(path).resolve()
    if source is None:
        source = str(path)
    if not isinstance(source, str) or not source.strip():
        raise ValueError("Missing robot source")
    raw = path.read_bytes()
    try:
        root = ET.fromstring(raw)
    except ET.ParseError as exc:
        raise ValueError(f"Invalid robot XML: {exc}") from exc
    fmt = {"mujoco": "MJCF", "robot": "URDF"}.get(root.tag)
    if fmt is None:
        raise ValueError("Expected URDF or MJCF")
    _check_source(root)
    model = mj.MjModel.from_xml_path(str(path))
    if model.nplugin:
        raise ValueError("Unsupported robot plugin")
    # Include inherited defaults and tendon transmissions. MuJoCo accepts
    # negative armature and can compile a singular or nonfinite mass matrix.
    for values in (model.dof_armature, model.tendon_armature):
        for value in values:
            _armature(value)
    for values in (model.dof_M0, model.dof_invweight0):
        for index, value in enumerate(values):
            if not math.isfinite(value) or value <= 0:
                raise ValueError(f"Invalid reference inertia for degree of freedom {index}")
    for index in range(1, model.nbody):  # body 0 is the world
        body = model.body(index)
        if not body.jntnum[0] and body.mass[0] == 0 and not any(body.inertia):
            continue  # welded reference frame
        try:
            _mass(body.mass[0])
            _moments(body.inertia)
        except ValueError as exc:
            raise ValueError(f"Body {body.name or index}: {exc}") from exc
    return ImportedRobot(model, fmt, source, sha256(raw).hexdigest(), license_text)
