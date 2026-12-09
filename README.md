# Fluxbench

A virtual electronics bench for when you don't have the hardware. Wire a circuit, run an Arduino-style sketch, and probe GPIO in your browser. You can also explore RF signal chains and run local FPGA simulations with recorded I/Q samples.

[Getting started](docs/getting-started.md) · [HDL and I/Q guide](docs/hdl-and-iq.md) · [Documentation](docs/README.md) · [Roadmap](docs/roadmap.md)

## Arduino in action

Drag an Uno and LED onto the Workbench, wire D13 and ground, run a Blink sketch, then tap the signal wire to see it change between HIGH and LOW.

<img src="docs/screenshots/arduino-tap-to-measure.gif" alt="FluxBench: drag an Arduino and LED, run the Blink sketch, and tap the wire to see live HIGH and LOW logic" width="352">

[Try the Arduino bench](docs/getting-started.md#build-a-button-and-led-circuit)

## Watch the product demo

See the Breadboard tab in action: press the button, move the ground jumper across the split rail, and watch the LED go dark while pin D13 stays HIGH. The last part replays the experiment and a digital Workbench export through the [local Python API](docs/python-api.md).

[![Play the 35-second FluxBench demo: a push button lights an LED on the virtual breadboard](docs/screenshots/fluxbench-product-preview.jpg)](docs/videos/fluxbench-product-demo-en.mp4)

[Watch the English demo (MP4, 35 seconds)](docs/videos/fluxbench-product-demo-en.mp4)

## Try the breadboard

Start the local browser app with `python3 -m http.server 8000 --directory dist`. Open **Breadboard** from the Workbench, or visit <http://localhost:8000/#breadboard>. Click the physical-style push button to light the LED. Then select the marked ground jumper end and move it across the rail gap: D13 stays HIGH, but the LED goes out. Move it back to repair the circuit.

The breadboard is a guided digital experiment. The ordinary Workbench remains a separate place to build and save your own circuit; it does not simulate analog component values or arbitrary breadboard layouts. The existing RF and FPGA workflows remain separate.

For integrations, the [Python API](docs/python-api.md) drives this experiment, runs supported digital Workbench exports, and calls the existing local FPGA and Uno verification tools. No server or API token is needed.

## Virtual bench in action

![A virtual push button switches the Arduino-controlled LED on and off as the digital probe reads LOW, HIGH, then LOW](docs/screenshots/virtual-bench-demo.gif)

[Build the button and LED circuit](docs/getting-started.md#build-a-button-and-led-circuit)

## Try the UHD file workflow without hardware

Open **RF Link → UHD file example**. Run the included SC16 recording, or choose your own little-endian interleaved I/Q file and set its sample rate. The familiar `--file`, `--type short`, `--rate` and `--freq` parameters come from the [Ettus UHD 4.9 `tx_samples_from_file.cpp` example](https://github.com/EttusResearch/uhd/blob/v4.9.0.0/host/examples/tx_samples_from_file.cpp). Compare the input and simulated receive levels in dBFS and change the virtual filter to see its effect on the samples.

This browser starter replays the **same file format**; it does not compile C++, load UHD, discover devices, or transmit RF. No UHD or USRP is needed to run it.

## Try a virtual RF link

Open **RF Link** (or `/#rf-link` on your local FluxBench URL). Send a short BPSK packet between two virtual USRPs, inspect simulated signal power at the filter, amplifier, channel and receiver, then see whether the return ACK decodes. Try a weak signal, carrier offset or a fault on the return path alone, or adjust the parameters yourself.

The RF Link experiment has a fixed, configurable chain with a sampled baseband model and an idealized receiver. It does not import arbitrary Workbench wiring, emulate a particular USRP, or transmit on hardware. In the **Workbench**, drag an **RF Bandpass Filter** from **RF Modules** and wire **USRP TX → Filter IN/OUT → Amplifier IN/OUT → USRP RX**. Set the amplifier to enabled if EN is disconnected, then start the simulation. The signal monitor shows the filter's input and output power. Try a transmit carrier of 915 MHz and then 945 MHz with the default 915 MHz filter: its loss changes from 1 dB to 40 dB. This is a carrier-only power budget, with a rectangular passband and no I/Q processing or hardware involved. The [local Python API](docs/python-api.md) runs the same RF Link model for scripted tests and sweeps.

### Directional free-space link

In the Workbench, choose **Project → Load free-space link** to compare aligned and misaligned antennas, physical cable losses, and a direct line-of-sight power budget. See the [walkthrough](docs/free-space-link.md) for the controls and model limits.

### Click to measure on the Workbench

Open the [RF filter diagnostic project](dist/examples/rf-probe.fluxbench.json) via **Project → Open project**, then start the simulation. The receiver shows its RX power on the Workbench. Click or tap a cable or pin to read it, and pin the reading to compare it with another point. **Bench tools** provides the keyboard-accessible measurement selector.

RF power is a scalar model estimate in dBm, with uniform loss along the configured cable; the shape of the drawn route is not a physical cable measurement. Digital readings show logic states, not voltage. Measurements do not rewire the circuit or sample I/Q.

## Run locally

The browser workbench uses native JavaScript modules and Canvas. Choose the runner for the experiment you want to run.

| Experiment | Requirements | Command |
| --- | --- | --- |
| Top-view/3D workbench, sketch preview and RF levels | Python 3 and a browser | `python3 -m http.server 8000 --directory dist` |
| HDL simulation and I/Q plots | Node.js 22+, Verilator 5 with timing support, GNU Make and a C++ toolchain | `npm start` |

For the static workbench, open <http://localhost:8000>. To try the FIR, open <http://127.0.0.1:4174> after starting the local HDL runner.

1. Choose **FPGA Studio → Load FIR demo**. The project wires **I/Q Source → FPGA → Signal Monitor** and connects a button and LED to FPGA GPIO.
2. Select **Run HDL**. Verilator builds the top module and runs the fixed testbench. The demo compares all 256 signed I/Q output pairs against an independent numerical FIR reference.
3. Inspect the time traces, two-sided spectra and GPIO by cycle. To run your own design, import a `.v` or `.sv` file and load signed 16-bit I/Q data from CSV or little-endian sc16.

## FIR simulation demo

![Fluxbench 3D workbench showing the FIR data path, with an I/Q source feeding an FPGA and a signal monitor](docs/screenshots/fpga-workbench.png)

![The workbench opening the FIR editor, running Verilator and displaying the checked waveforms and spectra](docs/screenshots/fpga-demo.gif)

[![FIR result comparing input and output time traces and spectra, with 256 samples matched across 262 cycles](docs/screenshots/fpga-fir-results.png)](docs/hdl-and-iq.md)

## Build a virtual circuit

A fresh session starts with an **Untitled bench**; saved projects on the same browser origin are restored. Add an Arduino Uno, Push Button and LED from **Components**, wire their pins with **Bench tools**, and use its digital probe and live button control to explore a sketch. [Build the circuit step by step](docs/getting-started.md#build-a-button-and-led-circuit)

## Virtual Arduino Blink bench

1. Choose **Project → Load Arduino Blink**. Select **Start simulation**, then **Probe D13**. D13 alternates HIGH and LOW. The LED stays off because its ground wire is missing.
2. Select **Connect GND to LED K**. Editing the wiring stops the run. Select **Start simulation** again. The LED now turns on when D13 is HIGH and off when D13 is LOW.
3. Stop the simulation, change the `delay()` values in **Code Editor**, then restart to try the new blink rate. **Save** keeps the project in this browser.

The probe and LED show digital states. For wire removal, sketch editing and project export, follow the [Blink walkthrough](docs/getting-started.md#run-the-arduino-blink-bench).

## What the simulations cover

- **Sketch preview** runs a documented Arduino-style subset and models digital GPIO. The built-in RF Control example toggles D7 to enable an amplifier.
- **RF levels** use a matched scalar power model for transmit power, cable loss, gain, power splitting and carrier-dependent filter loss.
- **FPGA simulation** requires the native local Verilator and C++ toolchain and verifies one HDL block at its declared ports. It supports a configurable clock, synchronous reset, I/Q streams and eight GPIO inputs and outputs. Physical timing, vendor IP and FPGA images require the corresponding device flow. Use the local runner with HDL you trust. [Architecture and port contract](docs/fpga-mvp.md)

Run `node --test` from the checkout. Install Verilator and put it on PATH to include the native simulation tests.

## Share a circuit and run it from a terminal

**Project → Export project** saves a portable circuit with sketches, HDL, I/Q captures, and run settings. **Open project** restores it in a fresh browser. The same menu exports a printable wiring SVG and cable CSV. [Portable FIR example](dist/examples/fir.fluxbench.json) · [Wiring guide](docs/wiring.md)

```sh
node cli/fluxbench.mjs run dist/examples/fir.fluxbench.json --backend fpga
```

The optional CLI also runs compiled Uno firmware with B200mini GPIO hosts and submits commissioned B206mini-i loopback jobs. Runs record input hashes, reports and traces under `.fluxbench/runs/`. [Uno firmware SIL](docs/gpio-sil.md) · [B206mini-i lab runner](docs/fpga-lab.md)

## Verify before the lab

Run the FPGA FIR reference, both Uno GPIO hosts and the deliberate wrong-pin case in one command. Open the generated `index.html` to inspect the outcome and trace of each case. The same run produces JSON and JUnit reports for CI.

```sh
node cli/fluxbench.mjs verify examples/verification/preflight.fluxbench-suite.json
```

[Install the optional tools and write your own suite](docs/verification.md)
