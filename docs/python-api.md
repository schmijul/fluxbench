# Python API: digital breadboard

Run the same breadboard experiment used by the FluxBench workbench from Python,
without opening a browser. This initial API is local: Python launches a Node.js
process and communicates over stdin/stdout. It does not start a network service.

## Requirements

- Python 3.9 or later
- Node.js 22 or later on PATH
- A local FluxBench checkout including cli/ and dist/

From the root of the checkout:

```sh
python3 -m pip install -e ./python
```

Alternatively, without installing, set PYTHONPATH to the checkout's python/
directory. Imports and calls can then be made from any working directory.
Editable installation keeps the API connected to your checkout; this is not a
published PyPI package. For a non-editable installation, set repo_root to the
checkout explicitly.

```python
from fluxbench import run_breadboard

states = run_breadboard([
    {"action": "press", "pressed": True},
    {"action": "move_ground", "hole": "GND10"},
    {"action": "move_ground", "hole": "GND5"},
])
for state in states:
    print(state["d13"], state["led"], state["groundConnected"])
# HIGH True True
# HIGH False False
# HIGH True True
```

Each call creates a **fresh** experiment session and returns one state per
action. Use {"action": "read"} to read the current state without changing it,
or {"action": "press", "pressed": False} to release the button.
Ground holes are GND1–GND14, and the two segments are split after GND7. GND2 is occupied by the Arduino ground and cannot be selected as the LED return.
See the returned warnings for unsupported or ambiguous topology.

Each result includes schemaVersion: 1, pressed (boolean), d13
("HIGH"/"LOW"), led (boolean), groundConnected (boolean),
groundHole (string), and warnings (list). This is a limited **digital**
model for the bundled experiment, not an analog circuit or general circuit
solver. It does not calculate voltage, current, resistance or component damage.

For integration, pass a checkout explicitly if needed:

```python
states = run_breadboard([{"action": "read"}], repo_root="/path/to/fluxbench")
```

Invalid input raises ValueError or FluxBenchError; missing Node, execution
failure and timeout raise FluxBenchError. The caller can set node to a
specific executable or timeout to at most 60 seconds. The bridge accepts at
most 256 actions and 64 KiB of input per call; it does not execute shell strings.

## Run existing FPGA or Uno projects and suites

The Python wrappers can also invoke FluxBench's existing project and preflight
CLI. These calls run trusted **local** projects only. They do not expose the lab
or hardware backend. A project can contain code executed by the local tools:
only run projects and suites you trust.

```python
from fluxbench import run_project, verify_suite

result = run_project(
    "dist/examples/fir.fluxbench.json",
    backend="fpga",
    output_dir="/tmp/my-fluxbench-fir",
)
print(result["status"], result["exitCode"])
print(result["reportPath"])

suite = verify_suite(
    "examples/verification/preflight.fluxbench-suite.json",
    output_dir="/tmp/my-fluxbench-preflight",
)
print(suite["report"]["cases"])
```

The output directory must not exist or must be empty. By default project/suite
paths and their referenced files resolve under the checkout; pass
`workspace="/path/to/project-root"` to choose another existing root. Input
paths must remain inside that workspace. Output files include the JSON report
and any artifacts written by the CLI.

Each wrapper returns a dictionary with `schemaVersion`, `exitCode`,
`status`, parsed `report`, absolute `reportPath`, `stdout`, and
`stderr`. A run that returns a report may have a nonzero exit code: 0 means
passed/completed, 1 means checks failed, 2 means setup/tooling errors. Failures
before a report is written and timeouts raise `FluxBenchError`; invalid API
arguments raise `ValueError`. Default timeout is 300 seconds, configurable up
to 900 seconds.

FPGA execution requires Verilator 5 with timing support, GNU Make and a C++
compiler. SIL execution requires the Arduino CLI, the pinned AVR core and
avr8js, and the selected local host toolchain. The preflight suite requires
both sets. These are separate from the simple digital breadboard API. See
[verification](verification.md) and [Uno firmware SIL](gpio-sil.md) for setup.

To additionally test the FPGA Python integration in an environment that has the
native tools:

```sh
FLUXBENCH_TEST_NATIVE=1 python3 -m unittest discover -s tests/python -v
```

## Run a digital circuit exported from the workbench

`run_digital_project` accepts a workbench-exported FluxBench JSON file or a
matching Python dictionary. It runs the *same* JavaScript sketch interpreter
and GPIO model as the browser. The backend is local, with no network service,
and starts a fresh session on every call.

```python
from fluxbench import run_digital_project

run = run_digital_project("my-circuit.fluxbench.json", [
    {"advanceMs": 40, "buttons": {"button-led-button": False}},
    {"advanceMs": 40, "buttons": {"button-led-button": True}},
    {"advanceMs": 40, "buttons": {"button-led-button": False}},
])
for state in run["states"]:
    print(state["timeMs"], state["outputs"], state["active"])
```

Use the button part IDs from the exported project. Each step advances the
virtual clock by `advanceMs` (0–60000 ms) and updates any given button
states; omitted button values retain their previous state. One output state is
returned per step with `timeMs`, `outputs`, `active`, and `warnings`;
the containing object has `schemaVersion: 1`. The bridge allows up to 128
steps, 32 parts and 128 wires. Invalid projects, unknown buttons, unsupported
parts and unsafe inputs are rejected rather than silently simulated.

This API uses FluxBench's existing **digital GPIO** preview; it is not
electrical SPICE, analog, general breadboard, or native FPGA simulation.
Its actions run in an isolated Node subprocess with a bounded JSON request and
timeout, so callers should still use trusted project files. Set `repo_root`
when the checkout is not in the default editable-install location.
