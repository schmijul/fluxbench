# Clocked I/Q processing with Verilator

Use `HDLStream` to feed several blocks through the same circuit. Filter history, pipeline registers and the simulation clock persist between calls. Python controls when each block arrives. This is a cycle-level functional simulation with no real-time throughput guarantee.

Use Linux with working unprivileged user namespaces, bubblewrap, prlimit,
Python 3, Node.js 22+, Verilator 5, GNU Make and a C++ compiler. Run from the
repository root with `PYTHONPATH=python`. Install the compiler toolchain under
the system paths visible to the sandbox. `FLUXBENCH_VERILATOR` may select
a compiler under `/usr/bin` or `/bin`. This adapter works without NumPy.

FluxBench runs the Studio sandbox self-test before building. Compilation and
simulation use separate workspaces, cleared environments, and the same resource
limits as Studio. Only the checked executable is mounted read-only into the
simulation sandbox. If isolation is unavailable, the stream fails to start.
Run `FLUXBENCH_TEST_NATIVE=1 python3 tests/python/test_hdlstream.py -v` to
check isolation and compare the simulated FIR against integer convolution.

## Check a filter across two blocks

The bundled [FIR](../dist/examples/fir.sv) implements taps [1, 4, 6, 4, 1] / 16. At 20 MHz with one valid input every two clock cycles the input rate is 10 MS/s. An impulse split across calls gives all five taps, including the filter history from the first block.

```python
from fluxbench.hdlstream import HDLStream

with HDLStream(clock_hz=20_000_000, cadence=2) as dut:
    first = dut.process([0.5j, 0j], gpio=8)
    second = dut.process([0j, 0j, 0j])
    assert first["samples"] + second["samples"] == [
        0.03125j, 0.125j, 0.1875j, 0.125j, 0.03125j
    ]
    assert first["inputCycles"] == [2, 4]
    assert first["timestampsPs"] == [125000, 225000]
    assert first["gpioOut"] == [8, 8]
    assert second["cycles"] == [6, 8, 10]
    assert dut.cycle == 12
    print(dut.hdl_sha256, dut.sample_rate)
```

## Timing and limits

- Entering the context builds a private model, starts it and asserts reset for two clocks by default. Exit closes the process and discards the build. Use one caller per model.
- Each transaction covers `[startCycle, stopCycle)`. The first valid input is on the first rising edge. Each sample consumes exactly `cadence` clocks, including the last sample. The GPIO byte is held for the transaction.
- `inputCycles` marks input-valid edges. The parallel arrays `cycles`, `timestampsPs`, `samples` and `gpioOut` record output-valid edges only. A circuit may emit a different number of samples from the input count. With a one-cycle pipeline, a last sample may appear in the next transaction.
- `idle(n)` clocks the model with input-valid low and collects pending outputs. Send valid zeros to advance the bundled FIR's delay line. `reset()` asserts reset again and advances simulated time. Neither operation restarts the process.
- `clockHz` is the requested integer frequency, 1 kHz to 200 MHz. `periodPs` is the nearest integer picosecond period. The rising edge on cycle k is at `k * periodPs + periodPs // 2` picoseconds. `dut.sample_rate` reflects this rounding and cadence from 1 to 128. Simulated timestamps are relative to the model start and independent of receiver hardware timestamps.
- Use finite complex samples. Each component is rounded to signed Q1.15, with integers from −32768 to 32767. Overflow raises an error. Each call accepts up to 8,192 samples and up to 65,536 cycles. Split longer sequences across calls. Input validation happens before advancing the model.
- A build has a 90-second wall-clock limit. Each sandboxed process has a 60-second cumulative CPU limit, including the persistent simulator across calls. Each model exchange has a 10-second limit and a 4 MiB response limit. A failed exchange closes the model because its clock may have advanced. Start a fresh context and replay the necessary input history.

## Custom HDL

Use `HDLStream(trusted_hdl="my_filter.sv")` only with a reviewed, trusted source. Verilator generates native code. Review [security guidance](../SECURITY.md) before running it. Provide a single self-contained file of at most 256 KiB with the `fluxbench_top` ports shown in the [reference HDL](../dist/examples/fir.sv). Use rising-edge synchronous logic, active-high reset, signed 16-bit I/Q lanes and 8-bit GPIO. Studio source restrictions apply. Include directives, DPI and system tasks such as `$display` and `$finish` are rejected. Use assertions to flag invalid simulation states. The driver uses one clock, a 1 ps timescale and Verilator's `--no-timing` option. It does not model board propagation, analog effects or FPGA timing closure.

For recorded input, check channel order and sample rate in the [receiver streaming guide](streaming.md). For finite Studio project runs, see the [Python guide](studio-python.md).
