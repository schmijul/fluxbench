# MuJoCo in a shared project

Install `mujoco==3.3.7` ([Apache-2.0](https://github.com/google-deepmind/mujoco/blob/3.3.7/LICENSE)) alongside the local FluxBench Python package. The engine imports the bindings on execution. Missing bindings result in a **not checked** report. Robotics v1 stays descriptive. The original [Robotics Studio](robotics-studio.md) simulation is an educational demo.

This simulated 1 kg slider receives a 1 N force for 10 ms. Run it from a checkout with `PYTHONPATH=python`.

```python
from fluxbench import engine_mujoco, shared

xml = """<mujoco>
  <worldbody><body>
    <joint name="x" type="slide" axis="1 0 0"/>
    <geom type="sphere" size=".1" mass="1"/>
  </body></worldbody>
  <actuator><motor joint="x" gear="2"/></actuator>
</mujoco>"""
model = dict(version=2, source="simulated slider", step_ns=1_000_000,
             parameters=dict(drive=dict(value=0.5, unit="1")),
             mjcf=xml, speed_joint="x")
project = shared.seal(dict(format=shared.FORMAT, name="slider", seed=1,
                           domains=dict(robotics=model), duration_ns=10_000_000,
                           connections=[], events=[]))
print(shared.run(project)["results"][-1]["value"])  # about 0.01 m/s
robot = shared.engine("robotics")
robot.load(project["domains"]["robotics"])
robot.step(5_000_000)
checkpoint = robot.snapshot()
robot.apply("drive", -0.5)
print(robot.step(10_000_000))  # about 0 m/s
robot.restore(checkpoint)
print(robot.step(10_000_000))  # about 0.01 m/s
```

- `robotics.drive` is one dimensionless command in [-1, 1], copied to every actuator's control at each interval. Encode actuator scaling in MJCF. Passive models accept the command without actuation.
- `robotics.speed` is signed slide velocity along the named joint axis or the world X velocity of a named free joint, in m/s.
- `step_ns` overrides MJCF timestep. A call to `step(absolute_time_ns)` runs whole steps followed by one shorter remainder if needed, up to 1,000 integration steps per call. The scheduler ends an interval before delivering new controls. Direct comparisons must use the same interval lengths in seconds and control sequence.
- The model is deterministic. Seeding resets the clock and native state. Snapshots are in-memory copies of MuJoCo data and model, pending drive, seed and clock. Bitwise replay is tested on the same machine and MuJoCo build. The simulation makes no claims about measured hardware accuracy.

## Model boundary

Shared JSON accepts at most 65,536 characters and 128 elements of inline MJCF. The [adapter](../python/fluxbench/engine_mujoco.py) lists the supported elements and attributes. Use simple ASCII names. XML declarations, comments, includes, file assets, replication, plugins and user actuator callbacks are excluded. The adapter rebuilds the tree before native compilation. Run native simulations in a clean process without application callbacks.

From trusted Python, `engine_mujoco.MuJoCo.from_compiled(physics, speed_joint="base", step_ns=2_000_000)` takes a private copy of a plugin-free `mujoco.MjModel` and starts with zero command. Snapshots are local to that binding. Only use this entry after separately validating the model and its assets. Shared projects cannot select it.

Run `python3 -m unittest discover -s tests/python -p test_engine_mujoco.py` for direct native comparisons, including full integration state, warm starts, actuator activation and replay under changing controls.
