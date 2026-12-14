# MIMO and receive arrays

Open **Tools → MIMO & arrays**. Choose **Edit OFDM** to set the modulation, FFT, prefix length, sample rate, frame length, seed, coding and carrier allocation. Return to this tool to compare spatial processing with the same waveform. **Export results** saves the waveform settings, array configuration, metrics and plotted samples as JSON.

The frame start is known and receiver noise is independent. MIMO compares a known channel with an estimate obtained from received training symbols. Beamforming uses a known steering direction. The SNR is the ratio of symbol energy to noise on one occupied subcarrier at unit path gain. Each transmitter has the same nominal power. The second payload uses a different deterministic seed. In MIMO, each transmitter sends a full-band training symbol while its partner is silent. Both use the same pilot tones during payload transmission. Change the **Noise sequence** seed to study run-to-run variation.

## Separate two data streams

Start with **2 × 2 MIMO**. Under **Channel matrix**, each complex amplitude connects one transmitter to one receiver. The diagonal paths are instantaneous. The two cross paths have a common delay in samples, up to the cyclic prefix length. The receiver solves each occupied FFT bin with the appropriate phase shift.

1. Set both cross paths to zero and keep the diagonal paths at 1 + 0j. At 20 dB SNR with **Zero forcing**, each stream should show about 10% EVM. The condition number is 1.
2. Increase the real components of both cross paths to 0.95. At zero delay the condition number becomes 39. The columns are nearly parallel, so zero forcing increases noise. Compare **MMSE** at the same noise seed. It trades residual coupling and gain error against noise amplification.
3. Set all paths to 1 + 0j at zero delay. The two transmitted signals reach both receivers as the same sum. Zero forcing stops on a singular carrier. MMSE can still return estimates, but neither stream can be uniquely recovered.

**Worst condition** is the largest ratio of singular values over occupied carriers. Both constellations use the same I/Q range and display at most 2,500 points each. EVM measures RMS discrepancy from the transmitted data symbols after spatial equalization. Combined BER counts all decoded payload errors divided by the combined bit count. The soft decoder uses the standard demapper without a separate estimate of the post-combining noise covariance.

## Compare known and estimated channels

Choose **Estimate from training** and open **Compare channel estimates**. Both receivers decode the same noisy observations. The known receiver uses the linear channel response at the midpoint of each payload symbol. The estimated receiver divides the two training FFTs by their respective known pilot values and holds the resulting four complex path estimates per tone for the entire frame. Both apply the selected spatial equalizer. Channel NMSE in dB is the summed squared estimation error divided by the summed reference power over all paths, active bins and payload symbols, expressed with 10 log₁₀. A zero-energy reference has no NMSE.

Mean EVM averages the two stream EVM percentages. Every OFDM payload symbol on one stream counts as a block. BLER counts blocks containing at least one post-decoding bit error, divided by twice the symbol count. These are simulated OFDM blocks. NR transport block checks belong to Wireless PHY.

Under **Channel matrix**, add a secondary echo on every path. The total delay including the cross-path delay must fit the prefix. Under **RF impairments**, try 1,500 Hz Doppler on the default waveform. The transmitters shift in opposite directions and the fixed training estimate ages across the frame. The reference accounts for rotation at each symbol midpoint. Both results retain intercarrier interference.

The receivers share a Wiener phase process in degrees RMS per sample, sample-clock error in ppm and Q-axis gain and phase imbalance. Positive clock error advances the interpolation point through the input. The transmitter is silent beyond the frame. The known-channel calculation includes the linear complex gain and symbol-centre clock shift. I/Q image terms and distortion remain. This is a controlled impairment experiment with independent controls from the OFDM lab.

**PA back-off** enables a memoryless Rapp model with smoothness 2 referenced to 0.25 nominal RMS. Zero bypasses compression. Each transmitter is interpolated at 4× by zero padding the useful symbol spectrum and regenerating the prefix. The simulation measures PAPR over the oversampled payload and ACLR using the average of complete Hann-windowed records before an ideal FFT-domain receive filter. Adjacent channels are spaced by the original sample rate. All three rectangular bands use the occupied bin span including DC. The export records sample counts, integration parameters and both transmitter results. These sampled engineering estimates do not establish emissions compliance.

## Steer a linear array

Choose **Linear array**. Angles are in degrees from broadside. Spacing is in wavelengths. Set four elements, 0.5 λ spacing, steering and arrival both 0°, and SNR of 20 dB. The aligned target has 6.02 dB array gain and the expected output SINR is 26.02 dB. Unit-norm receive weights preserve the noise variance.

Enable **Add an interferer** and set its relative power to 0 dBc. At 30° it lies in the first null. At 0° it arrives from the target direction and the predicted SINR falls to about 0 dB. Move the desired arrival to 30° to see the null warning. The tool withholds BER when target gain is below −120 dB. The chart samples the gain every 0.25° and clips the vertical display at −40 dB.

This narrowband model assumes plane waves, isotropic elements, no mutual coupling and equal receiver gains. Spacing above half a wavelength can produce grating lobes. The two experiments use the OFDM payload settings with a fresh spatial channel. They exclude external paths and the OFDM lab's windowing. MIMO has separate RF and training controls. Each transmitter is limited to 524,288 complex samples including prefixes and preambles. For larger channel matrices and arbitrary taps, see the [Python guide](studio-python.md).

Run `node --test tests/studio/arrays.test.mjs` to check complex inverses, delayed paths, coherent gain, nulls, noise normalization, training recovery and PA compression. Run `python tests/browser/arrays.py --browser chromium` and repeat with Firefox for the interactive comparison and saved settings.
