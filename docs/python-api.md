# FluxBench Python API

For external modems and simulators use [RF World](world.md). Run `python -m pip install './python[world]'` for NumPy-based virtual SDRs, propagation, a live inspector and repeatable packet trials. Send your own complex I/Q arrays with `tx.send(iq)` and receive samples with `rx.receive(count)`. [Ubuntu instructions](ubuntu.md)

## Workbench bridge

Run FluxBench workbench experiments and portable projects from Python without
opening a browser. Python launches a local Node.js process and communicates
over stdin/stdout. It does not start a network service.

### Requirements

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

## Run the digital breadboard experiment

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

Use part IDs from the exported project. Each step applies its `buttons` and
`sensors` updates before advancing the virtual clock by `advanceMs` (0–60000
ms). Omitted button states and sensor properties retain their values for the
rest of that run, until another step updates them.

```python
run = run_digital_project("dist/examples/sensor-lab.fluxbench.json", [
    {"advanceMs": 50},
    {"advanceMs": 50, "sensors": {"temp": {"temperatureC": 40}}},
    {"advanceMs": 50},
])
for state in run["states"]:
    print(state["timeMs"], state["active"]["led"], state["serial"]["uno"][-1])
```

The example sketch reads a TMP36 sensor wired to Arduino A0 and turns on an
LED and an active buzzer at 163 ADC counts, approximately 30 °C.
The last step keeps the updated temperature. Sensor property names and
allowed values are listed in the [sensor guide](sensors.md).

One state is returned per step with `timeMs`, `outputs`, `active`, `warnings`,
`sensors` (readings by sensor ID), and `serial` (up to 1000 printed entries
per board, accumulated through that step). The containing object has
`schemaVersion: 1`. The bridge allows up to 128 steps, 32 parts and 128
wires. It rejects invalid projects, unknown part IDs in updates, and invalid
sensor properties.

The GPIO preview models supported sensor outputs and wiring for sketch
inputs. It runs in a local Node subprocess with a bounded JSON request and
timeout. Use trusted project files. Set `repo_root` when the checkout is
outside the default editable-install location.

## Build in Python, rewire in the Workbench

The [Arduino round-trip example](../examples/python/arduino_round_trip.py) writes a
versioned FluxBench file directly from a Python dictionary. The browser opens the
file as a normal project. It does not execute the Python script.

From the repository root (Python 3.9+ and Node.js 22+):

```sh
PYTHONPATH=python python3 examples/python/arduino_round_trip.py make python-bench.fluxbench.json
PYTHONPATH=python python3 examples/python/arduino_round_trip.py probe python-bench.fluxbench.json
```

D13 reads LOW, HIGH, then LOW when the script releases, presses, then releases
the button. The LED stays off because its ground return is missing.

1. In FluxBench, choose **Project → Open project** and select the file. **Start
   simulation** and press the on-screen button to compare D13 and the LED.
2. Open **Bench tools** and connect **Controller GND → Indicator K**. Restart the
   simulation and press the button. The LED now follows D13.
3. Choose **Project → Export project** and save it as `repaired.fluxbench.json`.
   Run the same `probe` command with the repaired file. D13 is LOW, HIGH, LOW;
   the LED is off, on, off.

The example uses stable part IDs and the same sketch and wiring format as the
Workbench. The script compares digital states at each stimulus, not the
browser's wall-clock trace or analog voltage.

## Solve a workbench RF power budget

`run_rf_power_project` accepts a workbench-exported FluxBench JSON file or a
matching Python dictionary. It uses the same static power model as the GUI.
Build and wire the circuit in the GUI, export it, then use Python to change the
same properties and repeat the experiment.

```python
import json
from pathlib import Path
from fluxbench import run_rf_power_project

file = Path("dist/examples/free-space-link.fluxbench.json")
aligned = run_rf_power_project(file)
print(aligned["received"]["rx"])  # -52.676 dBm
print(aligned["rfAirPaths"]["air"]["freeSpaceLossDb"])  # about 51.68 dB

project = json.loads(file.read_text(encoding="utf-8"))
air = next(part for part in project["parts"] if part["id"] == "air")
air["props"]["txAzimuthDeg"] = 180
turned = run_rf_power_project(project)
print(turned["received"]["rx"])  # -77.676 dBm, 25 dB below aligned
```

The versioned result (`schemaVersion: 1`) contains:

- `received`: RX power in dBm by radio part ID, or `None` if no signal reaches it.
  A radio's own TX power is never reported as its RX power.
- `rfAirPaths`: details by part ID for active, valid free-space links:
  `distanceM`, `frequencyHz`, effective `txGainDbi` and `rxGainDbi` at the
  current aim, `freeSpaceLossDb`, `inputDbm`, and `outputDbm`.
  The input is after the upstream cable; the output is before the next cable.
- `rfWireSignals`: energized cables by wire ID with `launchDbm` and
  `lossDb`. At the far end of a cable the modeled power is launch minus loss.
