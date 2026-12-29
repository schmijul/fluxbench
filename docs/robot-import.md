# Trusted robot import

Install the `robotics` extra from `python/`. Use the Python importer only for
trusted local files, including all referenced meshes and textures. MuJoCo reads
assets from disk. This API has no sandbox and must stay outside the project
loader and upload endpoints. It supports single-document MJCF and URDF.
Use a robot description directly. Scene includes, attached models, plugins
and user actuator callbacks are unsupported.

```python
from pathlib import Path
from fluxbench.robot_import import import_robot
from fluxbench.engine_mujoco import MuJoCo

path = Path("robot_soccer_kit/robot_soccer_kit.xml")
robot = import_robot(path, license_text=path.with_name("LICENSE").read_text())
engine = MuJoCo.from_compiled(robot.model, speed_joint="base_freejoint",
                              step_ns=1_000_000)
```

The example runs from the Menagerie checkout. The engine requires a named
slide or free joint. Other models can still use the native `robot.model`.
The importer keeps the supplied license text, format, source (defaults to the
absolute path) and SHA-256 of the XML. Pin external assets separately.
Callers must supply the actual model license. The importer checks for a
nonempty declaration and does not determine legal rights.

Explicit inertial data are checked before compiler repairs and link fusion.
Full tensors are tested via principal moments. Mass and principal moments must
be finite and positive, and the largest moment cannot exceed the sum of the
other two. Joint and tendon armatures must be finite and nonnegative. The importer
checks the compiled armatures, reference inertia and inverse weight of each
degree of freedom, and compiled body masses and moments including inferred
inertia. These reference checks cover the initial configuration only.
The world, massless welded frames and zero-mass visual geometry are allowed.
Compiler defaults can supply missing physical data. These checks do not
establish whether a model matches the real robot.

## Reproduce the five-model acceptance run

From the FluxBench checkout in a shell with the robotics extra installed,
use a new checkout directory for the external assets.

```sh
export FLUXBENCH_MENAGERIE="$(mktemp -d)"
git -C "$FLUXBENCH_MENAGERIE" init
git -C "$FLUXBENCH_MENAGERIE" remote add origin https://github.com/google-deepmind/mujoco_menagerie.git
git -C "$FLUXBENCH_MENAGERIE" sparse-checkout set --cone hello_robot_stretch robot_soccer_kit bitcraze_crazyflie_2 dynamixel_2r low_cost_robot_arm
git -C "$FLUXBENCH_MENAGERIE" fetch --filter=blob:none --depth=1 origin 0b8773ab17a2472e819ac366cd9f73d4df352435
git -C "$FLUXBENCH_MENAGERIE" checkout --detach FETCH_HEAD
PYTHONPATH=python python tests/python/test_robot_import.py
PYTHONPATH=python python tests/python/accept_robot_import.py
```

The local fixture suite runs through unittest discovery (the direct command
above also works). The external acceptance run requires all five models and
their individual LICENSE files. [The manifest](../tests/python/menagerie.json)
pins their identities, license identifiers, hashes and expected joint and body
counts. The test compiles and steps each robot and checks driven hinge joints
on Stretch and Robot Soccer Kit.
