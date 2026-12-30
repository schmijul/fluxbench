# Running a shared project

See the [two-page design](shared-core-design.md) and [FluxBot One](../examples/fluxbot-one.json).
These examples use simulated inputs. No component has been measured.

From the checkout use Python 3.10 or later with NumPy and an installed ngspice.
Set `FLUXBENCH_NGSPICE` to an absolute executable path if needed.
The adapter calls the local command in batch mode. FluxBench does not copy
the solver, distribute external models or import user SPICE commands.
The development host used Debian ngspice 44.2. Its copyright file lists
BSD-3-Clause and additional licenses for individual components. Check the
installed package notices before any redistribution.

```sh
export PYTHONPATH=python
python3 -m fluxbench project convert dist/examples/fir.fluxbench.json > converted.json
python3 -m fluxbench project inspect examples/fluxbot-one.json
python3 -m fluxbench project run examples/fluxbot-one.json > result.json
```

The example intentionally returns **exit 1**. The first interval after 3 ms
has 0.0025 mW received power against a minimum of 0.01 mW. The first interval
after 6 ms has 3.15 V against a minimum of 3.3 V. With the default periods
those observations end at 3.75 ms and 7 ms. The two faults are independent
scheduled inputs. No measured range, watchdog behavior or mechanical motion
is inferred. A missing comparison or unsupported domain cannot pass.
A failed requirement takes precedence over unchecked or unsupported rows.
Exit 2 indicates no failing comparison but incomplete coverage, or an input
error. Inspect stderr for input errors. Only a complete passing run exits 0.

For the same report in a fresh directory, use either existing runner.

```sh
python3 -m fluxbench run examples/fluxbot-one.json --backend shared --out bot-python
node cli/fluxbench.mjs run examples/fluxbot-one.json --backend shared --out bot-node
```

Both also accept `--backend fpga` or `--backend sil` for their original inputs.
The installed Python command is `fluxbench`. In local Studio open **Project →
Shared project**, select JSON and choose Inspect, Convert or Run. Download
returns the canonical JSON for the same Python operation without modifying
the currently open Studio workspace. The local service has a 4 MiB JSON
request budget including encoding overhead. CLI input files may be up to
16 MB. Node uses `FLUXBENCH_PYTHON` or `python3`. Use the direct Python CLI
for headless operation without Node. These operations apply to shared projects.
Original editors and service-specific tools remain separate.

## Original v1 model contract

`fluxbench.shared.v1` uses integer nanoseconds for `duration_ns`, `step_ns`
and `at_ns`. A project has a seed, name, domain map, ordered events and
component connections. Connections record topology only. Each v1 model
has a source and SHA-256 over the model without its `sha256` field, using
`shared.encode` (sorted keys, compact JSON, ASCII escaping, finite numbers).
The report also hashes the entire project. Digests do not convey trust.

| Domain | Inputs and units | Observable |
| --- | --- | --- |
| electronics | voltage V, resistance ohm, load A | DC bus voltage V |
| radio | rate Hz, frequency Hz, amplitude sqrt(mW), optional snr dB | Mean received power mW |
| firmware | watchdog ms | Stop flag, unsupported |
| robotics | track m, wheel_radius m, payload kg | Speed m/s, unsupported |

The file uses exact unit strings. The optional `minimum` has the observable's
unit. Component keys are local to the domain. Use `domain.component` in
connections. A change to load or amplitude cuts that domain's current
interval. At a shared boundary finish all due intervals before applying
events in file order. The last same-port event wins. RF counts use the
difference between cumulative integer sample counts. Select intervals
containing at least one sample. Budgets are 64 events, 1,000 full steps
per domain and two million total RF samples. Reproducibility compares
repetitions with the same seed, build and schedule. Changing the schedule
changes which intervals are reported.

```python
from fluxbench import shared

p = shared.load("examples/fluxbot-one.json")
p["domains"]["electronics"]["parameters"]["resistance"]["value"] = 0.1
p = shared.seal(p)  # Only after reviewing the edit
report = shared.execute("run", p)
for row in report["results"]:
    print(row["time_ns"], row["domain"], row["value"], row["unit"], row["status"])
```

`shared.engine(domain)` returns a synchronous adapter. Call `load(model)`,
`seed(integer)`, `step(absolute_ns)`, `apply(port, value)`, `snapshot()`,
`restore(snapshot)`, `reset()` and `capabilities()`. Snapshots are trusted
in-memory objects. The electronics adapter caches distinct DC loads. The
RF adapter keeps the actual world, channel RNG and sample cursors.
`fluxbench.results.v1` carries a per-domain source and model hash, engine,
time, unit, value, status, simulated flag, trust and uncertainty. V0 means
idealized. Null uncertainty means unknown. No solver tolerance is presented
as measurement uncertainty.

