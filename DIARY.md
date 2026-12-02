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
