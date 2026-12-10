# Repeated Verilator stimulus runs

The Node native FPGA API can compile a single DUT and run multiple independent
stimulus sets. Supply HDL, top module and clock once; set samples, GPIO mask,
reset and tail cycles per run:

```js
import { readFile } from "node:fs/promises";
import { simulateFpgaBatch } from "./native/fpga/simulate.mjs";

const source = await readFile("dist/examples/fir.sv", "utf8");
const batch = await simulateFpgaBatch({ source, clockHz: 1_000_000 }, [
  { samples: [[1024, 0], [0, 0], [0, 0], [0, 0]] },
  { samples: [[0, 2048], [0, 0], [0, 0], [0, 0]], gpioMask: 3 },
], { verilatorPath: process.env.FLUXBENCH_VERILATOR });

if (batch.status !== "ok") throw new Error(batch.diagnostics.join("\n"));
for (const run of batch.results) {
  if (run.status !== "ok") throw new Error(run.diagnostics.join("\n"));
  console.log(run.cycles);
}
```

All cases are validated before compilation. Build, tool discovery and
cancellation errors are returned at batch level; run-specific errors are kept in
their ordered result. Each case gets fresh DUT state, a separate private
directory and its own simulation timeout. The build, fixed testbench and
toolchain are shared only within the call: no persistent artifacts, reusable
cache keys, project state or changed behavior for the existing single-run API.
The API accepts 1–32 cases, at most 8,192 I/Q pairs per case and 65,536 simulated
cycles per batch. Only the native Node API exposes batching; the Workbench and
the project CLI still use the existing single-run API.

With Verilator 5+, GNU Make and C++ on PATH, run the real FIR A/B benchmark from
the repository root (requires POSIX sh):

```sh
node native/fpga/benchmark-batch.mjs
```

This checks one real build for 20 different stimulus sets against 20 fresh
builds, including equality of the complete result for every case. The printed
speedup applies only to this repeated native build workflow, not single runs,
interactive Workbench latency or hardware.

## Probe a capture on the Workbench

Start the local runner with `npm start` and open its loopback URL. Load the
FIR demo in FPGA Studio and choose **Run HDL → Probe output in Workbench**.
The scope observes the captured `IQ_OUT → IQ_IN` wire to the Signal Monitor.
Tap the actual source-to-FPGA cable to inspect the input for the same run.
Import different I/Q vectors or edit the HDL in FPGA Studio, then run again;
the previous capture is invalidated as soon as the design or source changes.

HDL, modeled clock, source vectors and wiring survive project export/import.
The temporary run capture does not: rerun it on a local Verilator installation.
This is a captured functional HDL model with ideal digital wire connections,
not FPGA deployment, vendor IP, pin voltage, or physical timing/realtime.
