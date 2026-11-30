# Fluxbench

A dependency-free 3D electronics workbench for building virtual circuits, testing Arduino-style GPIO sketches, and exploring RF signal chains in the browser.

![Fluxbench 3D workbench showing an Arduino Uno, USRP, RF amplifier, and splitter connected by virtual cables](docs/screenshots/workbench.png)

## Run locally

From the repository root, run the following command and open <http://localhost:8000>.

```sh
python3 -m http.server 8000 --directory dist
```

The application uses native browser modules and Canvas. No package installation or build step is required.

## Try the RF control demo

1. Click **Start simulation**. The Arduino Uno toggles D7 once per second to enable and disable the RF amplifier. The signal monitor shows the amplifier output and power per splitter output.
2. Open the connections panel and click an RF cable. Increasing its length from 1 m to 5 m at 0.3 dB/m adds 1.2 dB of loss.
3. In the code editor, change both delays from 1000 to 250 milliseconds and restart the simulation. You can also load a local Arduino sketch for the selected board.

![Fluxbench signal monitor displaying GPIO states and calculated RF power levels over time](docs/screenshots/signal-monitor.png)

Drag components from the library, select the wiring tool, then click the source and destination pins. Select a component to edit its properties. Save stores the project in the current browser.

## Simulation scope

The Arduino Uno and ESP32 models execute a subset of Arduino sketch source, including digital GPIO, delays and conditionals. The USRP B200mini is a behavioral RF source and receiver. RF power calculations assume a matched signal chain. Results can help check control logic and cable budgets before a hardware test.

## Roadmap

Future FPGA support could include HDL block tests with recorded I/Q samples. The current release does not execute device firmware binaries or USRP FPGA images.
