# FPGA functional simulation

## Architecture decision

The existing Canvas scene, catalog, connection validation, GPIO model and browser storage continue to own the circuit. I/Q takes a separate, directed stream connection. This preserves the existing scalar RF model and lets the FPGA port contract carry signed samples through a new source and monitor.

A browser build of an HDL simulator would require a WebAssembly toolchain, HDL compilation in the browser or a remote compile service, and additional compiler assets. The MVP adopts the same approach as Fluxbench's native RTL experiment. A loopback-only Node server runs an installed Verilator and compiles a fixed testbench alongside the user's source. The browser remains a static app that can edit circuits, code and vectors. Running HDL needs the local service. The service uses one temporary build directory and one active job. It accepts source, scalar configuration and sample data from the same origin. It has no project-controlled file arguments or tool paths.

## Recorded I/Q and digital wiring

- CSV accepts signed base-10 16-bit integers per row and an optional `i,q` header. Binary `sc16` uses interleaved signed little-endian 16-bit I and Q values. Maximum 8,192 pairs per run. Set the clock to the capture sample rate when plotting a recording at one pair per cycle.
- The time traces keep invalid cycles as gaps. Each two-sided spectrum uses the longest contiguous valid span of its stream, at one sample per configured clock cycle.
- A closed button drives HIGH for the run, overriding that lane of the unconnected-input mask. Share FPGA GND with the button GND. For an LED, wire a GPIO output to A and connect K to FPGA GND. The selected captured cycle drives the virtual LED.
- Provide one HDL source buffer with the top and any helper modules. The generated testbench supplies reset, clock, input validity and I/Q. Verilator compiles the source. Fluxbench does not parse or interpret HDL for execution.
- This is functional, two-state simulation at the listed ports. Physical GPIO voltages, propagation delays, configured FPGA fabric, peripheral timing and vendor bitstreams require separate tools.

## Interfaces

The FPGA component type is `fpga`. Its optional part fields are `source` (HDL), `top` (default `fluxbench_top`) and `reference` (`"fir5"` for the demo). Numeric properties are `clockHz`, `resetCycles`, `tailCycles` and `gpioMask`. Defaults are 1000000, 2, 4 and 0. Its pins are `IQ_IN`, `IQ_OUT`, `GPIO_IN0`–`GPIO_IN7`, `GPIO_OUT0`–`GPIO_OUT7` and `GND`. An `iqSource` has `IQ_OUT` and holds `samples` (array of signed 16-bit [I,Q] pairs); an `iqMonitor` has `IQ_IN`. The app uses its existing scene and connection graph. Button OUT can drive an FPGA GPIO input with shared ground. FPGA GPIO outputs can drive grounded LEDs (and RF amplifier EN if implemented). Connecting each digital I/Q stream is a single directed connection. One selected FPGA is simulated per run.

A top module has scalar `clk`, active-high synchronous `rst`, `in_valid` and `out_valid`; signed 16-bit `in_i`, `in_q`, `out_i`, `out_q`; and 8-bit `gpio_in`/`gpio_out`. The fixed testbench drives each cycle before its rising edge and observes the settled output after it. Cycle 0 is the first reset cycle. Samples arrive once per cycle after reset; optional tail cycles have deasserted input valid. Capture includes invalid cycles. The clock period is set in simulated time. HDL simulation verifies functional behavior at the declared ports.

Loopback API `POST /api/fpga/simulate` sends `{source,top,clockHz,resetCycles,tailCycles,gpioMask,samples}`. Source is plain Verilog or SystemVerilog in a single buffer (multiple modules permitted). Clock in Hz is an integer 1000..200000000. Reset 1..64 cycles, tail 0..256, GPIO mask 0..255, sample count 0..8192, data signed integer I/Q pairs. Zero samples can be used for GPIO-only runs. On success: `{status:"ok",backend:"verilator",toolVersion,clockHz,cycles:[{cycle,reset,input,output,gpioIn,gpioOut}],diagnostics:string[]}`. An invalid stream sample is `null`; otherwise it is an [I,Q] pair. Failure returns `{status:"error"|"unavailable",backend:"verilator",diagnostics:string[]}`. `GET /api/fpga/status` returns `{backend:"verilator",available:boolean,toolVersion?,diagnostics:string[]}`.

Node runner exports `simulateFpga(request,{signal,verilatorPath})` and `fpgaStatus({verilatorPath})` in `native/fpga/simulate.mjs`. Dist component integration helper `dist/fpga/wiring.js` exports `fpgaWiring(state,id)` returning `{sourceId, monitorIds, gpioMask}`. A malformed relevant wire throws a readable error. `sourceId` is null for a GPIO-only run, `monitorIds` can be empty, and gpioMask combines the board mask and connected button states.

DSP utilities in `dist/fpga/iq.js` export `parseIqCsv(text)`, `parseIqSc16(arrayBuffer)`, `spectrum(samples,sampleRateHz)` returning [{frequencyHz,dbfs}], `firReference(samples)` returning [I,Q] pairs, and `compareFir(samples,cycles,resetCycles)` returning {passed,compared,message,firstMismatch}. `dist/fpga/example.js` exports `createFirExample(source)` returning a fresh workbench state and `DEFAULT_HDL` for newly added FPGA components. The real demo HDL file is `dist/examples/fir.sv`.

Browser panel `dist/fpga/panel.js` exports `mountFpgaPanel(host, hooks)`, returning `{refresh(),activate(id?) , invalidate()}`. Hooks are `getState()`, `loadExample()` (async loads a fresh state in the app), `update()` (repaint and refresh connection metadata after properties change), and `onOutputs(id,mask)` (apply selected cycle's output to scene, pass null mask to clear). Panel owns its editor, vectors, import, setting controls, run actions and plots. The shell switches between workbench, sketch and FPGA tabs.
