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

## Model contract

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

## Compatibility and FMI decision

Workbench v1, Studio v1/v2, robot-design v1 and RF World v1–v4 convert to a
domain index plus the original JSON data. `shared.original(converted)`
recovers the data including old settings, scripts and versions. Conversion
does not run scripts, validate every legacy field or invent equivalents for
a legacy circuit. Execute those designs in their original runners. The shared
runner returns unsupported evidence per imported domain.

[Functional Mock-up Interface 3.0](https://fmi-standard.org/docs/3.0/) offers
Co-Simulation communication points and optional FMU state operations.
The proposed host must isolate native code, handle early return and
enforce snapshot support for deterministic rollback. Current HDL isolation
does not implement that host. There is no reviewed reference FMU with
redistribution and state support in this checkout. Reject FMU paths before
opening archives. Reconsider after isolation, license review and a repeated
restore test against an independent trajectory. No FMU was executed.
