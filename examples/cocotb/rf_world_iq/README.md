# RF World → a cocotb test

From the repository root, with the Python package plus its NumPy `world` extra
installed, create a **new** output directory:

```sh
python examples/cocotb/rf_world_iq/generate.py examples/cocotb/rf_world_iq/vectors --seed 73
```

The example sends simulated QPSK through the RF World AWGN channel, quantizes
the received I/Q into signed 16-bit codes with 15 fractional bits, and writes
the expected integer arithmetic shift (one registered sample) for the local
`iq_half.sv` model.

To actually verify the HDL, install cocotb 2.x and a supported simulator yourself
(for example Icarus Verilog or Verilator). Then, **only for this trusted local RTL**:

```sh
make -C examples/cocotb/rf_world_iq SIM=icarus
# or: make -C examples/cocotb/rf_world_iq SIM=verilator
```

The test drives the same input until accepted, applies deterministic random
output backpressure, checks valid/data stability during stalls, compares every
accepted output with the independently computed integer result, and fails on
extra/missing/wrong outputs or timeout. The seed and first mismatch identify a
reproducible failure. This does not replace the project's HDL runner or its
reference gate. No compiler is launched by vector generation or replay.

**Verification status**
The [pilot regression](../../../tests/pilot/acceptance.py) ran the trusted
fixture with Icarus 12 and cocotb 2.0.1, then repeated the test with input
ready stuck high. The mutant failed at cycle 4 with seed 109 in the XML.
For this cocotb version, the alternative Verilator command requires 5.036
or later. FluxBench pins 5.032 for its separate Studio simulator.
