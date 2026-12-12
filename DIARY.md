# FPGA MVP diary

- Started the FPGA feature branch at public main `75ab7fe`. Inspected the existing Canvas scene, catalog, directed wire validation, sketch runtime and monitor. The optional native architecture keeps static browser use and existing sketches available.
- Defined the synthesizable HDL port contract, request/result shapes and four independent work areas in `docs/fpga-mvp.md`.
- Integrated the new parts and checked the directed I/Q and GPIO connections. The local HTTP runner invokes Verilator with the fixed HDL testbench. FPGA Studio imports recorded vectors, retains the HDL and settings with the board, and shows time traces, signed spectra and GPIO by cycle.
- Ran `node --test` with Verilator 5.032 on PATH. All 24 tests passed, including actual compilation, signed I/Q edges, reset, invalid HDL, known FIR vectors and an intentional comparator mismatch.
- Completed a real Chromium session at desktop and mobile widths. The two-tone FIR matched 256 samples across 262 cycles. CSV and sc16 import, preservation on malformed CSV, output plots, and applying captured GPIO to the workbench passed. The existing RF preview also ran. The Firefox run stalled in the Cloud browser environment.
- Prepared the merge with English quickstarts, an HDL and I/Q guide, the technical reference, and a prioritized roadmap. Captured the actual FIR circuit, editor and verified run in Chromium for the screenshots and GIF. Checked relative documentation links.

## Portable workbench and native runners

- Integrated versioned project exchange, printable wiring SVG and cable CSV. Imported FPGA settings are refreshed even when the new project keeps the same part ID.
- Added a shared CLI for FPGA, Uno firmware SIL and lab jobs. The portable FIR matched 256 samples in 262 cycles. The Python and C++ firmware traces matched, and the wrong-pin firmware failed at the acknowledgment deadline.
- The full local suite passed all 70 tests on Node 22.22.0 with Verilator and the pinned Uno toolchain. Chromium passed at desktop and mobile widths, including project exchange and the deliberate reference mismatch.
- The lab CLI recorded pending physical evidence after all 15 synthetic checks passed. Worker tests cover failed recovery, interrupted subprocesses and observer errors. The commissioned device run depends on the target image and bench.

## Virtual electronics bench: Arduino Blink

- Kept the virtual bench focused on experimenting without access to parts: wire a circuit, observe a signal, change a sketch and run it again. Branched from PR #2 to reuse portable project files without changing `main` or the PR branch.
- Reused the digital sketch interpreter, circuit solver and Signal Monitor. The first example starts with an open LED return; the learner can compare D13 and the indicator before and after connecting ground. This is a logic model, not an analog circuit or current measurement.
- Preserved the existing RF project and local FPGA Studio; added a separate empty bench as a starting point for original experiments. Next product slice: choose arbitrary signals to probe from an original circuit, rather than only the guided Blink example.
- Verified with `npm test` (65 passed, 5 optional-toolchain skips) and the static Blink browser smoke at 1440×1000 and 390×850 in Chromium, including dirty-cancel, save, export and re-import. Verified the FIR example still opens and stays in FPGA Studio; did not run native HDL here. Firefox was unavailable in this environment.

## Virtual Bench v1: build and probe your own circuit

- Stacked on PR #2. A fresh browser opens an Untitled bench rather than a demo. Add parts and wire an original experiment on the canvas or with keyboard-accessible pin selectors. Blink, Button and LED, RF Control, and FPGA FIR are still explicit examples.
- Bench Tools probes digital logic and shows a sampled trace, not voltage, current, or hardware timing. The Arduino sketch sees live push-button toggles without restarting. Toggles are cleared on stop or project replacement, never written to the project, and do not affect native FPGA captures.
- Verified project export and re-import, including wiring and sketch preservation. With pinned Verilator 5.032, Node tests passed 73 of 74, with optional Arduino SIL skipped. Chromium passed the virtual bench, Blink, RF Control and FIR checks at desktop and mobile widths. Firefox verification is pending.

## Electronics preflight

- Added `verify` to run a versioned suite of FPGA and Uno tests. A deliberate failure passes the suite case when the first failed check and optional signal match the manifest.
- Ran the four-case preflight with real Verilator, Arduino CLI, avr8js and both host languages. Checked the offline report at desktop and mobile widths and verified links to the run evidence. CI runs the same suite and archives its report.
- Confirmed that the browser job on `main` already fixes Firefox startup. The hosted Firefox runs passed RF and FIR smoke tests, Virtual Bench and Blink at both viewport sizes.

## 2026-12-08 · Browser and native release candidate