- `filterInputs`: input power in dBm by RF filter part ID, or `None` when
  no signal reaches it. `warnings` lists solver diagnostics, including invalid
  connections and free-space paths that could not be calculated.

See the [directional link walkthrough](free-space-link.md) for the separation
between the bench layout and physical antenna coordinates. This is a scalar
power budget, not I/Q, packet decoding, reflections, or a calibrated prediction.
The runner does not execute sketches, firmware, or native backends. If an
amplifier's EN input is wired to a controller, no sketch drives it HIGH here.
Input is limited to 5 MB, 32 parts and 128 wires. Relative project paths resolve
from the caller's working directory; `repo_root` points to the local checkout.
A timeout defaults to 30 seconds and may be set up to 60. Invalid Python
arguments raise `ValueError`; project validation and execution failures raise
`FluxBenchError`.

### Sweep RF power budgets in Python

Use `run_many(projects)` to run a collection of static Workbench RF projects
in one local Node.js process. Each case is parsed and solved independently
with the same logic as `run_rf_power_project`; the ordered result is a list of
those same versioned result objects.

```python
from copy import deepcopy
from fluxbench import run_many

cases = []
for angle in (0, 45, 90, 180):
    case = deepcopy(project)  # from the example above
    antenna_path = next(part for part in case["parts"] if part["id"] == "air")
    antenna_path["props"]["txAzimuthDeg"] = angle
    cases.append(case)

for angle, result in zip((0, 45, 90, 180), run_many(cases)):
    print(angle, result["received"]["rx"])
```

A batch accepts 1–512 paths or dictionaries, with the usual per-project
limits and separate 16 MB input and result limits per batch. A malformed
case fails the batch with its zero-based index (for example `projects[2]`),
rather than returning partial results. The Node process timeout applies to the
entire batch. It does not execute sketches, start a daemon, or access hardware.

Compare the public entry points on the same local checkout:

```sh
PYTHONPATH=python python examples/python/benchmark_rf_power_batch.py --trials 3 --require-speedup 100
```

The benchmark verifies every result and compares median end-to-end times
for 512 scalar RF cases, including process startup and JSON. The multiplier
depends on the runner and case complexity; it is not a GUI, I/Q, or single-run
speedup.

## Simulate a virtual packet and ACK over an RF link

`run_rf_link` uses the same fixed-topology complex-baseband model as the RF
Link browser view. It runs locally in Node.js; it does not connect to a USRP or
start a network service. This is a deterministic educational model, **not** a
UHD radio, calibrated RF prediction, or implementation of a wireless standard.
The receiver assumes perfect sample timing and initial carrier phase, with no
frequency-offset correction. The signal passes an FIR low-pass filter and an ideal linear amplifier,
then an impaired channel with seeded AWGN. Power readings
are model-derived dBm values, not measurements from real hardware.

```python
from fluxbench import run_rf_link

result = run_rf_link({"payload": "Hello RF", "seed": 2026})
print("DATA:", result["forward"]["decoded"], result["forward"]["payload"])
print("RX dBm:", result["forward"]["rxPowerDbm"], "SNR dB:", result["forward"]["snrDb"])
print("ACK received:", result["ackReceived"])

# Repeat a model experiment with different channel losses.
for loss in (35, 60, 80, 100):
    r = run_rf_link({"payload": "Hello RF", "attenuationDb": loss, "seed": 2026})
    print(loss, r["forward"]["rxPowerDbm"], r["forward"]["snrDb"], r["ackReceived"])
```

Options are an optional dictionary: `payload` (at most 64 UTF-8 bytes),
`txDbm` (-80 to 10), `ampGainDb` (0 to 40), `attenuationDb` (0 to 140),
`returnAttenuationDb` (0 to 140, **additional** reverse-path loss),
`frequencyOffsetHz` (-20000 to 20000), `filterCutoffHz` (3000 to 35000),
and `seed` (integer from 1 to 4294967295). Other fields or out-of-range
values are rejected. The default configuration succeeds; e.g.
`{"attenuationDb": 100}` or `{"frequencyOffsetHz": 2500}` disrupts the data
packet, while `{"returnAttenuationDb": 65}` loses the ACK while the forward
packet succeeds for the default seed.

The returned object contains `schemaVersion`, the effective `settings`,
`forward`, `reverse` and `ackReceived`. Each transmission result includes
stage powers, modeled signal `rxPowerDbm`, `snrDb`, `decoded`, `reason`, and
`payload`. No ACK is sent if forward decoding fails, so `reverse` is `None`.
Otherwise the ACK is separately encoded and decoded on the return path.
Identical settings and seed produce identical output. Each call is isolated;
the default timeout is 30 seconds, with a maximum of 60. Invalid options from
the model and execution failures raise `FluxBenchError`; invalid Python
arguments raise `ValueError`.
