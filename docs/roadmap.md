# Fluxbench roadmap

The workbench supports RF and GPIO previews, HDL simulation with local Verilator, and portable projects. [Quickstart](getting-started.md)

| Milestone | Implementation | Acceptance |
| --- | --- | --- |
| Repeatable verification | CI pins Node, Verilator, Playwright and the optional Uno toolchain. The browser tests exercise RF, FIR, project exchange and a deliberate HDL error at desktop and mobile widths. The electronics preflight checks FPGA and Uno behavior and archives the run report. | All four jobs pass on the release revision. The preflight artifact contains passing FIR and Uno cases and evidence that the deliberate wrong-pin fault was detected. |
| Portable experiments | Import and export a versioned project, wiring SVG, and cable CSV. The bundled FIR project also runs through the CLI. | A fresh browser opens the exported file, reproduces 256 matching I/Q samples and exports the same project bytes. The wiring exports account for all six wires. |
| Uno firmware SIL | The optional runner compiles Uno firmware and runs it against the modeled B200mini GPIO handshake with a Python or C++ host. Reports record the inputs, tool versions, GPIO trace and archived HEX. | Both host fixtures pass. The wrong-pin fixture fails at the acknowledgment deadline. |
| B206mini-i loopback | The CLI and self-hosted worker exercise serial reservation, UHD and image identity, commissioned limits, evidence hashing and recovery using synthetic fixtures. | The rig owner supplies the exact target image, compatible UHD (4.9 or newer), the capture harness and a fixed attenuated TX/RX loopback with measured limits. Archive aligned I/Q, image and rig identity, and results for a known-good case and a known fault. |

Use the CI and project portability checks for the next tagged release. The physical bench result stays pending until the commissioned rig is available. [Uno firmware guide](gpio-sil.md) · [Lab commissioning guide](fpga-lab.md)
