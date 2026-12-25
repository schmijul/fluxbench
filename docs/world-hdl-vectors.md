# RF World stimulus and golden integer vectors for HDL tests

FluxBench can supply a local cocotb or other HDL test with simulated received
I/Q and a caller-owned fixed-point reference. This is data-only; it does not
compile or execute HDL, validate hardware, or infer what a modem should output.

```python
import numpy as np
from fluxbench import World, channels
from fluxbench.hdl_vectors import FixedPoint, export_hdl_vectors, replay_hdl_vectors

def half_iq(codes):
    return codes.astype(np.int64) // 2

world = World(seed=73, trace_samples=0)
tx = world.add_radio(name="tx")
rx = world.add_radio(name="rx")
world.connect(tx, rx, channels.AWGN(30))
iq = np.tile([0.25 + 0.25j, -0.25 + 0.25j], 500)
fmt = FixedPoint(bits=16, fractional_bits=15)
export_hdl_vectors("vectors", world, tx, rx, iq, half_iq,
                   input_format=fmt, reference_format=fmt,
                   reference_id="signed-floor-half-v1")
replay_hdl_vectors("vectors", "replayed-vectors", half_iq,
                   reference_id="signed-floor-half-v1")
```

Both target directories must be new. Configure and connect the World before
calling the exporter; it forks the simulation and leaves its original state
unchanged. Use a fresh World and data-only serializable channel configurations.
The stimulus is actual simulated **RX** IQ, not the pre-channel TX waveform.
It is quantized once with round-to-nearest, ties-to-even and signed saturation;
the JSON counts clipped components. The caller's trusted reference model takes
a copy of these integer codes and returns a two-column integer matrix. A
noninteger or out-of-range reference is rejected (not silently rounded or
clipped). Output sample count may differ from input; the caller must specify
its HDL algorithm, expected latency and handshake rules when comparing.
The receiver count defaults to the TX waveform length and may be specified
explicitly for unequal clocks or delayed paths.

- `stimulus.npy`, `reference.npy`: shape [sample, 2], columns I and Q, little-endian signed int32 container.
- `stimulus_i.npy`, `stimulus_q.npy`, `reference_i.npy`, `reference_q.npy`: the corresponding one-dimensional lane arrays; suitable for scalar integer reference consumers. They contain sign-extended integer codes, not packed SC16 or unsigned bit patterns.
- `tx_waveform.npy`: original little-endian complex128 input to the simulated TX.
- `scenario.json`: the World configuration.
- `manifest.json`: seed, exact SHA256 for all eight artifacts, tool versions, effective sample rate, signed bit widths, binary fractional bits, scale and array shapes. The mathematical value represented by an integer code is code / scale.

Use `np.load(..., allow_pickle=False)`. To drive a width-`bits` signed RTL
port, the corresponding unsigned bit pattern is code modulo 2**bits. Compare
with signed output codes, not packed bytes. The data-only reference can also
be used in your existing toolchain; its tolerance/latency policy remains the
responsibility of that test.

Replay validates the listed hashes, reconstructs the scenario, reruns the
same callback supplied by the caller and checks the new manifest. No code
path or function is loaded from a manifest. Matching hashes prove byte-level
consistency, not authenticity or correctness of someone else's reference.
Replay requires the same versions and a deterministic reference callback.
The loader is for locally generated trusted scenarios, not a sandbox for
arbitrary imported files. The manifest always states `comparison_status:
"not checked"` and `hardware_validated: false`; executing a separate HDL
test is what establishes a digital comparison.

See the [standalone cocotb example](../examples/cocotb/rf_world_iq/README.md).
Its trusted one-stage I/Q arithmetic-shift RTL has ready/valid flow control;
the test compares against these vectors, tracks handshakes and seed-controlled
backpressure, and reports incorrect, duplicate or missing samples. The
cocotb/simulator and deliberate handshake-error acceptance were not run in
the development environment. Generation/replay is verified, HDL execution is
not checked.
