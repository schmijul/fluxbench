# FluxBench documentation

[Watch the 34-second RF walkthrough](videos/rf-lab-build.mp4) · [Start in Python](world.md#run-the-reference-experiment) · [Open the Workbench](getting-started.md#open-the-workbench)

Start with an empty Lab, drag in two virtual USRPs, wire TX to RX and send **Hello FluxBench**. [Follow the packet walkthrough](iq-packet.md) to inspect the decoded payload and spectrum.

## RF World

| Task | Guide |
| --- | --- |
| Run a modem in Python | [First experiment](world.md) · [Ubuntu installation](ubuntu.md) · [QPSK example](../examples/python/rf_world.py) |
| Define a scenario | [Radio profiles](world-devices.md) · [Channel models and estimation](world-channels.md) · [Moving links](world-mobility.md) |
| Compare ranging errors | [Tunnel RTT with LOS and NLOS](tunnel.md) · [LibreSDR profiles and 2×2 example](world-devices.md#libresdr-mini) |
| Inspect or reproduce an error | [Live and offline inspector](world-view.md) · [Packet sweeps and replay](world-experiments.md) |
| Connect an existing tool | [Virtual radios, UHD, SoapySDR and Workbench projects](world-endpoints.md) · [Compare measured and simulated captures](world-validation.md) |

## RF Workbench, Studio and integration

| Guide | What it covers |
| --- | --- |
| [OFDM message packets](iq-packet.md) | Generate an I/Q packet and verify the decoded message at the receive end of a Workbench cable. |
| [Workbench Python API](python-api.md) · [RF power budget](free-space-link.md) | Run portable projects, apply a circuit to I/Q samples and compare link budgets. |
| [Studio field guide](studio.md) | OFDM, analog circuits, RF networks, SDR limits and model assumptions. |
| [Studio Python](studio-python.md) | Parameter sweeps, captures, MIMO, HDL and instrument adapters. |
| [Signal flow](flow.md) · [Wireless PHY](radio.md) · [Arrays](arrays.md) | DSP blocks, WLAN frames, 5G NR, MIMO and beamforming. |
| [Instrument bench](instruments.md) · [RF performance](frontend.md) | Waveform measurement, serial protocols, noise figure and amplifier curves. |
| [Networks](network.md) · [RF & PCB](physics.md) | Multiport measurements, modeled traces and heat. |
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

## Electronics and robotics demonstrations

| Guide | What it covers |
| --- | --- |
| [Electronics and 3D robotics](electronics-robotics.md) | Bounded DC/RC fixtures and a compiled Uno replay of the fixed behavioral line follower. |
| [Robotics Studio](robotics-studio.md) · [Design connections](robotics-connectivity.md) | Illustrative assembly editing and point-to-point topology; no generic robot physics or CAD validation. |
| [Circuits](spice.md) | Bounded circuit analysis and model exchange; not PCB layout or fabrication outputs. |
| [Uno sensor lab](sensors.md) | Change temperature, light, soil moisture, joystick position and digital inputs in a running sketch. |

## Recorded examples

- [Watch the 20-second overview (GIF)](screenshots/fluxbench-20s.gif) · [MP4](videos/fluxbench-20s.mp4)
- [Watch the product demo (English, MP4)](videos/fluxbench-product-demo-en.mp4)
- [Build an OFDM link and decode a message](iq-packet.md) · [Full recording (MP4)](videos/rf-lab-build.mp4)
- [Build and run a button and LED bench](screenshots/virtual-bench-demo.gif)
- [Find a missing ground with the D13 probe](getting-started.md#run-the-arduino-blink-bench)
- [Compare a driven wire and a floating wire](screenshots/arduino-tap-to-measure.gif)
- [Run the FIR filter and inspect the output wire](screenshots/fpga-demo.gif)
- [Compare QPSK samples before and after propagation](screenshots/rf-world-inspector.gif)
