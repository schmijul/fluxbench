# FPGA architecture and interfaces

## Runtime split

The existing Canvas scene, catalog, connection validation, GPIO model and browser storage own the circuit. I/Q uses directed digital stream connections, separate from the scalar RF power calculation.

A browser-hosted HDL compiler would need its own toolchain or a remote compilation service. Fluxbench keeps the browser core dependency-free and uses the installed Verilator toolchain for HDL. The Node runner binds to loopback, accepts requests from its own origin, and compiles user HDL with a fixed testbench. Each run has a temporary build directory. The server processes one run at a time.

```mermaid
flowchart LR
    Source["I/Q Source"] --> FPGA["FPGA HDL"]
    Button["Grounded button"] --> FPGA
    FPGA --> LED["Grounded LED"]
    FPGA --> Monitor["Signal Monitor"]
    FPGA <--> Runner["Local Node runner and Verilator"]
    Monitor --> Plots["Time traces and spectra"]
```

## HDL port contract

| Port | Direction | Type | Meaning |
| --- | --- | --- | --- |
| `clk` | Input | 1 bit | Testbench clock |
| `rst` | Input | 1 bit | Active-high synchronous reset |
| `in_valid` | Input | 1 bit | Input pair is valid |
| `in_i`, `in_q` | Input | Signed 16 bits each | Input complex sample |
| `out_valid` | Output | 1 bit | Output pair is valid |
| `out_i`, `out_q` | Output | Signed 16 bits each | Output complex sample |
| `gpio_in` | Input | 8 bits | Effective digital input mask |
| `gpio_out` | Output | 8 bits | Digital output mask |

The default top module is `fluxbench_top`. Cycle 0 is the first reset cycle. The testbench changes stimulus before each rising edge and observes the settled outputs after it. After reset it supplies one I/Q pair per cycle. Tail cycles deassert `in_valid`. A run retains invalid cycles in its result.

## Circuit fields

- An FPGA is a `fpga` part. Its top-level fields include `source`, `top` and the optional demo `reference`. Its numeric `props` are `clockHz`, `resetCycles`, `tailCycles` and `gpioMask`. Defaults are 1,000,000 Hz, 2 reset cycles, 4 tail cycles and mask 0.
- An `iqSource` part stores `samples` as signed 16-bit `[I, Q]` pairs and exposes `IQ_OUT`. An `iqMonitor` consumes `IQ_IN`.
- `fpgaWiring(state, id)` in [wiring.js](../dist/fpga/wiring.js) derives `sourceId`, `monitorIds` and `gpioMask` from the directed graph and reports invalid wiring. A connected button drives its lane. The board mask supplies unwired lanes.

## Local API

`GET /api/fpga/status` returns the backend name, availability, optional Verilator version and diagnostics. `POST /api/fpga/simulate` accepts a JSON request.

```js
{ source, top, clockHz, resetCycles, tailCycles, gpioMask, samples }
```

`source` has a 256 KiB limit. `clockHz` is an integer from 1,000 to 200,000,000. `resetCycles` is 1 to 64, `tailCycles` is 0 to 256 and `gpioMask` is 0 to 255. Up to 8,192 sample pairs can be sent. A zero-length input supports GPIO-only runs.

A requested FIR reference requires at least one input pair. With an empty or disconnected I/Q source, the simulation may finish but the browser says the reference was not checked and the CLI reports a failed check, not a passed verification. A GPIO-only project without a FIR reference can still complete successfully.

An `ok` result has `backend`, `toolVersion`, `clockHz`, `cycles` and `diagnostics`. Each cycle contains `cycle`, `reset`, `input`, `output`, `gpioIn` and `gpioOut`. Each stream value is a signed pair or `null` when invalid. An `error` or `unavailable` result provides diagnostics.

The same backend is available to Node tests through `simulateFpga(request, { signal, verilatorPath })` and `fpgaStatus({ verilatorPath })` in [simulate.mjs](../native/fpga/simulate.mjs). The [fixed testbench](../native/fpga/testbench.sv) drives the ports and emits cycle records.

## Test evidence and scope

With Verilator 5.032 on PATH, `node --test` ran all 24 tests successfully. The browser demo also matched all 256 FIR output samples across 262 cycles in Chromium. The fixture checks reset, signed arithmetic, I/Q lane order, valid output and the first mismatch. [Test sources](../tests/fpga) · [FIR result screenshot](screenshots/fpga-fir-results.png)

This is two-state functional simulation at the listed ports. Physical GPIO voltages, vendor IP, configured FPGA fabric, peripheral timing and bitstream validation need the device toolchain and hardware.

[Documentation index](README.md) · [Running a capture](hdl-and-iq.md)
