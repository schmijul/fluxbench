# C2 clock resampling experiment

C2 remains blocked. This experiment runs only in the benchmark process. The
default RF World, saved projects and CI command still use the full sinc
calculation. No hardware was measured.

From the checkout with NumPy installed, run

```sh
export PYTHONPATH=python:tests/python
python3 -m unittest test_clock_phase_table test_rf_hardware test_frontend test_snr_channels test_world_devices test_world_rf_correctness test_world test_world_channels
python3 examples/python/benchmark_clocked_awgn.py --compare-table
```

The optional second run rounds the fractional TX position to the nearest
1/8192 sample and selects a precomputed, normalized 129-tap Kaiser sinc.
The two endpoints are included. The table occupies 8,455,176 bytes in float64.
This approximation changes samples. It must not silently replace exact
weights. The test checks the impulse response against a direct Kaiser formula
and a 0.4 fs tone at +50 ppm across uneven reads and a burst boundary.

## Cloud measurements

Linux x86-64, Python 3.12.14, NumPy 2.3.5. Three consecutive comparisons
after development, each with a warmup and five timed simulated captures.
Each timing includes TX send and RX receive of 131,072 samples at +20 ppm
with 20 dB AWGN. The benchmark checks the simulated payload against analytical
phase and independently reconstructed seeded noise on all six captures.

| Run | Default MS/s | Experimental MS/s | One-time table setup outside timing |
|---|---:|---:|---:|
| 1 | 0.310 | 1.540 | 29.0 ms |
| 2 | 0.319 | 1.613 | 41.7 ms |
| 3 | 0.303 | 1.602 | 27.7 ms |

Maximum residual EVM rose from 0.00000445 to 0.00006878. Maximum absolute
SNR error was 0.03050 dB in both runs. The gates remain 0.001 and 0.1 dB.
These results cover the benchmark waveform only. The table does not speed
up the distinct partial-band overlap filter.

## Remaining cost

20 MS/s allows 6.554 ms per capture. In isolated timings, complex noise
generation took 6.07 ms and a representative complex RX rotation took
4.74 ms. Their combined time already exceeds that budget on this host.
These are separate microbenchmarks, not an end-to-end lower bound. Before
changing the production resampler, evaluate memory traffic and combining
the noise and rotation passes while retaining seed and block invariance.
Laptop throughput remains unverified.

```python
from statistics import median
from timeit import repeat
import numpy as np
from fluxbench.channels import _complex_normal

rng = np.random.default_rng(42)
n = 131072
x = np.ones(n, dtype=complex)
noise = lambda: _complex_normal(rng, (n,))
rotation = lambda: x * np.exp(-1j * (2*np.pi*18300*(np.arange(n)/20000400)))
for operation in (noise, rotation):
    print(median(repeat(operation, number=20, repeat=7)) * 1000 / 20, "ms")
```

## Buffer reuse follow-up on graph/C2

The existing Gaussian generator already returns contiguous pairs of float64
values. View those bytes as complex128, normalize in place and use the fresh
noise buffer for the channel output. Leave custom RNG buffers alone. For the
oscillator, reuse the phase and exponent arrays. Keep the final complex
multiply in its original form because forcing an output buffer changed the
last bit in a local comparison.

Three alternating runs compared commit `205106e` with the buffer changes,
on the same Linux cloud host with Python 3.12.14 and NumPy 2.3.5. Each
number is the median of five timed captures after warmup, in MS/s.

| Pair | Original sinc | Updated sinc | Original table | Updated table |
|---|---:|---:|---:|---:|
| 1 | 0.301 | 0.314 | 2.021 | 2.474 |
| 2 | 0.261 | 0.319 | 2.050 | 2.340 |
| 3 | 0.284 | 0.293 | 1.933 | 1.767 |

The table remains experimental. It was slower after the change in pair 3.
No sustained speedup or laptop result is established. Maximum EVM stayed
at 0.00000445 for sinc and 0.00006878 for the table. Maximum absolute SNR
error was 0.03050 dB throughout.

For 131,072 samples the isolated allocation peaks tracked with tracemalloc
fell from 4,326,784 to 2,097,776 bytes for Gaussian generation and from
5,243,936 to 3,278,528 bytes for RX rotation. These are transient buffer
measurements, not whole-process memory. Median times across three batches
of seven repeats of 20 calls were 4.89 to 3.83 ms and 6.14 to 3.56 ms,
respectively. The updated sum still exceeds the 6.554 ms capture budget.

Run the allocation and numerical tests and compare both versions from the
repository root with NumPy installed.

```sh
PYTHONPATH=python:tests/python python3 -m unittest test_rf_buffers
baseline=$(mktemp -d)
git archive 205106e python/fluxbench | tar -x -C "$baseline"
for run in 1 2 3; do
    for src in "$baseline/python" python; do
        PYTHONPATH="$src" python3 examples/python/benchmark_clocked_awgn.py --compare-table
    done
done
```

A separate byte comparison against the archived code covered 18 simulated
20 MS/s, 915 MHz AWGN captures (seeds 0, 7, 973, clock offsets +20, −33,
0 ppm, single and split reads) and 54 more with phase noise, LO offsets,
AWGN, Rayleigh and Rician. Each matched its own baseline. The 18 AWGN
comparisons also matched on NumPy 2.2.4.

This preserves the existing block timing convention. In a separate constant
signal check with seed 13 and +20 ppm, dividing 8,192 samples into reads of
1, 100, 3,000 and 5,091 changed 1,466 complex samples by at most 8.76e-15
in absolute magnitude on the original code. Adding a block start time to
a local sample time can round differently from dividing the absolute tick
by the sample rate. The noise sequence itself is partition independent.
Any change to this oscillator convention needs explicit replay compatibility.
