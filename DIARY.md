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

## Own I/Q sources in the Workbench and more IQ Explorer stages (2026-12-14)

- Request: in the normal Lab (Workbench, `dist/index.html` + `dist/app.js`), use own I/Q data. Today only a local SC16 file or the bundled 20/220 kHz SC16 tones. The user chose all three: more file formats (as in IQ Explorer), typed/pasted I,Q pairs, generated custom tones.
- Request: the IQ Explorer (`dist/studio/stream*.mjs`) offers only "Low-pass + gain", echo, Lab wiring, bypass. The user chose: HP/BP/band-stop with center/width, taps and window; custom FIR taps; frequency shift (NCO); a chain of several stages.
- Split into two independent lanes run by Sonnet builder subagents (user asked for Sonnet subagents): lane A = IQ Explorer stages, lane B = Workbench I/Q sources. Disjoint files; lane B may import `stream-files.mjs` read-only.
- Lane B (Workbench sources):
  - Added `dist/rf-link/iq-source.mjs` (pure: `parsePairs`, `generateTones`, `samplesToSc16`, `pairsToSc16`, limits) and wired it into `dist/bench/iq-probe-view.mjs` and `dist/index.html`. Replay internals are unchanged: everything ends as SC16 bytes (int16 LE interleaved, max 8,192 pairs, capacity of `createWorkbenchIqSession`). Float to SC16 uses x*32768, round, clamp; pairs with |I| or |Q| > 1 are counted and shown in `#iqSourceNote` (exactly +1.0 is not reported as clipping).
  - Files: single `.sc16/.iq/.bin` keep the old path; CF32, CI16, NumPy, CSV and SigMF pairs go through `readCapture` from `stream-files.mjs` (not modified). The fingerprint is SHA-256 of the recording (data) file, so the fingerprint-only rule and exact-file reattachment are unchanged. A SigMF sample rate is applied to the rate field unless a saved project is being reattached (then the saved rate wins).
  - Project: schema version stays 1; `rfReplay.source` additionally accepts `pairs` (`pairs: [[i,q],...]`, up to 4,096) and `tones` (`length`, `tones: [{frequencyHz, amplitudeDbfs, phaseDeg}]`, up to 8). Codec drops unknown fields, so file sources never carry values. Old projects open unchanged; an old build would reject the new sources (clear `rfReplay.source` error) rather than falling back to the bundled demo. Tone Nyquist is checked at generation (start/apply), not in the codec, so changing the rate cannot make a saved project unreadable.
  - Tones are complex `a*exp(j(2*pi*f*n/fs+phi))`, 0 dBFS = unit complex, like the IQ Explorer. Demo preset uses -11.224 dBFS (= 9000/32768) and matches the bundled SC16 within 6 LSB.
  - Not done: loop/repeat. The bundled replay does not loop either (it ends at "End of file"), so no loop option was added.
  - Mistake corrected: first used nested `<details>` for the two new inputs; existing browser tests click `#iqSourceSettings summary`, which would match several elements (Playwright strict mode). Switched to `<fieldset>`/`<legend>`. Also the first demo amplitude -11.2 dBFS differed by up to 50 LSB from the bundled bytes; -11.224 fixes it. I ran `git stash` once to get a baseline, which briefly reverted the other lane's tracked files (restored with `stash pop`; do not repeat).
  - Tests: new `tests/project/iq-source.test.mjs` (pair parsing, clipping, FFT/DFT peaks and amplitude, phase, validation, CF32/SC16/CSV/SigMF/NumPy conversion, project round trip, old-project compat, fingerprint-only for files). Extended `tests/browser/rf_replay_project.py` with `exercise_own_sources` and renamed the file label there. Full `node --test`: 356 tests, 337 pass, 1 fail, 18 skipped; the failure is `tests/studio/hardware.test.mjs` "do not infer EVM, BER or costs from a model name", which concerns `hardware-model.mjs` and not these files (pre-existing/other area, not investigated). Playwright is not installed in this environment, so no browser test (including the new case) was run; `node --check` and `py_compile` only.
