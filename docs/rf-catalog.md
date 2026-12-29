# Simulated RF reference catalog

Run from the repository root with Node.js, Python and NumPy.

```sh
PYTHONPATH=python:tests/python python3 -m unittest -v test_rf_catalog
node --test tests/studio/ber-theory.test.mjs tests/studio/ofdm.test.mjs
```

The RF theory catalog workflow schedules the Python catalog and Studio BER tests
daily at 02:17 UTC. GitHub activates scheduled workflows on the default branch.

## Energy conventions

* World channels use complex sample power SNR. The reference power is the
  configured or active mean squared magnitude before unit-power fading.
* Studio OFDM config and sweep `snr` use Es/N0 per active bin. The nominal
  complex sample SNR equals Es/N0 plus 10 log10(active bins / FFT size) dB.
  Active bins include pilots and data. This excludes CP, training, windowing,
  fading and front-end changes.
* Eb/N0 is Es/N0 minus 10 log10(log2(M)) dB per modulation bit, including
  coded bits. Energy per information bit would also require the code rate.

For example, the default 256-point FFT uses 204 active bins. With QPSK and
9 dB Es/N0, sample SNR is 8.013902 dB and Eb/N0 is 5.989700 dB.
Studio's sweep selector converts between these three units. CSV columns
retain their explicit Es/N0 and Eb/N0 references regardless of display.

```python
from fluxbench import channels
sample_db = channels.convert_snr(9, 4, "esn0", "snr", 256/204)
bit_db = channels.convert_snr(sample_db, 4, "snr", "ebn0", 256/204)
```

## Error rates

The seeded catalog uses 32,768 independent frames of eight uncoded symbols
at each of 0 and 5 dB Eb/N0. It uses the Studio constellations through 256-QAM,
coherent orthogonal binary FSK and an eight-bin QPSK OFDM reference modem
with a two-sample prefix. It tests Python propagation gains and AWGN with
perfect synchronization and channel knowledge. Each frame draws a fresh
flat static channel. The Rician K factor is 6 dB and Nakagami m is 2. The
reference modems do not measure Studio synchronization or FEC performance.

The independent calculation integrates Craig's Gaussian Q integral using
4,096 midpoints and the Laplace transform of each channel's power gain.
It sums the Hamming costs of all Gray-PAM decision regions for QAM.
Orthogonal FSK has conditional BER Q(sqrt(Eb/N0)) in AWGN, and the unitary
OFDM transform preserves QPSK BER.

Each independent observation is the fraction of erroneous bits in one
frame. For bounded observations in [0,1], the Chernoff upper bound on
each tail is exp(−n D(observed || expected)), using binary relative entropy.
The catalog inverts this bound with tail probability 0.05/(2 × 56).
Bonferroni gives at least 95% simultaneous coverage even though modems
reuse the same channel realizations. Any excluded prediction fails the run.

## Adjacent transmitters

For +700 kHz tuning at 1 MS/s on both ends, TX frequencies from −500 to
−200 kHz enter the receiver at +200 to +500 kHz. A flat spectrum therefore
contributes 30% of its power before finite-filter effects. A tone at TX DC
is rejected. Merely wrapping the carrier to −300 kHz would alias that tone.

World uses a 129-tap Kaiser-windowed complex sinc for partial overlap.
Expect a transition region near each band edge and reduced gain for very
narrow overlaps. Queue 64 TX samples of lookahead. On identical clocks
the filter extends endpoint values at each contiguous transmission boundary
and keeps gaps silent. On differing clocks the fractional sampler uses
zero extension. The catalog checks steady-state tones outside transitions,
flat-spectrum power, split reads and legacy replay. No physical RF
measurements are implied.
