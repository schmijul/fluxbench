# FluxBench

An SDR and modem test bench. Exercise your own modem against virtual radios and channel models in Python, or inspect a packet link in the browser. Use recorded I/Q to check a model against measurements before relying on its predictions.

[Browser quick start](#run-your-first-experiment) · [Python modem test](#test-your-python-modem-in-rf-world) · [Compare recordings](docs/world-validation.md) · [Docs](docs/README.md)

![Two virtual USRP B200minis connected from TX to RX. The receiver decodes “Hello FluxBench” and displays the OFDM spectrum.](docs/screenshots/rf-lab-message.png)

The first USRP sends **Hello FluxBench** over a virtual cable. The second decodes the message. Select the cable to inspect the received spectrum.

## Run your first experiment

From the repository root, start the browser Workbench.

```sh
python3 -m http.server 8000 --directory dist
```

Open [localhost:8000](http://localhost:8000) and [build the two-radio link shown above](docs/iq-packet.md). The walkthrough starts with an empty bench and takes you through sending your first OFDM packet.

## Test your Python modem in RF World

From the repository root, create a Python 3.9+ environment and run the [QPSK example](examples/python/rf_world.py). It needs NumPy and runs without Node.js, SDR drivers or hardware.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e './python[world]'
python examples/python/rf_world.py --out rf-results
```

Open **`rf-results/inspector.html`** to compare samples at the transmitter, channel and receiver. Open **`rf-results/sweep.html`** to explore 1,152 packet trials across four radio profiles, two channels, six SNR values and two clock offsets. Filter by radio and channel to see how bit errors, packet errors, EVM and clipping change together.

To use your own modem, keep the encoder and decoder in your process and pass the waveform through a World.

```python
import fluxbench as fb

def through_radio(iq):
    world = fb.World(seed=42)
    tx = world.add_radio("b210", frequency=2.4e9, sample_rate=10e6, gain=20)
    rx = world.add_radio("b205mini", frequency=2.4e9, sample_rate=10e6, gain=34)
    world.connect(tx, rx, fb.channels.Rician(
        k_factor_db=9, path_loss_db=85, doppler_hz=120, delay_spread=200e-9,
    ))
    tx.send(iq)
    return rx.receive(len(iq))
```

The example reads one block. Read extra samples if you need the delayed tail. For simultaneous senders, queue their bursts before reading the interval. Use `world.fork()` to branch from the same clock, filter and random-generator state.

[Ubuntu setup](docs/ubuntu.md) · [Virtual SDR profiles](docs/world-devices.md) · [Channel models](docs/world-channels.md) · [Live inspector](docs/world-view.md) · [Experiment sweeps](docs/world-experiments.md)

### Measure distance around a tunnel bend

How much does a bend distort a round-trip distance measurement? [Download the interactive tunnel replay](https://github.com/schmijul/fluxbench/raw/refs/heads/main/Tunnel.html) or open `Tunnel.html` from the repository. Press **Play** to compare the straight and curved tunnels offline. To recompute both scenarios on Linux or macOS, run [`./tunnel`](docs/tunnel.md) from the repository root.

## Choose an experiment

| Question | Experiment |
| --- | --- |
| How far off is RTT around a bend? | [Move a virtual USRP through a tunnel](docs/tunnel.md) and compare the estimated range with the straight-line separation. |
| Can I use two LibreSDR channels? | [Configure a 2×2 link](docs/world-devices.md#libresdr-mini) with B210 Mini and B220 Mini profiles. |
| Where does my receiver start losing packets? | [Sweep radio, channel, SNR and clock offset](docs/world-experiments.md) and replay a failing packet. |
| Can I model a moving receiver? | [Supply timestamped 3D positions](docs/world-mobility.md) to model delay, Doppler and ground reflection. |
| How closely does a model match a recording? | [Compare aligned I/Q captures](docs/world-validation.md) for gain, carrier offset, EVM and clipping. |
| Can I send I/Q through my own circuit? | [Use a saved Workbench RF project as a Python channel](docs/world-endpoints.md#workbench-rf-projects-as-channels) or [probe a cable in the browser](docs/getting-started.md#probe-a-waveform-and-spectrum-on-the-workbench). |
| Why did the packet or ACK fail? | [RF Link](docs/getting-started.md#send-a-packet-in-rf-link) separates carrier offset, weak signal and return-path loss. |
| Can I test a UHD program without a USRP? | [Local UHD Workbench](native/usrp/README.md#use-real-uhd-in-the-local-workbench) runs Ettus TX/RX examples and [trusted local C++ clients](native/usrp/README.md#run-trusted-local-uhd-source-through-a-saved-circuit) against a virtual circuit. |
| Does my HDL produce the samples I expect? | [Run the FIR demo with Verilator](docs/getting-started.md#run-the-fpga-fir-demo) and compare the output to the numerical reference. |

### Try the OFDM lab

Choose **Signal → Project → Load 915 MHz filter example**. Under **Experiments → Use Lab wiring**, run through the receiver. Pin the run, double the sample rate and repeat. The outer bins move beyond the filter passband. [Follow the experiment](docs/studio.md) or [use the Studio Python SDK](docs/studio-python.md).

### Trace an RF power budget

<img src="docs/screenshots/workbench-directional-link.png" alt="Directional link at 915 MHz with two radios, two cables and a simulated receiver reading at 10 m." width="800">

In the [directional link](docs/free-space-link.md), double the separation from 10 m to 20 m. The modeled receiver loses about 6 dB. Turn the receiving antenna away to lose another 25 dB. Pass [the same project](dist/examples/free-space-link.fluxbench.json) to [`run_rf_power_project`](docs/python-api.md#solve-a-workbench-rf-power-budget) to repeat the calculation in a script.

## Electronics and robotics demonstrations

These additional workbenches demonstrate bounded circuit analysis, firmware and robot behavior; they are not replacements for PCB design or general robot CAD and physics simulation.

### Diagnose an Arduino circuit

In the [browser Workbench](docs/getting-started.md#open-the-workbench), [use the D13 probe](docs/getting-started.md#run-the-arduino-blink-bench) to find a missing ground connection.

1. Choose **Project → Load Arduino Blink**.
2. Select **Start simulation → Probe D13**. The pin toggles while the LED stays dark.
3. Choose **Connect GND to LED K** and restart the simulation. The LED now follows D13.

![Arduino Uno with the ground wire connected. The LED is on and the D13 probe reads HIGH.](docs/screenshots/workbench-blink.png)

**Project → Export project** saves the wiring and settings. The menu also exports a wiring SVG and cable CSV. [Build a button and LED circuit](docs/getting-started.md#build-a-button-and-led-circuit) or try the guided **Breadboard** tab. The [Uno temperature alarm](docs/sensors.md) demonstrates sensor presets.

### Explore a tabletop robot

Open [Robotics Studio](docs/robotics-studio.md) to replay the fixed line-following model or edit an illustrative assembly. [Design connections](docs/robotics-connectivity.md) are generic point-to-point links, not validated manufacturer pinouts. Custom layouts do not drive the behavioral plant; exported drawings are assembly references, not fabrication drawings. For the compiled Uno replay, see [wire to robot motion](docs/electronics-robotics.md).

## Know what you're measuring

- **RF World** uses behavioral front ends with configurable assumptions; the [comparison workflow](docs/world-validation.md) and its automated examples use synthetic I/Q. A model is not a hardware-validated radio profile until independent measurements meet defined tolerances. The models omit USB and firmware timing.
- **Browser Workbench** reports sensor voltages, ADC counts, digital logic, carrier power in dBm and sampled I/Q levels in dBFS. The GPIO preview does not calculate LED current or resistor sizing. [Circuit analysis and exchange](docs/spice.md) use bounded device models and connectivity netlists, not PCB footprint, geometry or fabrication data.
- **Local integrations** require their respective tools. The [Workbench Python bridge](docs/python-api.md) uses Node.js 22+. The [HDL runner](docs/hdl-and-iq.md) also needs Verilator, GNU Make and a C++ compiler. The local UHD simulator exercises host streams. [Physical UHD and SoapySDR endpoints](docs/world-endpoints.md) require drivers and explicit opt-in for transmission.

[Documentation](docs/README.md) · [Verification and CI](docs/verification.md) · [Roadmap](docs/roadmap.md)

## Shared projects

Run the [FluxBot One example and shared project checks](docs/shared-core.md) in local Studio, Python or the CLI.
