# F-07 verification of the C++ client and modem checks

All results below come from **software simulations**. The C++ test communicates with
RF World over local pipes. It requires a C++17 compiler. The reference run used
GCC 14.2, Python 3.12.14 and NumPy 2.3.5 on Linux. From the repository root run

```sh
PYTHONPATH=python:tests/python python3 -m unittest -v test_foundation_clients test_world_pipe test_modem_verification test_world_report_provenance
```

All 17 tests ran and passed. This includes the existing BPSK CLI checks at
20 seeds and the two 1,000,000-pair CF32 transfers. The following cases exercise
additional independent inputs in [test_foundation_clients.py](../tests/python/test_foundation_clients.py).

## Complex echo across a partial read

The [C++ client example](../tests/world/quadrature_echo.cpp) sends seven
complex symbols and two tail zeros at 125 kS/s. Its exact sample reference is
`y[n] = x[n]/2 + j*x[n-2]/4`, with zero input for negative indices. Every
value is exactly representable in binary32. The client computes the echo by
swapping the real and imaginary parts and negating the new real part. RF World
uses convolution with synthetic taps. All nine pairs matched, including across
a four-sample read. The simulated duration was 72 µs.

The queue holds five samples. The test retries a blocked send and checks that
STOP fails until all samples are drained. A scripted peer also returns three
impossible acknowledgements. At `0416dd3`, the client accepted RX
data before any send, successful STOP with an unread sample, and a successful
send over capacity. The client now rejects all three by tracking the accepted
but unread count. These checks cover the synchronous single-link FBW1 contract.

## Independent modem and analytic BER

The transmitter maps one bit to two samples on orthogonal frequency bins.
The signs of the second sample distinguish the bins. Each sample has magnitude
1/4. The receiver chooses the bin with higher energy, without carrier phase
recovery. For noncoherent orthogonal binary FSK over complex AWGN, the bit
error probability is `0.5 exp(-Eb/(2 N0))`. With two samples per bit and
linear sample SNR `s`, `Eb/N0 = 2s`, giving `0.5 exp(-s)`.

Each row uses 1,024 independent packets of 256 bits, seed 47. The test checks
that the simulated BER lies within five binomial standard deviations of theory.
Separately, the modem verifier gates on a per-case one-sided 95% upper bound
based on independent packet averages. The requested BER limit is 0.125.

| SNR | Analytic BER | Simulated BER | Upper bound | Verifier result |
|---|---:|---:|---:|---|
| 2 dB | 0.102485 | 0.102226 | 0.112187 | passed |
| 1 dB | 0.141980 | 0.141968 | 0.152221 | failed |

The negative case correctly makes the two-case report fail with exit code 1.
An additional short-packet test checks that report v3 records the compensated
filter delay of 64 samples for TDL-E and zero for AWGN. With only 64 bits per
case the requested 1% bound cannot be established. Both cases report
`not checked` and the verifier returns 2.

## F-08 pilot retests

These are simulated links and synthetic recordings. On x86-64 Linux, use
a Python environment with NumPy and cocotb 2.0.1. Put that environment's
bin directory, CMake, Make, a C++17 compiler and Icarus Verilog on PATH.
Run only the reviewed local sources in this checkout.

```sh
PYTHONPATH=python python3 tests/pilot/acceptance.py -v
PYTHONPATH=python:tests/python python3 -m unittest -v test_recording_alignment test_modem_verification
```

- **2.2** The [13-line workflow](../examples/verification/modem-ci.yml)
  calls the [composite action](../.github/actions/verify-modem/action.yml).
  Its shell command ran locally against an installed wheel with 20 seeds.
  Simulated BPSK at 6 dB passed 20 times. Reducing the SNR to 5 dB at seed
  zero raised observed BER from 0.002312 to 0.006271. The command returned
  1 and emitted a failing JUnit report. The CLI test automates this negative
  control and the pilot test checks the workflow length. GitHub-hosted
  execution requires a separate workflow run.
- **2.3** For a synthetic 2 MS/s capture with 3.125 samples delay and
  −3178.25 Hz offset applied using the Fourier shift theorem and complex
  rotation, absolute estimation errors were 0.00000248 samples and
  0.00000187 Hz. The entire SigMF metadata object and all sample bytes
  survived the round trip, including gain, frequency and both annotations.
  The alignment report itself makes no hardware pass claim.
- **2.5** CMake 3.31.6 built a new [QPSK client](../tests/world/pilot_modem.cpp).
  Two simulated 2 MS/s runs each transmitted and received 1,000,000
  complex samples in 0.5 s of simulated time. Every received sample byte
  matched an independent NumPy pattern. The two captures shared SHA-256
  `7adbd0670f28f1ed4a66b53a3c569ce7a5602d4e436c9b59a4cf682dcd453875`.
- **2.6** Icarus Verilog 12 and cocotb 2.0.1 compared all 1,000 signed I/Q
  outputs against integer floor division. A temporary copy with input ready
  stuck high lost output stability under backpressure at cycle 4. The test
  requires a nonzero simulator test exit and a matching XML failure with seed
  109. A build error cannot satisfy the negative control. This checks only
  the fixture's ready/valid handshake.
