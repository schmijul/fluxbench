# Wiring exports

Use **Project → Wiring SVG** and **Project → Cable CSV** to save both formats. The SVG is a standalone diagram with numbered component and cable references. Open it in a browser and choose **Print → Save as PDF**, using landscape orientation and fit-to-page scaling. Use the CSV for checking or sorting the connections.

The export reads the project's connection graph. It includes the source and destination, logical pins, cable direction, signal domain, and any assigned length and loss. Unspecified length or loss cells are blank. A cable between devices with unequal known logic voltages is marked as requiring translation. References are stable for the same graph. Changing the graph may reassign generated references.

## Try it with the FIR example

1. Load **FPGA Studio → Load FIR demo** and go to **3D Workbench**.
2. Export the SVG and CSV and find the FPGA, I/Q source, monitor, button and LED in the diagram.
3. In the CSV, confirm there are two `iq` cables, two `gpio` cables and two `ground` cables. The I/Q source's `IQ_OUT` leads to FPGA `IQ_IN`, and FPGA `IQ_OUT` leads to the monitor's `IQ_IN`. The two ground wires share the FPGA's `GND` port.
4. The FIR's component pins describe virtual interfaces. Select the physical board and its voltage and pin profile before using a logical port as a soldering or wiring reference.

![Exported FIR wiring diagram with all six cables labeled and a cable schedule below](screenshots/fir-wiring.png)

## Physical pins and logical ports

- The Uno mapping covers DIGITAL 0–7, DIGITAL 8–13, ANALOG IN and POWER. For a common `GND`, the drawing uses POWER pin 6. [Arduino Uno R3 pinout](https://docs.arduino.cc/static/c57a658e0f7afad334f6f73e82dfd83d/A000066-full-pinout.pdf)
- The B200mini mapping uses J1 TRX and J2 RX2 for RF, and the published J6 GPIO pin numbers where the project uses those pins. Pins with the same logical ground or supply label can have additional physical positions on J6. [Ettus B2x0 device manual](https://files.ettus.com/manual/page_usrp_b200.html)
- A generic FPGA, I/Q endpoint, LED, button or RF module has no selected physical revision. Those rows carry the logical port and an uncharacterized pin marker. For ESP32, use the header pinout of the actual development board.

The exporter functions are synchronous and work from a browser or Node.js. Both return strings.

```js
import { wiringSvg, wiringCsv } from "./dist/export/wiring.js";

const drawing = wiringSvg(project);
const schedule = wiringCsv(project);
```

[Documentation index](README.md) · [Roadmap](roadmap.md)