- Lane A (IQ Explorer): added a stage chain (max 16) replacing the single "Signal path" choice (Processing chain / Workbench RF wiring / Bypass). New `dist/studio/stream-chain.mjs` holds stage defaults, strict sanitizing (all-or-nothing per chain, falls back to the default chain), legacy migration (`route: filter|echo` with width/gain/echo/delay/phase become equivalent stages), `parseTaps`, `groupDelay` and `chainNodes` (used by the worker). `stream-core.mjs`: `filter()` gained `taps`, `window`, `invert` (swaps pass and stop gain, so high-pass and band-stop share the code and keep the 80 dB floor) and a shared `fir()` convolver; new kinds `fir` (custom complex taps) and `shift` (NCO from the absolute sample index). The default 65-tap Hamming path is bit-identical (SHA-1 of a probe output compared before and after the refactor); `labFrame` delay 32 untouched. Echo stage = path node + sum node, probe on the sum. UI: per-stage editor with reorder/remove, tap textarea and file loader.
  - Gotchas: the window formula keeps `cos(pi*k/m)` with m=(taps-1)/2 so the Hamming default matches `pi*k/32` to the last bit. My first FFT peak test subsampled the DFT and aliased (bin 717); use `spectrum()`. Another agent's `git stash` briefly removed my working-tree edits; they came back after the stash pop.
  - Tests: new `tests/studio/stream-stages.test.mjs` (9 tests: four filter types, windows/taps, custom taps vs convolution, parsing, shift bin and block continuity, chain order, echo, legacy migration bit-identical, strict sanitizing). Full `node --test`: 356 tests, 337 pass, 1 fail (`hardware.test.mjs` "do not infer EVM, BER or costs from a model name", unrelated to the IQ Explorer, not touched), 18 skipped. Browser tests not run (Playwright not installed); `tests/browser/studio.py` only selects route `lab`, which still exists.
- Integration check (main session):
  - `node --test`: 356 tests, 337 pass, 18 skip, 1 fail. The failure is `tests/studio/hardware.test.mjs` "do not infer EVM, BER or costs from a model name", and it fails identically on clean HEAD d2b44e1, so it is not caused by this work.
  - Playwright was not installed. I set it up in a throwaway venv and ran these in Chromium and Firefox: `studio.py`, `rf_replay_project.py`, `uhd_replay.py`, `workbench_iq_probe.py`. All pass.
  - The new `exercise_own_sources` case first failed in Chromium only. The 2048-pair tone replay is paced and takes longer than Playwright's 5 s default. I saved the tones with length 512 instead, which also checks that the length persists. It then passed twice in a row in each browser.
  - Added a chain-editor case to `tests/browser/studio.py`: set high-pass, add a shift stage, move it up, remove it, check the probe path labels and that no error notice appears.
  - Tests that also fail on clean HEAD, so they predate this work:
    - `studio_offline.py` in Chromium stops at `#status` "Check settings" instead of "Ready". This is the open "Chromium local HTML" to-do item; Firefox passes in en-US and de-DE at 390 and 1440 px.
    - `smoke.py` needs local Verilator, which is not installed here.
  - UI polish from screenshots at 390 px: the Workbench tone rows got column labels, and the Explorer filter type and window selects now show readable names instead of raw values.

## 2026-12-16: Direct Touchstone input from Python
- Studio already imports Touchstone and applies complex S21 to OFDM. Added a bounded
  local .s2p helper for Python to construct the same network without manual JSON.
- Verified one identical synthetic file in mobile Chromium and Python: 2 dB
  insertion loss at 2450 MHz, 38 dB at 2540 MHz, and 6.186% RMS EVM with the
  network attached in both paths. No Heaviside-specific connection or Lab component.

- Added opt-in timed voltage input/ADC completion and digital output trace to the existing native Uno wrapper. Compiled the standard D5/A0 fixture; real PWM cycles and each returned value matched the RC callback, with identical PWM and zero ADC codes for the grounded reference. No browser path or old handshake changed.
## 2026-12-21: Workbench DC electronics lane

- Added Workbench R/C/V parts, actual wire-to-net conversion and a Circuit DC
  measurement panel backed by the existing Studio solver.
- Verified loaded and unloaded divider values, wiring diagnostics, Uno A0/D5
  endpoint topology and exact RC event-sampling behavior in Node.
- The RC helper is a separate ideal one-pole model for firmware integration;
  no general transient simulation, arbitrary breadboard routing or hardware
  accuracy is claimed.
