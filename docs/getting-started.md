# Getting started with Fluxbench

## Use your own Python I/Q

[RF World](world.md) connects your own modem's complex NumPy samples to virtual radios and propagation models. Install it in a virtual environment with `python -m pip install './python[world]'`; see the [Ubuntu setup](ubuntu.md) and [reference experiment](world.md#run-the-reference-experiment). RF World runs locally without Node.js or radio hardware.

## Open the workbench

Clone or download the repository. Run this command from its root and open <http://localhost:8000>.

```sh
python3 -m http.server 8000 --directory dist
```

A fresh browser session opens an **Untitled bench**. A previously saved project on the same origin is restored instead. Open **Components** and add a part. The workbench starts in **Top view**; switch to **3D perspective** from the view menu if you prefer. Click an existing part to inspect its settings. To add a connection, choose **Connect cable**, then click its source and destination pins. Open **Signals & connections → Connections** to inspect or remove wires. **Save** stores the circuit in the current browser and origin.

## Run the temperature alarm

Choose **Project → Load temperature alarm** and start the simulation. Move the slider from 22 °C to 40 °C. Probe A0 to see its reading change from 147 to 184 counts. The LED and active buzzer follow the sketch’s threshold. [See the sensor library and Python controls](sensors.md).

## Build a button and LED circuit

Choose **Project → Load Button and LED** to run the wired example, or follow the steps below to build it yourself.

![Opening the button and LED example, starting the simulation and inspecting Bench tools](screenshots/virtual-bench-demo.gif)

1. On the blank bench, add **Arduino Uno**, **Push Button** and **LED** using **Components**.
2. In **Bench Tools**, connect button OUT → Uno D2, Uno D13 → LED A, and Uno GND → LED K. The pin selectors validate each connection.
3. Open **Code Editor** and enter this sketch for the Uno:

```cpp
void setup() {
  pinMode(2, INPUT);
  pinMode(13, OUTPUT);
}
void loop() {
  digitalWrite(13, digitalRead(2));
  delay(20);
}
```

4. Return to the workbench and start the simulation. Open **Bench tools** and select D2 or D13 in the digital probe. Collapse the drawer if you like; the measurement and virtual push button remain available while the simulation runs. The readout changes LOW → HIGH → LOW as you press and release it.
5. Use **Project → Export project** to download the circuit and sketch, and **Open project** to restore them in another browser.

This is a digital logic model, not an electrical simulation: it does not calculate voltage, current, resistance or real button wiring.

### Measure a digital wire

While the simulation runs, click a wire or choose a measurement target in **Bench tools**. In the diagnostic below, D13 drives one wire HIGH and D12 leaves the other undriven. The two wires have different logic states even though they start on the same board.

![Measuring a driven HIGH wire and an undriven wire on an Arduino Uno](screenshots/arduino-tap-to-measure.gif)

## Run the Arduino Blink bench

![Diagnosing a missing LED ground with the D13 probe](screenshots/workbench-blink-diagnosis.gif)

1. Choose **Project → Load Arduino Blink**. D13 is wired to the LED anode (A). The cathode (K) starts disconnected.
2. Select **Start simulation**, then **Probe D13**. The D13 readout and its Signal Monitor trace alternate between HIGH and LOW once per second. The LED stays off because the return path is open.
3. Select **Connect GND to LED K**. A wiring change stops the simulation. Select **Start simulation** again and compare the two readouts. The LED is on while D13 is HIGH and off while D13 is LOW.
4. To reproduce the fault, open **Connections** and remove the **Ground** row. Restart. D13 still toggles, and the LED stays off. Reconnect ground and restart to restore the blink.
5. Stop the simulation, open **Code Editor** and change both `delay(1000)` calls to `delay(250)`. Restart to see a faster blink. **Save** keeps the project in this browser. **Project → Export project** saves a copy that you can reopen with **Open project**.