## Shared v2 and result v2

[RC radio](../examples/rc-radio.json) connects a simulated 2 V, 1 kΩ,
1 µF circuit to a 915 MHz transmitter. Run it from the checkout with

```sh
PYTHONPATH=python python3 -m fluxbench project run examples/rc-radio.json
```

Expect exit 2 because the example has no acceptance limits. At 1, 2 and
3 ms the simulated probe reads about 1.26424, 1.72933 and 1.90043 V.
The corresponding receiver powers are 0, 0.39958 and 0.74765 FS².
The first interval uses the configured initial amplitude. After each
voltage observation the next interval uses that voltage times the gain.
The scheduler splits an RF interval at each source boundary, finishes
both previous intervals, then updates the held input.

```json
{"from":"electronics.bus_voltage","to":"radio.amplitude","gain":{"value":0.5,"unit":"FS/V"}}
```

This is the supported direction for signal connections. A second driver,
an amplitude event on a driven port or a different gain unit is invalid.
With a v1 carrier the gain unit is `sqrt(mW)/V`. List connections still
record topology. Native v1 documents keep their v1 behavior and results.
Use `shared.seal` after reviewing any edits to a native v2 model.

* Electronics version 2 takes a `circuit` with `mode` (`op` or `transient`),
  a voltage `probe` and up to 128 two-terminal parts. Each part has an
  `id`, nodes `a` and `b` (ground is `"0"`) and a numeric `value`.
  Prefixes R, C, V and I mean ohms, farads, volts and amperes respectively.
  An optional `circuit.load` names a current source whose value comes from
  `parameters.load` in A. The generated ngspice deck uses internal names.
  Transients start with zero capacitor voltage. Each interval starts a new
  integration with the saved voltage across each capacitor from a to b
  and a maximum internal step of 1/1024 of the interval. Snapshots retain
  those physical states. Solver integration history is restarted.
* Radio version 2 embeds the JSON from `World.save()` as `world`. Name
  one `receiver` and supply a repeating sequence of [I,Q] pairs in
  `stimuli` for each linked transmitter. Each step sends one burst per
  transmitter and continues the waveform at its previous position.
  The project seed takes precedence over the embedded seed. Set
  `parameters.amplitude` in FS. The report gives mean squared digital
  receiver magnitude in `FS^2` after the receiver chain. Use the adapter's
  `samples` for the latest complex block.

## Imported projects

Workbench v1, Studio v1/v2, robot-design v1 and RF World v1–v4 convert to a
domain index plus the original JSON data. `shared.original(converted)`
recovers old settings, scripts and versions. Running a conversion, including
an older v1 envelope, produces v2 results. The Node bridge is needed for
Workbench and Studio. Conversion never runs project scripts.

* Workbench uses wired DC sources, resistors and capacitors for the
  operating point. Connected free-space paths use a steady carrier with
  directional gains and input feed loss. Power is reported before RX feed.
* Studio runs the saved circuit analysis through ngspice. If that analysis
  cannot run, a separate operating point may still be available. The
  original analysis error remains in the unsupported list.
* RF World saves configuration without a waveform. The probe sends 1,024
  unit samples on each transmitter and reports the first 1,024 samples'
  mean squared magnitude for each receiver.
* Excluded components, modules, scripts and robotics are listed under
  `unsupported`. Values without acceptance limits remain `not checked`.
  See the [headless operation inventory](operation-gaps.md) for F-25.

## FMI decision

