# FluxBench

**Build a circuit, send a packet and probe the result before connecting hardware.**

[Watch the 20-second preview](docs/videos/fluxbench-20s.mp4) · [Run your first experiment](#run-your-first-experiment) · [Python API](docs/python-api.md)

[Download the interactive tunnel replay](https://github.com/schmijul/fluxbench/raw/refs/heads/main/Tunnel.html) or open `Tunnel.html` in the repository root. Press **Play** to explore the recorded Python results offline. No installation required.

[<img src="docs/screenshots/fluxbench-20s.gif" width="600" alt="Two virtual USRPs exchange an OFDM message. A separate tunnel simulation shows the ranging error falling as line of sight returns. A temperature slider triggers an Arduino alarm.">](docs/videos/fluxbench-20s.mp4)

**Preview from [`feature/rf-world`](https://github.com/schmijul/fluxbench/tree/feature/rf-world).** The three experiments shown above are available on that branch. [Send an OFDM message](https://github.com/schmijul/fluxbench/blob/eee3a01d4bc7fe21d7ad687cfce423116af6e830/docs/iq-packet.md), [measure range around a bend in Python](https://github.com/schmijul/fluxbench/blob/eee3a01d4bc7fe21d7ad687cfce423116af6e830/docs/tunnel.md) or [test an Arduino temperature alarm](https://github.com/schmijul/fluxbench/blob/eee3a01d4bc7fe21d7ad687cfce423116af6e830/docs/sensors.md). The exercises below run on `main`.

## Try the OFDM lab

Choose **Signal → Project → Load 915 MHz filter example**. Under **Experiments → Use Lab wiring**, run through the receiver. Pin the run, double the sample rate and repeat. The outer bins move beyond the filter passband. [Follow the experiment](docs/studio.md) or [use the Python SDK](docs/studio-python.md).

**Schematic** opens the [circuit editor](docs/spice.md). Use **Tools** or **Ctrl/Cmd K** to search for [wireless frames](docs/radio.md), [MIMO](docs/arrays.md), [signal flow](docs/flow.md), [instruments](docs/instruments.md), [RF networks](docs/network.md) and [SDR comparison](docs/measurement.md). Use **Project → Export studio project** to keep the wiring and tool settings. **Live review** lets a colleague compare [one tool at a time](docs/review.md).

## Run your first experiment

From the repository root, serve the workbench with Python 3:

```sh
python3 -m http.server 8000 --directory dist
```

Open [localhost:8000](http://localhost:8000), then:

1. Choose **Project → Load Arduino Blink**.
2. Select **Start simulation → Probe D13**. The pin toggles; the LED stays dark.
3. Choose **Connect GND to LED K**, then start again. The LED now follows D13.

<img src="docs/screenshots/workbench-blink-diagnosis.gif" alt="FluxBench Workbench: D13 is HIGH while the LED is off, then reconnecting ground makes the LED follow D13." width="800">

No account, cloud service, or physical board is required. [Build your own button-and-LED circuit](docs/getting-started.md#build-a-button-and-led-circuit) or try the guided **Breadboard** tab to see what happens when you move a ground jumper across a split rail.

## Choose an experiment

| What do you want to test? | Start here |
| --- | --- |
| **Is it my sketch or my wiring?** | [Arduino Blink](docs/getting-started.md#run-the-arduino-blink-bench). Probe a digital pin, make one change, and rerun. |
| **Where am I losing RF power?** | [Directional free-space link](docs/free-space-link.md). Rotate the receive antenna or adjust a cable's loss and see the modeled RX reading change. |
| **Why did the packet or ACK fail?** | [RF Link](docs/getting-started.md#send-a-packet-in-rf-link). Try a weak signal, carrier offset, or a failure on the return path. |
| **Can I test a UHD program without a USRP?** | [Local UHD Workbench](native/usrp/README.md#use-real-uhd-in-the-local-workbench). Run unchanged Ettus TX/RX examples through your virtual filter, or [test your own trusted C++ clients](native/usrp/README.md#run-trusted-local-uhd-source-through-a-saved-circuit) against the exported circuit. Requires the local Linux runtime. |
| **Does my HDL produce the samples I expect?** | [FPGA FIR demo](docs/hdl-and-iq.md). Use the local Verilator runner to compare the HDL output against the numerical reference. |

<img src="docs/screenshots/workbench-directional-link.png" alt="FluxBench Workbench showing TX and RX radios, two cables, a direct air path, and the simulated receiver power." width="800">

*One RF chain, two separate losses: change the modeled antenna alignment without changing the cables.*

## Save an experiment, not just a screenshot

**Project → Export project** saves the wiring and settings so someone else can reopen the same experiment. The menu also exports a wiring SVG and cable CSV.

The local [Python API](docs/python-api.md) can rerun supported digital projects and evaluate Workbench RF power budgets using the same logic as the browser. For example, [open the directional link](dist/examples/free-space-link.fluxbench.json) in the Workbench, then pass that same file to `run_rf_power_project` to repeat the power calculation in a script.

<!-- Blink and directional link captured on main at 1481e808. Preview uses the RF World branch at eee3a01. -->

## Know what you're measuring

- **Arduino and GPIO:** the browser runs a supported sketch subset. Probes report digital logic, not voltage, current, or resistor sizing.
- **Workbench RF:** estimates carrier power in dBm using the configured cables, components, and direct free-space paths. **RF Link** is a separate sampled experiment; its UHD file option replays SC16 I/Q, without running UHD or transmitting.
- **Local UHD:** runs real host programs against bounded virtual TX/RX streams. It does not emulate USRP firmware, USB or over-the-air behavior, and is not included in the static browser demo.
- **FPGA:** the [local HDL runner](docs/hdl-and-iq.md) needs Node.js, Verilator, and a C++ toolchain. It verifies HDL at the modeled ports, not a physical board's timing or vendor IP.

[Documentation](docs/README.md) · [UHD file workflow](docs/getting-started.md#replay-a-uhd-style-iq-file) · [Verification and CI](docs/verification.md) · [Roadmap](docs/roadmap.md)