- Real Chromium accepted the saved project, measured 2.500 V / 0.250 mA,
  and showed 5.000 V after removing the return wire through the Workbench.
  Added a Python bridge over the same solver with positive and fault cases.

## 2026-12-21: Electronics, firmware and 3D robotics integration
- Started three separately owned branches from the same verified main revision, with no change to the RF PR.
- Common trace: monotonic relative integer microseconds; source, quantity, unit, value; firmware also records exact CPU cycles for ADC apertures and edges.
- Integration fixture compares actual compiled PWM/ADC on D5→1 kΩ→A0 (1 µF to GND) with D5 isolated and RC input grounded. The negative control must preserve PWM, not rely on an undefined floating node. No hardware-accuracy claim.
- Verified pinned-toolchain compiled Uno integration produced real D5/A0 and D5/D6/A0/A1 events. The same 3D world drives the native controller loop; browser imports the generated replay, it does not compile firmware.

## 2026-12-22 – unified studio visual prototype

The owner selected the coherent Electronics/Robotics/RF digital workbench concept. Created `feature/unified-studio-ui` from main 5912cc1. Kept the existing simulators and data models; implemented common studio chrome and appearance state, RF Workbench focus without project replacement, new DC component renderers, and a redesigned real Robotics viewport with camera modes and inspector. The first rendering pass exposed that the DC parts had no registered model drawers (only shadows). Added them and verified the divider remains 2.500 V. Reused the existing Arduino model in the robot's close-up; isolated its painter order to avoid chassis occlusion. Cables and mechanical geometry are illustrative. The offline builder initially assumed an exact unadorned body tag and only recognized a fixed set of hash routes; preserved body class and added the RF route, and incorporated the common shell module into the normal bundle. Node and Chromium tests were rerun; the dedicated suite test is wired into the browser CI matrix. No merge or deployment.

## 2026-12-22 – replace projected robot with real WebGL

The owner noted that the projected 3D robot still looked like an unprofessional mockup. On `feature/robotics-webgl-workbench` (parent `feature/unified-studio-ui`), replaced the main renderer with real Three.js 0.180.0 mesh geometry and interactive OrbitControls. The pinned MIT package failed initial npm cache setup because the default home directory was unavailable; retry with a writable `/tmp` cache succeeded. Vendored local, reproducible bundle for static hosting with license. Added plates with actual holes and slots, hardware and PCB components, battery, sensor and curved cables. Existing behavioral dynamics drive position/heading and encoder wheel animation; the same scenarios and trace exports stay intact. Added real WebGL/fallback browser regression; verified browser capture with orbit, actual playback, top/dark views and mobile layout. Initially the technical grid was washed out from lighting, so moved to a repeating floor texture and adjusted the lighting. Geometry is illustrative, not mechanically validated or user-editable yet. No merge or deployment.

## 2026-12-22 – material rendering and clickable assemblies

The owner liked the WebGL step but asked for a more realistic rendering that can be clicked. On feature/robotics-material-inspection (parent robotics-webgl-workbench), added an independent PBR material style toggle with procedural brushed metal and rubber texture; technical mode preserves simpler matte geometry. Grouped geometry into semantic assemblies without altering simulation, added raycast picking and an equivalent keyboard-accessible selector, blue edge highlights, and part-specific readings directly from the plant frame. Capture verified a real battery click, nominal versus weak battery voltage, left motor selection, style and mobile view. Added pure inspector tests and browser assertions; created a standalone HTML preview builder with no remote assets. No main merge or deployment.

## 2026-12-22 – studio inspection render refinement

On the isolated rendering branch, refined metal and rubber roughness, added a rim light and stronger contact occlusion, improved PCB features, board mounts and connector geometry. An independent review found a detached caster mount and overlapping visual terminals; corrected them with a taller mount and a separate illustrative power terminal block. Added a studio inspection render option that hides the course visually without changing the existing plant, selectable assemblies or timing. Technical and realistic workbench modes remain. No CAD/netlist claims, merge or deployment.

## 2026-12-22 – orthographic assembly reference

