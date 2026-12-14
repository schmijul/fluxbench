# FluxBench documentation

[Watch the 46-second product tour](videos/fluxbench-product-demo-en.mp4) · [Start in Python](world.md#run-the-reference-experiment) · [Open the Workbench](getting-started.md#open-the-workbench)

[<img src="screenshots/fluxbench-product-preview.jpg" width="600" alt="Watch the product tour, starting with the RF World Inspector and a simulated QPSK link.">](videos/fluxbench-product-demo-en.mp4)

The video follows a packet through RF World, filters a sweep, changes antenna geometry, diagnoses an Arduino circuit and probes an FPGA output. It uses English captions and runs without sound.

## RF World

| Task | Guide |
| --- | --- |
| Run a modem in Python | [First experiment](world.md) · [Ubuntu installation](ubuntu.md) · [QPSK example](../examples/python/rf_world.py) |
| Define a scenario | [Radio profiles](world-devices.md) · [Channel models and estimation](world-channels.md) · [Moving links](world-mobility.md) |
| Inspect or reproduce an error | [Live and offline inspector](world-view.md) · [Packet sweeps and replay](world-experiments.md) |
| Connect an existing tool | [Virtual radios, UHD, SoapySDR and Workbench projects](world-endpoints.md) · [Compare measured and simulated captures](world-validation.md) |

## Workbench and Studio

| Guide | What it covers |
| --- | --- |
| [Workbench Python API](python-api.md) · [RF power budget](free-space-link.md) | Run portable projects, apply a circuit to I/Q samples and compare link budgets. |
| [Studio field guide](studio.md) | OFDM, analog circuits, RF networks, SDR limits and model assumptions. |
| [Studio Python](studio-python.md) | Parameter sweeps, captures, MIMO, HDL and instrument adapters. |
| [Signal flow](flow.md) · [Wireless PHY](radio.md) · [Arrays](arrays.md) | DSP blocks, WLAN frames, 5G NR, MIMO and beamforming. |
| [Instrument bench](instruments.md) · [RF performance](frontend.md) | Waveform measurement, serial protocols, noise figure and amplifier curves. |
| [Circuits](spice.md) · [Networks](network.md) · [RF & PCB](physics.md) | SPICE, multiport measurements, nonlinear loads, traces and heat. |
| [Hardware comparison](measurement.md) · [Streaming](streaming.md) | SDR limits, cost, uncertainty and synchronized acquisition. |
| [Neural receiver](receiver.md) · [Clocked HDL](hdlstream.md) | Reproducible model transfer and stateful Verilator simulation. |
| [Live review](review.md) | Compare a tool file or review edits directly with a colleague. |
| [Getting started](getting-started.md) | Wire a button, diagnose an open LED ground, run the Arduino-controlled RF demo, and try the bundled FPGA FIR. |
| [Run your own HDL and I/Q](hdl-and-iq.md) | Connect the FPGA, edit HDL, import signed I/Q captures, and interpret the plots and diagnostics. |
| [FPGA architecture and interfaces](fpga-mvp.md) | Module ports, clock and sample semantics, the local API, and verification limits. |
| [Wiring export](wiring.md) | Create a printable SVG and cable CSV from the project graph. |
| [Uno firmware SIL](gpio-sil.md) | Compile firmware and test the B200mini GPIO handshake with Python and C++ hosts. |
| [Verification suites](verification.md) | Run FPGA and Uno checks together and review their evidence in an offline report. |
| [B206mini-i lab runner](fpga-lab.md) | Evidence from fixture runs, approved image manifests, and physical loopback setup. |
| [Browser demo publishing](browser-demo-publishing.md) | Publish the static workbench and test the Blink circuit at its deployment URL. |
| [Roadmap](roadmap.md) | Priorities and acceptance criteria for the next Fluxbench releases. |

## Recorded examples

- [Build and run a button and LED bench](screenshots/virtual-bench-demo.gif)
- [Find a missing ground with the D13 probe](screenshots/workbench-blink-diagnosis.gif)
- [Compare a driven wire and a floating wire](screenshots/arduino-tap-to-measure.gif)
- [Run the FIR filter and inspect the output wire](screenshots/fpga-demo.gif)
- [Compare QPSK samples before and after propagation](screenshots/rf-world-inspector.gif)
