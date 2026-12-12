# Fluxbench roadmap

The workbench supports RF and GPIO previews, HDL simulation with local Verilator, and portable projects. [Quickstart](getting-started.md)

| Milestone | Implementation | Acceptance |
| --- | --- | --- |
| Repeatable verification | CI pins Node, Verilator, Playwright and the optional Uno toolchain. The browser tests exercise RF, FIR, project exchange and a deliberate HDL error at desktop and mobile widths. The electronics preflight checks FPGA and Uno behavior and archives the run report. | All four jobs pass on the release revision. The preflight artifact contains passing FIR and Uno cases and evidence that the deliberate wrong-pin fault was detected. |
| Portable experiments | Import and export a versioned project, wiring SVG, and cable CSV. The bundled FIR project also runs through the CLI. | A fresh browser opens the exported file, reproduces 256 matching I/Q samples and exports the same project bytes. The wiring exports account for all six wires. |
| Uno firmware SIL | The optional runner compiles Uno firmware and runs it against the modeled B200mini GPIO handshake with a Python or C++ host. Reports record the inputs, tool versions, GPIO trace and archived HEX. | Both host fixtures pass. The wrong-pin fixture fails at the acknowledgment deadline. |
| B206mini-i loopback | The CLI and self-hosted worker exercise serial reservation, UHD and image identity, commissioned limits, evidence hashing and recovery using synthetic fixtures. | The rig owner supplies the exact target image, compatible UHD (4.9 or newer), the capture harness and a fixed attenuated TX/RX loopback with measured limits. Archive aligned I/Q, image and rig identity, and results for a known-good case and a known fault. |

Use the CI and project portability checks for the next tagged release. The physical bench result stays pending until the commissioned rig is available. [Uno firmware guide](gpio-sil.md) · [Lab commissioning guide](fpga-lab.md)

## Studio delivery and remaining work

The current branch includes a runnable [Studio](studio.md), [Python SDK](studio-python.md) and a connected filter experiment. The phases below split available functionality from further engineering. A working example does not qualify a radio or certify an implementation.

| Area | Available now | Next verification or expansion |
|---|---|---|
| Workspaces | Shared Studio project, Lab imports, undo, local storage, tool search, Studio themes | Cross-tab conflict handling, theme parity in legacy panels, measured usability study |
| Streaming | Block graph, coherent sums, sample-rate changes, calibrated level display, capture formats | Hardware-clock streaming, multiple independently clocked devices, a free-form DSP graph editor |
| OFDM | SISO, synchronization, QAM, pilots, estimation, optional small codes, EVM, BER and back-off sweeps | Standard-specific framing, soft decoding and compliance vectors for WLAN and NR |
| RF effects | Sampled impairments, partial nonlinear PA model, multiple channel models | Calibrated noise figure and blocker models, phase noise masks, measured PA tables |
| Instruments | Interactive spectral, time, VNA, constellation and error plots, record import, marker controls | Dedicated protocol decoding, calibrated phase-noise analysis, complete instrument emulators |
| RF networks | Touchstone, linear cascades, Smith chart, matching | Multiport circuit interconnection, nonlinear balance and envelope solvers |
| Electronics | Small supported component set, one-way GPIO drive, ngspice DC checks | Hierarchy, vendor model support, full SPICE analyses, two-way mixed-signal scheduling, KiCad exchange |
| Python and HDL | Scripting, sweeps, custom processors, Verilator on finite blocks | Continuous co-simulation and explicit board timing |
| Hardware | Datasheet limits, capture comparison, receive-only UHD and Soapy adapters, SCPI readings | Bench testing, measured device profiles with uncertainty and physical closed-loop commissioning |
| Selection | Constraint comparison, manual quotes, capture evidence and HTML reports | Validated host throughput models, component-level cost optimization and BOMs |
| Advanced | NumPy MIMO, uniform array beamforming and memory polynomial predistortion | Neural inference backends, PCB parasitics, field solvers, thermal analysis and real-time collaboration |
