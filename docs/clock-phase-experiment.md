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
