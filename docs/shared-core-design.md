# FluxBot One and the shared project core

## Page 1 of 2 — What the file must describe

An engineer selecting a battery for a radio-controlled two-wheel robot needs to
answer two questions. Does the controller still have enough supply voltage when
a wheel jams? Can the base station still command a safe stop? FluxBot One is a
single test case for both questions. All numbers below are simulation inputs
chosen for the example. There are no measured devices or safety claims.

The battery is a 4.2 V source with 0.3 Ω series resistance. A protective switch
feeds a motor driver and a regulator with a 3.3 V input requirement. A current
probe observes the combined load. A synthetic load change from 0.4 A to 3.5 A
models a jam at 6 ms. The DC operating points should be 4.08 V and 3.15 V.
A failed voltage requirement is useful evidence. It does not establish when a
particular controller resets. A transient model of the regulator and measurements
would be necessary for that conclusion.

An STM32 controls two geared wheels and samples two encoders and an IMU.
It expects a heartbeat over a 2.4 GHz link. A missed heartbeat beyond the
watchdog deadline should disable the driver. Model the loss of range with
a scheduled drop in transmitted amplitude at 3 ms. Measure received power
on the same timeline as the battery. Preserve the watchdog interval, firmware
identity, wheel geometry, payload, sensors, interconnections and protective
devices even when a runtime cannot execute them.

One JSON document carries the project identity, seed, duration, independent
step periods, events, typed parameters and requirements. Every domain owns a
versioned model with a source and a SHA-256 digest of its canonical JSON.
Every dimensional input has a unit. Digital counts, identities and versions
are dimensionless. Connections use component identifiers. The document owns
its input data. Opening it never imports code, follows links, executes a
netlist or installs an engine. A digest detects a change but cannot establish
the author's identity.

Existing Workbench, Studio, robot and RF World exports must round-trip without
discarding fields or changing saved noise defaults. Retain the source document
inside the converted project. Preserve untranslatable behavior explicitly and
let the original tool reopen the exact data. Never invent motor parameters,
wiring or validation evidence when converting an older design.

<div style="break-after: page"></div>

## Page 2 of 2 — Execution and evidence

A single engine contract covers capabilities, model load, seed, advance to an
absolute time, snapshot, restore and reset. The coordinator uses integer
nanoseconds. At each boundary it first advances the relevant engines using
the previous inputs, then applies events in document order. An event cuts
the affected step without moving subsequent periodic deadlines. Always
include the final partial step. Sorting by domain stabilizes simultaneous
output order. A replay uses the same inputs, tool builds, clocks and seed.

The first electronics adapter creates a bounded DC deck from numerical
parameters and runs the installed ngspice in batch mode. Its state is the
last load and simulation time. The RF adapter uses the existing RF World
and its seeded virtual radios. Its snapshot includes sample cursors and
random state. A steady transmitter produces a fixed complex waveform on
each interval. The test compares power with squared amplitude on an ideal
link. Neither adapter models packet decoding, thermal behavior or motion.
Their distinct clocks exercise synchronization without implying physical
feedback between the domains.

Each observation identifies the time, engine, source, model digest, physical
unit, simulated value, uncertainty and trust level. Unknown uncertainty stays
null. All example models start at V0. Apply a declared threshold only to the
matching observable. A missing comparison remains unchecked. An unavailable
model is unsupported. Only a complete set of passing checks can pass the
project. A recorded failure remains visible alongside missing evidence.

Use the same operations in Python and the command line for import, inspection,
execution and report generation. Keep the existing domain tools available.
A user should be able to reproduce a shared project report without a browser.
Use a positive control with only supported models to exercise a passing run
and keep the full four-domain example honest about missing engines.

FMI 3 Co-Simulation is a candidate for later third-party engines. An FMU can
include native binaries and optional state serialization. FluxBot One requires
safe loading and repeatable restoration. Reject external FMUs for this run
until an isolated host, a licensed reference FMU and a tested state contract
are available. Do not unpack or load arbitrary native modules as a fallback.