On the isolated orthographic-drawing branch, generated actual top/front/side views from the mesh hierarchy rather than a second technical sketch. Same orthographic scale across all views; envelope derived by a model-local bounding box. Export a raster reference sheet from an independent renderer and preserve the original interactive model and readings. The drawing is not a dimensionally validated manufacturing model. Node tests cover nested transforms and orthographic dimensions; Chromium tests verify dialog and actual download, unchanged telemetry and fallback. No merge or deployment.

## 2026-12-22 – assembly placement in a separate design mode

Added a neutral-pose design-only mode and movable assembly pivots, X/Z-plane raycast drag, exact numeric position and yaw offsets, 5 mm/15° snap, persistent browser layout and validated JSON import/export. Restored stock transforms and unchanged run when switching to simulation. Illustrative cables are hidden in design mode and excluded from drawing clone bounds/rendering. Tested layout schema and round trips; Chromium covers actual direct dragging, altered mesh envelope/drawing, saved layout reload/import rejection, stock simulation restoration, mobile and no-WebGL fallback. Geometry remains illustrative and does not imply mounting, collision, harness, or dynamics validation. No merge or deployment.

### 2026-12-22 – Custom Robotics design project
Added a blank reusable visual component catalog and separately persisted project. Reuse seven stock assembly meshes at absolute workbench poses, independent instances, direct drag or numeric positioning, removal and confirmed clear, strict bounded versioned JSON, geometry-derived drawing with empty safeguard. Original controlled line follower and stock layout restored on mode switch; custom geometry is illustrative and not simulated or wired. No external models or new dependencies. Tests: component schema/duplicate-instance roundtrip; actual Chromium WebGL interactions and drawing export, existing stock regression.

## 2026-12-22 – Custom robotics connectivity
Implemented v2 custom-design connection persistence/import (v1 compatible), generic typed mesh-local ports and actual wire curves following part transforms, point-to-point topology checks, cascade removal and net/BOM JSON export. Existing stock simulation and original design layout remain independent. No pinout or electrical/collision/dynamics certification; generic terminal roles and limited connectivity are deliberately disclosed. Added tests for invalid endpoint links and migration plus real browser connection, transform and persistence regression.

- Robotics schematic: added a deterministic interactive block-level topology diagram to custom design, derived from the exact same typed connection data as 3D. Diagram selection and edits feed existing validator and persistence. Independent review identified overlapping horizontal rows; staggered anchors and numbered endpoint labels distinguish separate nets. No arbitrary electrical solver, vendor pinout, physical routing or Electronics workbench integration claimed.

- Shared suite design: added an explicit Electronics Workbench entrance into the same validated Robotics component/terminal graph, switching studios without copying, and refresh-only storage events across tabs. Retained existing RF/DC/stock simulation. Generic pin topology cannot be mapped to solved electrical circuits without real pin IDs, shared nets and device models; no adapter fabricated. Single-file offline Workbench omits the unavailable route. Browser regression covers actual cross-studio edits, cross-tab updates, unchanged bench and fallback.

2026-12-22 – PR #66 CI: Firefox and Chromium mobile RF probe both read the same first sample. Reproduced on Chromium 390×850: opening the measurement overlay covered the next two precomputed cable-click coordinates (hit target was measurementPanel, not canvas). Dock readings below the canvas on narrow Workbench viewports and recalculate visible cable pixels before each actual tap, retaining the ≥1.5 dB assertion and checking each hit target. Actual probe run changed −17.1 dBm to −21.5 dBm on the same cable; no solver changes. Standalone click_measure and combined rf_link Chromium desktop/mobile passed, 369 Node passed / 21 conditional skips. Hosted Firefox verification remains necessary.

2026-12-22 – PR #66 CI startup: Chromium shared-shell test saw no `data-theme` after navigating to Robotics. The shell was mounted only after constructing the WebGL context, generating environment textures and drawing the first frame; that GPU work took ~22 seconds in one local default Chromium run. Apply theme and inspector placement immediately, show the actual behavioral model using projected canvas, then asynchronously import optional WebGL after first paint. Swap to fresh canvas only on renderer initialization; keep projected fallback on unavailable renderer and keep 3D-only controls disabled until ready. Test deliberately holds the renderer request while verifying dark theme, inspector placement and actual nominal 5.82 V, then releases it and verifies normal interactions. Chromium suite uses same software WebGL flags as dedicated 3D test; no appearance timeout relaxed.
Independent review also found that a second workspace mount after WebGL initialization could clear a pending Electronics terminal or invalidate a file import. Attach only renderer state to an already active workspace, including fallback; delayed peer regression connects across the renderer startup. Chromium suite and complete 3D/fallback tests passed, exact refined shared-suite regression passed. Node 369 passed / 21 conditional skips.