This example models digital GPIO. LED current and resistor sizing require an electrical model. For a circuit you can operate while the sketch runs, try the [button and LED exercise](#build-a-button-and-led-circuit).

## Send a packet in RF Link

1. Open **RF Link** and select **Send packet**. In the baseline case the receiver decodes the data, then sends a separately encoded acknowledgment back to the transmitter.
2. Try **Weak signal** and **Frequency offset**. Compare received signal power and SNR: a strong signal can still fail to decode if the carrier is offset.
3. Try **Lost ACK**. The first receiver accepts the data, but extra loss on the return path prevents the sender from decoding the acknowledgment.
4. Adjust the filter cutoff, amplifier gain and channel in the same fixed topology. Compare the simulated power readings and rerun. Use the [local Python API](python-api.md) to repeat the run or sweep settings.

This is a fixed sampled BPSK experiment, not a hardware emulator. It leaves the open Workbench project unchanged and does not transmit on real RF equipment.

## Replay a UHD-style I/Q file

Open **RF Link → UHD file example**. Use the bundled recording or select your own little-endian interleaved SC16 file and set its sample rate. Compare input and simulated receive levels in dBFS, then adjust the filter.

The input settings follow the [Ettus UHD file example](https://github.com/EttusResearch/uhd/blob/v4.9.0.0/host/examples/tx_samples_from_file.cpp). This workflow replays I/Q in the same file format. It does not compile C++, load UHD, discover radios, or transmit over the air.

## Probe a waveform and spectrum on the Workbench

Choose **Project → Load RF spectrum probe**, then **Start I/Q**. Tap a cable in the Workbench, or choose it using **Bench tools → Measure a wire or pin**. The probe label shows the actual cable endpoints and distance from its source. Use the cable position slider to choose an exact distance.

An RF connection starts with 0 dB loss. Choose **Add cable model** on the probe and enter a physical length and a loss in dB/m at your signal frequency. The probe shows the distance from the source and the loss at that point. **Remove model** restores the ideal connection. Saved cable models retain their settings.

**Pause** to hold a sample window. Switch between **Time** and **Spectrum** to inspect the same samples. Tap another cable to compare the same sample indices on the other side of a filter. **FFT settings** controls the window size and window function; changing the size changes the sample window for both views. The frequency axis is relative to the modeled carrier. In the bundled example, the first cable is 7 m at 1 dB/m, so moving from its beginning to its end drops the I/Q level by 7 dB. The filter attenuates the 220 kHz tone relative to the 20 kHz tone.

Under **I/Q source**, select a virtual transmitter and sample rate. You can send an OFDM message, load a recording, paste normalized I,Q pairs or generate tones.

- **OFDM packet** converts up to 96 UTF-8 bytes to I/Q pairs. [Build the link from scratch](iq-packet.md) and read the payload at RX.
- **Files** support SC16, CI16, CF32, NumPy, CSV and SigMF. Select both files of a SigMF pair. The limit is 8,192 complex samples.
- **Typed pairs** accept up to 4,096 lines. Separate I and Q with a comma, semicolon or whitespace.
- **Generated tones** combine up to eight frequencies. Set level in dBFS, phase in degrees and length in samples. Each frequency must fall strictly inside the Nyquist interval.

The Workbench converts the selected samples to signed little-endian SC16 and reports clipping outside ±1. The finite replay runs in simulated time. This sampled model supports a single unbranched path from the selected TX through supported cables, filters and amplifiers. It uses uniform cable attenuation and does not model cable delay, propagation, splitters, reflections, or measured hardware response. Sampled values are in dBFS, separate from the Workbench's carrier-power estimates in dBm.

**Save** and **Export project** include typed pairs and tone settings directly. For local files they store the selected transmitter, sample rate and SHA-256 fingerprint. The file bytes and name stay on your machine. Keep the original file. After reopening, select it again under **I/Q source**; the file can be renamed, but different contents cannot resume that replay. Then choose **Start I/Q**. If you no longer have the original, choose **Use bundled SC16** before attaching a replacement. Matching the fingerprint requires HTTPS or localhost. This does not affect the separate stock UHD run, which supplies its own I/Q.

## Run the RF control demo

1. Choose **Project → Load RF Control**. An Arduino Uno is wired to an RF amplifier; a USRP source feeds the amplifier and a two-way splitter.
2. Select **Start simulation** and inspect the **Signal Monitor**. The Uno toggles D7 once per second. The splitter output rises to about 15.9 dBm when the amplifier is enabled.
3. Stop the simulation, open **Connections** and click an **RF cable** entry. If you increase its length from 1 m to 5 m at 0.3 dB/m, the simulated signal drops by 1.2 dB while the amplifier is enabled.
4. To change the switching rate, open **Code Editor**, choose the Uno and edit the two delays before restarting.

![RF Control showing the Arduino, USRP, amplifier, splitter and live signal monitor](screenshots/signal-monitor.png)

The RF panel displays power calculated from cable loss, gain and splitter loss. The Arduino and ESP32 preview runs a subset of sketch code for GPIO, delays and conditional logic. The browser subset truncates integer division toward zero; Uno signed integer arithmetic is 16-bit (decimal long literals are 32-bit), and unsupported overflow stops execution with a line diagnostic. Floating-point calculations remain approximate, not a byte-accurate AVR emulation. Digital pins are checked against the controller preview. A floating digital input configured as `INPUT_PULLUP` reads HIGH, while an explicitly driven LOW stays LOW; this does not model a physical pull-up resistor. The ESP32 preview uses 32-bit signed integers and does not model its ADC. Cross-controller sketch input propagation is unsupported and generates a warning; the signal display may still show the source drive.

## Run the FPGA FIR demo

Use a non-root Linux account with a [working bubblewrap sandbox](ubuntu.md#native-hdl-and-firmware). Install **Node.js 22 or later**, **Verilator 5 or later**, GNU Make and a C++ compiler. Verify that `verilator --version` works in your terminal, then run the local workbench from the repository root.

```sh
npm start
```

1. Open the printed local URL. The default is <http://127.0.0.1:4174>.
2. Choose **FPGA Studio → Load FIR demo**. Switch to **3D Workbench** to inspect I/Q Source → FPGA → Signal Monitor. The example also wires a push button into the FPGA and an LED to its output.
3. Return to **FPGA Studio** and select **Run HDL**. The reference check should match **256 output samples across 262 captured cycles**, including the initial reset and tail cycles.
4. Inspect the spectra below the results. At the demo clock of 1 MHz, the filter preserves the tone near 31.25 kHz and attenuates the tone at 375 kHz.
5. Under **Inspect captured cycle**, select a cycle and click **Apply cycle to workbench**. Return to **3D Workbench** to see the captured GPIO output reflected in the LED.

![Probing the FIR output wire between the FPGA and the Signal Monitor](screenshots/fpga-workbench.png)

The browser-only server supports editing, wiring and previewing the existing GPIO/RF models. Use the URL from `npm start` for HDL compilation. If both servers are running, each origin has its own browser save.

[Run your own HDL and I/Q](hdl-and-iq.md) · [Documentation index](README.md)

## Share and reopen a project

Open **Project → Export project** to download a `.fluxbench.json` file with the circuit, wiring, sketches, HDL, FPGA I/Q component samples and run settings. Use **Project → Open project** in another browser to reload it. Confirm replacement when the open circuit has unsaved edits. A malformed file leaves the current workbench intact. The sampled RF Workbench stores a reference to a locally selected SC16 recording, not its samples. Older projects have no saved RF replay source; the Workbench labels the bundled fallback and records its transmitter and rate on the first successful run.

You can also open the [portable FIR project](../dist/examples/fir.fluxbench.json) via **Project → Open project**. Reopening it in a fresh browser and selecting **FPGA Studio → Run HDL** reproduces the reference comparison.

Use **Project → Wiring SVG** for a printable connection plan. Open the downloaded SVG in a browser and use its print dialog for PDF. **Cable CSV** exports the endpoint list and, where applicable, the cable length and attenuation. [Wiring export reference](wiring.md)
