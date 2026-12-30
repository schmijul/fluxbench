# Foundation RF evidence for F-08

All numbers below are **simulated**. These checks cover baseband algorithms with
specified reference receivers. They do not establish the performance of a physical radio.

From the repository root with Node.js, Python and NumPy installed, run

```sh
PYTHONPATH=python:tests/python python3 -m unittest -v test_foundation_rf test_world_rf_correctness test_world_bandlimited_delay test_world_open_sweeps
node tests/studio/ofdm.test.mjs
```

With the browser requirements installed and an existing Chromium executable, run

```sh
python3 tests/browser/studio_coherent.py --executable /usr/bin/chromium
python3 tests/browser/studio_ber_theory.py --executable /usr/bin/chromium
```

Both browser checks passed at widths 1440 and 390. They cover switching receivers,
energy units, signed chart labels, CSV export and the distinction between no
observed errors and a zero BER.

## 1.1 Coherent fading

For static flat Rayleigh fading the bit error probability is
`(1 - sqrt(g/(1+g))) / 2` with linear `g = Eb/N0`. Gray QPSK carries two bits
per symbol. Python used 30,000 simulated independent fades per SNR, with 32
symbols per fade and a known channel. Each relative error stayed below 10%.

| Es/N0 | Analytic BER | Simulated Python BER |
|---|---:|---:|
| 5 dB | 0.108664 | 0.107500 |
| 10 dB | 0.043565 | 0.042961 |
| 15 dB | 0.015099 | 0.014801 |

BPSK at 10 dB has analytic BER 0.023269. Both individual 95% intervals
contain the exact result and the requested rounded value of 0.0233.

| Simulation | BER | 95% interval | Independent observations |
|---|---:|---|---|
| Python | 0.024400 | 0.022351–0.026631 | 20,000 separately faded bits, Wilson interval |
| Studio | 0.022802 | 0.020419–0.025185 | 2,500 frames, normal approximation using frame BER |

The Studio calculation treats each frame as one observation because the bits
within a frame share a fade.

## 1.2–1.4 Noise, clock and interpolation

The burst test verifies equivalent samples for 1,000, 4,000 and 20,000 sample
windows including partitioned reads, with the pooled SNR within 0.1 dB of
10 dB. The F-04 test separately varies the preceding burst.

At 2.4 GHz with a 20 ppm common reference error, transmit tones of ±250 kHz
at 1 MS/s yielded a carrier offset of +48,000.000 Hz and a clock error of
+19.9996 ppm. The test derives both from received phase increments.

The combined fractional-delay and clock test at 0.4 fs covers 51 pairs,
using each integer offset from 0 to 50 ppm and delays of 2 to 3 samples in
0.02-sample steps. The largest interior RMS EVM was 0.000930% against a
complex exponential with the expected phase. It includes the algorithmic
64-sample delay. Separate tests sweep 101 fractional positions at 0.2, 0.3
and 0.4 fs. These are finite grids. The comparison excludes zero-extended
boundary transients and checks split reads against contiguous reads.

## 2.1 Open sweeps

The custom alternating-axis modem uses 53-bit packets, 250 kS/s, carrier
offsets of −75 and +125 Hz, 14 Hz Doppler, two SNRs and a randomized start.
All 24 simulated Nakagami and TDL-C trials replayed. JSON was byte-identical
with one and four processes. This tests deterministic execution. The
separate constant-waveform test checks the carrier offset against phase.

## 2.7 Theory and receiver loss

The Studio check compares coherent Gray QPSK against the independent Python
`math.erfc` expression `0.5 * erfc(sqrt(Es/N0 / 2))` using linear Es/N0.
Each integer point from 0 through 10 dB used 246,400 simulated bits and
passed the five-standard-deviation check. At 10 dB, observed BER was
0.0007914 versus 0.0007827 expected. The preamble receiver reported
2.563 dB estimated loss for this simulation. The test substitutes the
reported equivalent SNR into the same analytic formula to recover its BER.
