# MIMO and receive arrays

Open **Tools → MIMO & arrays**. Choose **Edit OFDM** to set the modulation, FFT, prefix length, sample rate, frame length, seed, coding and carrier allocation. Return to this tool to compare spatial processing with the same waveform. **Export results** saves the waveform settings, array configuration, metrics and plotted samples as JSON.

Both experiments assume aligned samples, known channel coefficients and independent receiver noise. The SNR is the ratio of symbol energy to noise on one occupied subcarrier at unit path gain. Each transmitter has the same nominal power. The second payload uses a different deterministic seed. Training and pilot symbols are shared. Change the **Noise sequence** seed to study run-to-run variation.

## Separate two data streams

Start with **2 × 2 MIMO**. Under **Channel matrix**, each complex amplitude connects one transmitter to one receiver. The diagonal paths are instantaneous. The two cross paths have a common delay in samples, up to the cyclic prefix length. The receiver solves each occupied FFT bin with the appropriate phase shift.

1. Set both cross paths to zero and keep the diagonal paths at 1 + 0j. At 20 dB SNR with **Zero forcing**, each stream should show about 10% EVM. The condition number is 1.
2. Increase the real components of both cross paths to 0.95. At zero delay the condition number becomes 39. The columns are nearly parallel, so zero forcing increases noise. Compare **MMSE** at the same noise seed. It trades residual coupling and gain error against noise amplification.
3. Set all paths to 1 + 0j at zero delay. The two transmitted signals reach both receivers as the same sum. Zero forcing stops on a singular carrier. MMSE can still return estimates, but neither stream can be uniquely recovered.

**Worst condition** is the largest ratio of singular values over occupied carriers. Both constellations use the same I/Q range and display at most 2,500 points each. EVM measures RMS discrepancy from the transmitted data symbols after spatial equalization. Combined BER counts all decoded payload errors divided by the combined bit count. The soft decoder uses the standard demapper without a separate estimate of the post-combining noise covariance.

## Steer a linear array

Choose **Linear array**. Angles are in degrees from broadside. Spacing is in wavelengths. Set four elements, 0.5 λ spacing, steering and arrival both 0°, and SNR of 20 dB. The aligned target has 6.02 dB array gain and the expected output SINR is 26.02 dB. Unit-norm receive weights preserve the noise variance.

Enable **Add an interferer** and set its relative power to 0 dBc. At 30° it lies in the first null. At 0° it arrives from the target direction and the predicted SINR falls to about 0 dB. Move the desired arrival to 30° to see the null warning. The tool withholds BER when target gain is below −120 dB. The chart samples the gain every 0.25° and clips the vertical display at −40 dB.

This narrowband model assumes plane waves, isotropic elements, no mutual coupling and equal receiver gains. Spacing above half a wavelength can produce grating lobes. The two experiments use the OFDM payload settings with a fresh spatial channel. They omit the OFDM lab's windowing, analog impairments, external paths and estimation errors. Each transmitter is limited to 524,288 complex samples including prefixes and preambles. For larger channel matrices and arbitrary taps, see the [Python guide](studio-python.md).

Run `node --test tests/studio/arrays.test.mjs` to check complex inverses, delayed paths, coherent gain, nulls and noise normalization.
