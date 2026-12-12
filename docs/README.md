# Fluxbench documentation

Build a circuit in the browser, then choose the simulation that fits the experiment.

| Guide | What it covers |
| --- | --- |
| [Studio field guide](studio.md) | OFDM, analog circuits, RF networks, SDR limits and model assumptions. |
| [Studio Python](studio-python.md) | Parameter sweeps, captures, MIMO, HDL and instrument adapters. |
| [Getting started](getting-started.md) | Wire a button, diagnose an open LED ground, run the Arduino-controlled RF demo, and try the bundled FPGA FIR. |
| [Run your own HDL and I/Q](hdl-and-iq.md) | Connect the FPGA, edit HDL, import signed I/Q captures, and interpret the plots and diagnostics. |
| [FPGA architecture and interfaces](fpga-mvp.md) | Module ports, clock and sample semantics, the local API, and verification limits. |
| [Wiring export](wiring.md) | Create a printable SVG and cable CSV from the project graph. |
| [Uno firmware SIL](gpio-sil.md) | Compile firmware and test the B200mini GPIO handshake with Python and C++ hosts. |
| [Verification suites](verification.md) | Run FPGA and Uno checks together and review their evidence in an offline report. |
| [B206mini-i lab runner](fpga-lab.md) | Evidence from fixture runs, approved image manifests, and physical loopback setup. |
| [Browser demo publishing](browser-demo-publishing.md) | Publish the static workbench and test the Blink circuit at its deployment URL. |
| [Roadmap](roadmap.md) | Priorities and acceptance criteria for the next Fluxbench releases. |

![A wired I/Q source, FPGA development board, and signal monitor in the 3D workbench](screenshots/fpga-workbench.png)
