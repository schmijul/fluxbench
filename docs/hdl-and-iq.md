# Run your own HDL and I/Q captures

Start the local FPGA server as described in [Getting started](getting-started.md). Use HDL you trust. Verilator builds and runs generated code on the computer that hosts the loopback server.

![Loading the FIR example in FPGA Studio, running the HDL with Verilator and probing the output in the Workbench](screenshots/fpga-demo.gif)

## Wire the circuit

1. Add an **FPGA Development Board**, an **I/Q Source** and a **Signal Monitor**.
2. Connect the source's `IQ_OUT` to the FPGA's `IQ_IN`. Connect the FPGA's `IQ_OUT` to the monitor's `IQ_IN`. Each stream input has one driver.
3. For digital input, connect **Push Button** `OUT` to a `GPIO_IN0`–`GPIO_IN7` pin, and connect the grounds. The button state remains fixed for the run and overrides the corresponding bit in the board's input mask.
4. For digital output, connect a `GPIO_OUT0`–`GPIO_OUT7` pin to the LED's `A` pin and join its `K` pin to FPGA `GND`. Use the captured-cycle control to set the LED from a result.

For a GPIO-only run, leave the I/Q source disconnected. Fluxbench simulates one selected FPGA per run.

## Configure and compile

In **FPGA Studio**, select your FPGA. Edit the existing source or use **Import .v / .sv**. Keep the top and any helper modules in the same source buffer, up to 256 KiB. Choose the top module name and settings, then select **Run HDL**.

| Setting | Meaning |
| --- | --- |
| **Clock (Hz)** | 1,000 to 200,000,000 Hz. With one I/Q pair per cycle, set it to the capture sample rate. |
| **Reset cycles** | 1 to 64 cycles with active-high synchronous reset. |
| **Tail cycles** | 0 to 256 additional cycles with input valid deasserted. Allow enough cycles for a pipeline to drain. |
| **Board GPIO mask** | Decimal 0 to 255. Each bit sets the input level on the corresponding lane when unwired. |

Use the [HDL port contract](fpga-mvp.md#hdl-port-contract) to define the module interface. The bundled FIR implements it in [fir.sv](../dist/examples/fir.sv).

![FPGA Studio showing the HDL editor, testbench settings and wired I/Q source](screenshots/fpga-editor.png)

## Import a recording

With the source wired, select **Import CSV / SC16** under **Wired IQ source**. A run accepts up to 8,192 I/Q pairs.

- **CSV** has one signed 16-bit integer `I,Q` pair per row. An `i,q` header is optional. For example, `16384,-8192` represents one sample.
- **.sc16** contains signed little-endian 16-bit values in the order `I₀, Q₀, I₁, Q₁, …`. Each pair occupies four bytes.

Malformed imports leave the previous samples in place.

## Read the results

The time plots show signed sample values by simulation cycle. Invalid cycles appear as gaps. The two-sided spectra use the longest contiguous valid span of each stream and the configured clock rate. Compare tones at their expected signed frequencies. The output plots require a wired monitor and valid output samples.

The bundled FIR also compares each lane against an independent numerical convolution with coefficients `[1, 4, 6, 4, 1] / 16`. On failure the check shows the first differing cycle and expected and observed values.

![FIR reference comparison with 256 matching samples, input waveform and spectrum](screenshots/fpga-fir-results.png)

| Symptom | Check |
| --- | --- |
| **Simulator unavailable** | Open the loopback URL printed by `npm start`. Check Verilator 5 or later and run the [Linux sandbox probe](ubuntu.md#native-hdl-and-firmware) as the server user. |
| Compilation fails | Read the diagnostic below **Run HDL**. Check the module name, required port names and widths, and the reported HDL line. |
| Input plots are absent | Confirm the selected FPGA has a connected source with imported samples. |
| Output plots are absent | Connect a Signal Monitor and check that your block asserts `out_valid`. If it pipelines output, increase **Tail cycles**. |
| GPIO value differs from the mask | Check the grounded button on that lane. A wired button supplies the lane's effective input. |

[Documentation index](README.md) · [Architecture and API](fpga-mvp.md)