- Merged [the verification suite](https://github.com/schmijul/fluxbench/pull/5) at `e2a48d1`. A clean checkout and a [GitHub-hosted run](https://github.com/schmijul/fluxbench/actions/runs/48014744431/job/147300953368) agreed on four cases. The FIR matched 256 I/Q pairs in 262 cycles. The Python and C++ hosts received the compiled Uno firmware's acknowledgment. The wrong-pin fixture failed at `sil-handshake-ack` on `usrp.pin.FP0.1`, as expected.
- Reproduce the native baseline with `git checkout e2a48d1` in a fresh clone. Install the [verification tools](docs/verification.md), then run `node cli/fluxbench.mjs verify examples/verification/preflight.fluxbench-suite.json`. The local JUnit file recorded four cases with zero failures and errors. All ten links in the local HTML report opened nonempty artifacts.
- The Blink walkthrough now exposes the LED state beside D13. The [browser regression](tests/browser/blink_bench.py) tests the missing ground, repair, removal and reconnection under the Pages path. A local Chromium run passed at 1440 × 1000 and 390 × 850. The [publishing guide](docs/browser-demo-publishing.md) gives the same test for a deployed URL.
- Release decision: the local candidate is ready. The [publication attempt](https://github.com/schmijul/fluxbench/actions/runs/48014863644) stopped at Pages configuration. The next release checks are to enable Pages, test the deployed URL, and observe two first-time users diagnosing the dark LED. For each attempt, record time to diagnosis, hints needed, and whether reconnecting ground restored the blink. Physical phone and USRP checks remain open.

## Bench-first layout and jumper routing

- Made the top view the digital bench default, with the perspective view still available, and moved the component picker, detailed controls, and signal history behind explicit controls.
- Routed top-view jumpers orthogonally from real pin anchors and kept the existing directed connection graph. A compact live button and the selected digital probe state remain visible with the tools closed. This is still a digital workbench, not modeled breadboard rows or analog circuit simulation.

## Integrated breadboard experiment and Python API

- Integrate the tested direct-manipulation breadboard as a Workbench tab with an isolated state, rather than a separate teaser page. Existing saved projects and optional 3D, RF and HDL modes stay in their own views.
- A single digital session drives the browser and the Python bridge: button pressed, D13 high, LED on; split ground rail, D13 still high, LED off; restore ground, LED on. No electrical values are inferred.

## Virtual RF link

- Add a separate RF Link view from the Workbench tabs and USRP inspector. Preserve the existing scalar cable model, project state and FPGA/I/Q workflow.
- Target one configurable BPSK chain with filter, linear gain, seeded noise, path loss and carrier offset. Measure signal power at each stage. Decode data and the return ACK independently, including a return-only fault. Expose the same model through the local Python bridge; no real hardware is accessed.
- Local checks: Node 91 passed plus five optional skips; Python 15 passed plus native Verilator skip. Chromium desktop and mobile cover nominal link, weak signal, offset at the same RX power, ACK-only failure, actual touch/keyboard, and loading-fragment retry. Baseline signal-only RX is -45.42 dBm; the weak preset is -110.42 dBm; 2.5 kHz offset fails at the unchanged high-SNR power. Hosted Chromium, Firefox and native verification remain merge gates.

## Static RF power from Python

- Added a bounded, local runner for the versioned workbench project. It calls the same solver as the browser and exposes RX, filter input, air path, and cable readings keyed by project IDs. It does not execute sketches or backends.
- The existing wired project returns −18 dBm at RX. Local bridge checks cover normalized IDs, ignored duplicate cables, inert sketch/backend fields, invalid schemas, and request limits. The directional fixture adds angle, feeder-loss, and invalid-geometry checks.

## Click to measure (Workbench)
- Approved interaction: the first RX level is visible without an extra mode; click a cable or pin to read it, then pin one comparison. Workbench RF readings are simulated scalar power. Digital reads actual supported logic, not voltage. UHD SC16 replay remains a separate sampled experiment.
- Check normal selection, wire editing, direct tap, keyboard equivalence and removal/stopped states. Demonstrate using a real mobile-sized view and a configured lossy cable/filter, not a canned measurement overlay.

- Mobile portrait acceptance: running RX −18.0 dBm inline; tap two points and pin one for a live difference. Tests cover true canvas touch, desktop pointer, keyboard position and outcomes after disconnect.

## Directional free-space power budget

- A single RF Link component represents two independently configurable antenna ends and a direct far-field path; its ordinary IN/OUT can connect to any compatible Workbench scalar RF stage. Geometry is explicit in meters, not canvas pixels. Cables are separate and use the existing dB-per-meter model.
- Implementation lane ownership: pure model and solver, Workbench UI, and bounded Python CLI bridge all start at 25f5761. The shared portable example is `dist/examples/free-space-link.fluxbench.json`. Integration gate: same imported project and both independent frontend/headless readings, no regressions in existing RF/digital workflows, desktop/mobile tests, independent review and GitHub CI before merge.
- No reflection, live or replayed waveforms, arbitrary code execution, hardware or calibrated antenna claims. This is a modeled carrier power budget.
- Integration retains RF cabling in CSV/SVG and marks the virtual air-path ports as uncharacterized; no pinout is fabricated. Astra's first pass caught invalid imported TX power silently falling back to 0 dBm before the new model; added a regression and scoped warning/unavailable path while retaining older wired behavior. The free-space browser checks run in the existing Chromium/Firefox RF CI entry point.

## Experiment integrity review follow-up

- SIL records how far the Uno actually ran. A successful host handshake can be followed by a bounded check interval without more host commands. A released ACK is not reported as driven HIGH, and a check outside that interval cannot count as an observed failure.
- FIR runs no longer claim reference verification with zero input pairs. Real Verilator reproduced a pass with 256 pairs and an explicitly unverified result with a disconnected source.
- RF project files preserve replay source identity, transmitter and sample rate. External SC16 bytes stay out of shared projects: reopen requires an exact matching file instead of substituting the bundled demo. A successful bundled run persists the actual transmitter.
- The directed GPIO model uses one drive decision for check, trace, LED and enable. Conflicting drivers do not activate a load, and switching to input releases the strong drive without losing the latch. This does not add analog or physical-device simulation.
- Added regressions for all four behaviors, including compiled Uno firmware, real Verilator, RF reattachment in a fresh browser, and order-independent GPIO conflicts through the browser and Python APIs. Browser CI also exercises the RF source round trip.
