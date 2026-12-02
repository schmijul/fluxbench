# Fluxbench

A dependency-free 3D electronics workbench for building virtual circuits, testing Arduino-style GPIO sketches, and exploring RF signal chains in the browser.

![Fluxbench 3D workbench showing an Arduino Uno, USRP, RF amplifier, and splitter connected by virtual cables](docs/screenshots/workbench.png)

## Run locally

From the repository root, run the following command and open <http://localhost:8000>.

```sh
python3 -m http.server 8000 --directory dist
```

The application uses native browser modules and Canvas. No package installation or build step is required.

## Run the FPGA FIR demo

Install Node.js 22 or later, Verilator 5 with timing support, GNU Make and a C++ toolchain. Start the optional local simulation server from the repository root.

```sh
node scripts/serve-fpga.mjs
```

1. Open <http://127.0.0.1:4174> and choose **FPGA Studio → Load FIR demo**. The circuit connects **I/Q Source → FPGA → Signal Monitor**.
2. Select **Run HDL**. Verilator builds the selected Verilog/SystemVerilog top and executes the fixed testbench. The FIR reference check compares both signed I/Q lanes and reports the first mismatching cycle.
3. Compare the time-domain plots and spectra to see the passband tone and the attenuated high-frequency tone. Inspect a cycle to see the FPGA GPIO levels. The example's button and LED demonstrate GPIO through the same virtual wiring.
4. To run your own block, edit the HDL or load a `.v` or `.sv` file. Set the top module, clock, reset length, tail length and unconnected GPIO input mask. Import an I/Q capture into a wired source using signed 16-bit `i,q` CSV or interleaved little-endian `sc16`.

![FIR verification showing 256 matching output samples, GPIO inspection, time traces and I/Q spectra](docs/screenshots/fpga-fir-results.png)

The functional test checks the source-level behavior of a single FPGA block at its declared ports. Clock frequency sets simulation time and the I/Q sample rate. Hardware timing, vendor IP and FPGA images require the corresponding device flow. Use the runner locally with HDL you trust. [Port definitions and architecture](docs/fpga-mvp.md)

Run the numerical, circuit and backend tests from the repository root.

```sh
node --test
```

The native cases require Verilator on PATH. The test output reports skipped cases when it is unavailable.

## Try the RF control demo

1. Click **Start simulation**. The Arduino Uno toggles D7 once per second to enable and disable the RF amplifier. The signal monitor shows the amplifier output and power per splitter output.
2. Open the connections panel and click an RF cable. Increasing its length from 1 m to 5 m at 0.3 dB/m adds 1.2 dB of loss.
3. In the code editor, change both delays from 1000 to 250 milliseconds and restart the simulation. You can also load a local Arduino sketch for the selected board.

![Fluxbench signal monitor displaying GPIO states and calculated RF power levels over time](docs/screenshots/signal-monitor.png)

Drag components from the library, select the wiring tool, then click the source and destination pins. Select a component to edit its properties. Save stores the project in the current browser.

## Simulation scope

The Arduino Uno and ESP32 models execute a subset of Arduino sketch source, including digital GPIO, delays and conditionals. The USRP B200mini is a behavioral RF source and receiver. RF power calculations assume a matched signal chain. Results can help check control logic and cable budgets before a hardware test.

## Roadmap

The FPGA MVP supports recorded I/Q and source-level HDL tests. Additional board profiles and device-image validation are separate hardware workflows.