2026-12-22 – PR #66 Chromium orthographic export timed out during the second drawing click (hosted SwiftShader). Previously every click synchronously allocated and force-lost a new WebGL context, cloned mesh/edge geometry, rendered all three tiles and encoded PNG. Reuse an isolated drawing renderer/materials per studio, deduplicate edge meshes within an export, snapshot model transforms, and yield before GPU work and between views. Dialog now shows real pending state with save hidden; only expose complete decoded PNG, permit cancellation, and prevent overlapping exports. Keep 2046×656 PNG, all three original depth-tested orthographic views, dimension bounds and original stock byte-equality regression. Tests await actual ready state rather than treating click completion as image completion; regression verifies immediate pending/save withheld and cancel/reopen. No rendering resolution, tolerance or physics changes.
Independent review found no blocking resource or snapshot issues. In actual Chromium, loading the parent export module and revised export module on the same stock mesh produced byte-identical PNG data URLs, exact identical envelope (200.8999964 × 153.0000000 × 91.7249998 mm), and an identical repeated export using the reused drawing renderer. Initial full Robotics regression and 369 Node tests passed (21 conditional skips).

2026-12-22 – PR #66 Chromium navigation stall in the unified shell after optional WebGL startup (hosted run 51117224241). The shell regression was unnecessarily creating a full SwiftShader scene for its navigation, theme, inspector placement, real behavioral model, trace and mobile-layout checks; none depends on the WebGL renderer. Exercise the projected fallback explicitly on both browsers while retaining every shell assertion. The dedicated real Chromium WebGL regression separately holds renderer startup, verifies the behavior during loading, and now navigates away from the actual mobile-sized rendered scene and back to a live, usable WebGL context. Also stop playback and release main/drawing renderer resources on non-BFCache pagehide, do not initialize after teardown, preserve BFCache state, suppress hidden schematic rendering, and avoid a redundant OrbitControls change render while applying a single model frame. No geometry, shadow quality, export resolution or simulation model changed. This removes avoidable GPU work; the precise cause of the intermittent hosted navigation timeout was not locally reproduced.

2026-12-24 – Generic Robotics wiring: explicit controller power/ground and signal contacts, driver control inputs separated from motor outputs, visible illustrative control header in custom template only. Allow multiple distinct same-kind wire segments per terminal; reject reversed duplicates. v3 saves retain v1/v2 imports, connected nets derived from actual graph and stable endpoint-pair IDs per wire. Schematic branching, precise segment selection/removal and 3D fan-out remain topology only, not vendor pinouts, electrical or mechanical validation.


2026-12-25 – Company-pilot correctness work: reproduced and corrected bounded RF mean-power noise reference, common oscillator error, queued clock interpolation, circuit AC/DC excitation and sketch preview semantics. Browser LC transients are explicitly unsupported; native HDL and firmware paths require verified isolation and checks, with unsupported and unchecked results non-passing. Added independent-section save recovery, source-hash consent and confidence-bound BER checks. Implemented reproducible open sweeps, signed recording alignment/SigMF round-trip, fixed-point vectors (native comparison not checked), causal opt-in tap filtering, local C++ RF World pipe and conservative modem verification. Software-only coherent Rayleigh/BPSK theory and bounded BER plotting are separate from physical receiver validation. Versioned outputs and callback-source provenance record semantic changes without granting a project license. Independently reviewed increments were integrated on an isolated branch; earlier aggregate passed 404 Node and 184 Python tests with 32 optional checks skipped, exact clean wheel/source/offline build, and all four literal-file Firefox cases. An earlier intermediate had a transient hidden-probe failure; isolated retry and full rerun passed unchanged. Actual native isolation, ngspice, cocotb, physical radio calibration, other platforms and independent customer adoption remain unverified. Final provenance increment requires a fresh aggregate test/build gate before any release decision.
