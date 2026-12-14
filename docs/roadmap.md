# Fluxbench roadmap

The workbench supports RF and GPIO previews, HDL simulation with local Verilator, and portable projects. [Quickstart](getting-started.md)

| Milestone | Implementation | Acceptance |
| --- | --- | --- |
| Repeatable verification | CI pins Node, Verilator, Playwright and the optional Uno toolchain. The browser tests exercise RF, FIR, project exchange and a deliberate HDL error at desktop and mobile widths. The electronics preflight checks FPGA and Uno behavior and archives the run report. | All CI jobs pass on the release revision. The preflight artifact contains passing FIR and Uno cases and evidence that the deliberate wrong-pin fault was detected. |
| Portable experiments | Import and export a versioned project, wiring SVG, and cable CSV. The bundled FIR project also runs through the CLI. | A fresh browser opens the exported file, reproduces 256 matching I/Q samples and exports the same project bytes. The wiring exports account for all six wires. |
| Uno firmware SIL | The optional runner compiles Uno firmware and runs it against the modeled B200mini GPIO handshake with a Python or C++ host. Reports record the inputs, tool versions, GPIO trace and archived HEX. | Both host fixtures pass. The wrong-pin fixture fails at the acknowledgment deadline. |
| B206mini-i loopback | The CLI and self-hosted worker exercise serial reservation, UHD and image identity, commissioned limits, evidence hashing and recovery using synthetic fixtures. | The rig owner supplies the exact target image, compatible UHD (4.9 or newer), the capture harness and a fixed attenuated TX/RX loopback with measured limits. Archive aligned I/Q, image and rig identity, and results for a known-good case and a known fault. |

Use the CI and project portability checks for the next tagged release. The physical bench result stays pending until the commissioned rig is available. [Uno firmware guide](gpio-sil.md) · [Lab commissioning guide](fpga-lab.md)

## Studio delivery and verification

Use the [Studio field guide](studio.md) for a reproducible 915 MHz filter experiment and the [Python SDK](studio-python.md) for local automation. The table records the implemented scope and the remaining limits on each result.

| Area | Implemented and exercised | Limits and outstanding evidence |
|---|---|---|
| Workspaces | Eleven Studio tools, Workbench wiring, search, undo, light/dark themes, cross-tab conflict handling, [two-person review](review.md) and offline files | Direct sessions depend on WebRTC connectivity. Usability across a representative engineering team still needs a study. |
| Streaming | [Free-form DSP graph](flow.md), stateful replay, captures and [timestamped multichannel reception](streaming.md) | Driver fixtures cover shared-clock alignment. Independent clocks need drift estimation and correction. Hardware throughput needs a rig. |
| OFDM | SISO, hard and soft decoding, sweeps, [legacy WLAN and 5G NR synchronization blocks](radio.md), [MIMO and beamforming](arrays.md) | WLAN payload and eight NR reference waveforms are checked. Full cellular data channels and formal conformance remain outside this scope. |
| RF effects | [Noise budgets, Y-factor, blockers and measured PA curves](frontend.md), impairments and channel models | Customer hardware requires its own calibrated data, operating conditions and uncertainty budget. |
| Instruments | [Scope, waveform generator, phase noise, ACLR, masks, UART, SPI and I²C](instruments.md), spectrum, VNA and constellation plots | These process generated and captured signals. Instrument accuracy and timing require external calibration. |
| RF networks | [Connected multiport Touchstone groups](network.md), matching, cascades and Smith display, [harmonic balance and envelope](physics.md) | Independent scikit-rf and ngspice fixtures cover selected cases. Nonlinear analysis uses a defined shunt model. |
| Electronics | [Subcircuits, two-way sampled GPIO, seven ngspice modes, two-pin KiCad exchange and trusted vendor CLI](spice.md) | The browser solver accepts up to 32 idealized parts. Full vendor decks run separately under local ngspice. |
| Python and HDL | Scripting, sweeps, custom processors, [RF World](world.md) for user-supplied I/Q and virtual radios, and [continuous Verilator state and cycle timing](hdlstream.md) | RF models are simulated; FPGA cycles do not establish placement, routing or physical timing closure. |
| Hardware | [Calibrated profile import, uncertainty and RX evidence](measurement.md), receive-only UHD/Soapy adapters and SCPI readings | Physical commissioning, known-good and fault captures on the B206mini-i remain pending. |
| Selection | [Clock ratios, host payload estimates, alternative quotes, kit optimization, BOM and HTML reports](measurement.md) | Quotes and sustainable host payload rates require current user measurements. |
| Advanced | [Trainable equalizer and ONNX inference](receiver.md), predistortion, [PCB parasitics, field and thermal calculations](physics.md) | Field calculations cover quasi-static 2D cross sections. Thermal results use a homogeneous plate. Hardware validation is pending. |