[Functional Mock-up Interface 3.0](https://fmi-standard.org/docs/3.0/) offers
Co-Simulation communication points and optional FMU state operations.
The proposed host must isolate native code, handle early return and
enforce snapshot support for deterministic rollback. Current HDL isolation
does not implement that host. There is no reviewed reference FMU with
redistribution and state support in this checkout. Reject FMU paths before
opening archives. Reconsider after isolation, license review and a repeated
restore test against an independent trajectory. No FMU was executed.

## Shared project v3 and result v3

Use `shared.V3` to reproduce v3 simulations. Updating
the top-level format explicitly opts a native v1 or v2 project into these
semantics. Existing files retain the original per-burst noise behavior.
Converted archives are still batch jobs with the result v2 format.

### Constant receiver noise

In v3 the configured initial amplitude defines the nominal signal level.
At 10 dB SNR, a 1 √mW ideal carrier sets a 0.1 mW noise floor. Reducing
the amplitude to 0.1 √mW by event or connection gives −10 dB SNR. An
event at time zero changes the first transmission, leaving the reference
unchanged. For a silent startup, configure a positive nominal amplitude
and apply a zero event at time zero.

For a stored AWGN, Rayleigh or Rician path, set `channel.signal_power`
to a positive reference in received mW. This is required for variable
envelopes, including nonzero idle residue, and recommended for front-end
distortions. With a constant active envelope (relative tolerance 1e-12),
the default is the mean squared magnitude of all nonzero pairs in the
complete repeating stimulus, multiplied by nominal amplitude squared and
by `10 ** ((tx_full_scale_dbm + tx_gain_db - path_loss_db) / 10)`.
This idealized reference ignores clipping, filtering and instantaneous
fading. A missing positive reference makes the noisy run unchecked. The
channel adds its noise before the RX front end. A v3 project does not
change the embedded World on disk. Standalone adapter tests must pass
`shared.engine("radio", project_format=shared.V3)` for the v3 contract.
Calling the factory without a project format retains the original
standalone RF World behavior.

### Registering an adapter

Import a trusted Python module containing an engine class before loading
the project. The JSON file cannot request a Python import. A test-only
example also appears in `tests/python/test_graph_contract.py`.

```python
from fluxbench.engines import Engine, register_engine

@register_engine
class Resistor(Engine):
    domain, name = "shunt", "Ideal shunt"
    parameter_units = {"voltage": "V", "resistance": "ohm"}
    input_ports = ("voltage",)
    output = ("current", "A")

    @classmethod
    def validate(cls, model):
        if model["parameters"]["resistance"]["value"] <= 0:
            raise ValueError("Expected positive resistance")

    def _advance(self, until_ns):
        return self.params["voltage"] / self.params["resistance"]
```

All declared parameters are required. Each is a finite quantity with the
declared unit. Only `input_ports` accept events or connections. Override
`accepts(cls, port, value)` to constrain the default ±1e12 input range.
The model `version` defaults to 1. New firmware and robotics adapters
must choose version 2 or later because version 1 describes inert models.
Use `extra_fields` for additional required model fields validated by
`validate`. These fields are local to the adapter. Only the envelope keys
`version`, `source`, `parameters`, `step_ns`, `sha256`, `minimum` and
`components` are reserved. The output is one finite real scalar per adapter.
Integer and floating-point scalars, including NumPy equivalents, become
native Python numbers before gain multiplication and JSON encoding.
Only a port with output unit `bool` may emit a Boolean. Its signal is
encoded as numeric 0 or 1. Arrays, complex or nonfinite outputs leave
the calculation unchecked. Input quantities still require JSON numbers.
A writable `bool` input requires numeric 0 or 1. Restore, snapshot and
reset are inherited for Python state. Override these methods for external
solver state.

A connection names a registered output and a writable input. Its gain
unit must be the exact input unit followed by a slash and the output
unit, for example `A/V` or `V/V`. Each input accepts at most one driver.
A source clock boundary or event ends the current interval on every
downstream adapter, including those in chains and cycles. Each adapter
reports its result for the old inputs before new values are applied.
Feedback therefore has one communication interval of delay. Failed
sources invalidate subsequent downstream results.


## Shared project and result v4

New projects use `shared.FORMAT` (fluxbench.shared.v4). Radio reference
behavior carries over from v3. Earlier formats retain their step semantics.
The one exception to sample and hold in v4 is the complete FluxBot bus
loop. Battery drives both motor buses, both currents feed their respective
bridge inputs and bridge draw feeds battery load, all with unit gains.
A different gain in this topology yields an unchecked result.

At each boundary, integrate charge and heat once using the preceding
load. Evaluate the affine pack law with cached ngspice solves at 0 and
1 A. Bisect V + R × draw(V) − Voc on [0, Voc] with held duty and wheel
speeds. The load uses continuous winding currents before shunt rounding.
Require residual below 1e-10 V in 64 iterations. On failure all four
outputs are null and marked `not checked`. The group allows 25,000
steps per engine for the 20 µs resolution check.

Other cycles retain a hold per connection. In FluxBot these include the
motor / wheel back EMF path, rail / supervisor / firmware / bridge path,
and motion / receiver / heartbeat / controller path. They include dynamic
state. Arbitrary user feedback, including purely algebraic loops between
custom adapters, partial motor networks or a source and external load,
gets no simultaneous solution. Keep other instantaneous electrical loops
within a single ngspice circuit.
