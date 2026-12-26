# RF propagation channels

FluxBench channels transform complex baseband IQ with NumPy. To use one directly, pass a one-dimensional sample block, its sample rate in Hz, the simulated time in seconds of its first sample, and a NumPy random generator. Keep the same model and generator across blocks.

```python
import numpy as np
from fluxbench import channels

channel = channels.Rician(k_factor_db=6, doppler_hz=120,
                          delay_spread=200e-9, path_loss_db=85)
rng = np.random.default_rng(42)
rate = 2_000_000
iq = np.ones(512, dtype=complex)

first = channel.process(iq, sample_rate=rate, time=0.0, rng=rng)
second = channel.process(iq, sample_rate=rate, time=len(iq) / rate, rng=rng)
fresh_channel = channels.from_dict(channel.to_dict())
```

All scalar models return a complex array with the same length as the input. Channel configurations serialize to JSON and reconstruct a fresh model. To replay a run, recreate the channel and initialize the generator with the original seed.

| Model | Parameters and behavior |
| --- | --- |
| `Ideal()` | Pass-through without gain, noise, or delay. |
| `AWGN(snr_db=30, signal_power=None, snr_mode="active")` | Adds circular complex noise using the active burst reference below. |
| `Rayleigh(doppler_hz=0, delay_spread=0, path_loss_db=0, snr_db=None)` | Diffuse fading with unit expected total tap power before path loss. A nonzero delay spread adds a second equal-power tap at twice the spread in seconds. |
| `Rician(k_factor_db=6, ...)` | The Rayleigh diffuse profile plus a constant line-of-sight component at zero delay. The K-factor specifies the ratio of specular to total diffuse power in dB. The delay spread describes the diffuse component. |
| `Nakagami(m=1, omega=1, doppler_hz=0, path_loss_db=0)` | Flat Nakagami fading. Shape `m` is at least 0.5 and `omega` is mean fading power. Phase is uniform. Nonzero Doppler sets the block-fading coherence interval to `1 / (2 * doppler_hz)` seconds. |
| `TappedDelayLine(delays, gains, path_loss_db=0, doppler_hz=None)` | Complex gain and excess delay in seconds for each tap. An explicit Doppler setting, including zero, applies independent diffuse fading to the taps. |
| `MeasuredImpulse(impulse_response, sample_rate=None)` | Streaming convolution with measured complex taps. Supply the measurement sample rate to catch sample grid mismatches. |
| `FreeSpace(distance_m, carrier_hz, tx_gain_db=0, rx_gain_db=0)` | Friis power gain, carrier phase rotation, and propagation delay. Use `FreeSpace.from_positions(tx_xyz, rx_xyz, carrier_hz)` to compute distance from fixed positions in meters. |
| `TDLProfile(profile="TDL-A", delay_spread=100e-9, doppler_hz=0, path_loss_db=0)` | Uses the tabulated 3GPP TR 38.901 TDL-A through TDL-E excess delays and relative powers. Profiles D and E include a specular component. |
| `MIMO(matrix)` | Each matrix entry is an independent scalar channel or a complex coefficient. The matrix rows identify receive antennas and columns identify transmit antennas. The input shape is `(tx_antennas, samples)` and the output shape is `(rx_antennas, samples)`. |

### Active burst SNR

World v4, direct AWGN, Rayleigh and Rician calls, packet sweeps and the modem CI gate use the same default. For each burst, compute the mean squared magnitude of the transmitted IQ over indices where the original complex input is nonzero. Multiply this by the expected path power gain, including deterministic loss and any Nakagami mean power. Divide by `10**(snr_db/10)` to obtain total complex noise power (half per quadrature). A deep fade still reduces instantaneous SNR. Rayleigh and Rician add no channel noise when `snr_db=None`.

One `send()`, one direct `process()` call or one transmitted packet defines a burst. In World, the power is measured after the TX front end in mW. Each link switches references on its receiver clock at the burst start plus common filter latency. Splitting a read or queueing several bursts preserves those boundaries. An idle interval holds the last noise floor, initially zero. A completely silent packet provides no verification evidence. Noise from independent links adds at the receiver.

Exact zeros count as idle. For example, 256 BPSK symbols with magnitude 0.1 have active power 0.01 even with 768 trailing zeros. For information-bearing zero symbols, nonzero idle leakage, a waveform split across calls or a constant absolute noise floor, pass `signal_power` to AWGN, Rayleigh or Rician. This overrides estimation with **expected received power** in the same units, already including path loss. A sweep accepts such a channel object. The [modem gate](modem-ci.md) requires an explicit reference for variable envelopes.

Legacy worlds retain their original modes and warn when the reference is implicit. `fixed` assumes unit power, `average` freezes the first nonzero burst mean including idle samples, and `instantaneous` uses each processed block after propagation.

Use `channels.estimate_impulse_response(transmitted, received, tap_count)` on aligned, equal-length sounding sequences to estimate discrete complex taps by least squares. The estimator assumes zero input before the first sample and a time-invariant channel over the observation. The transmit sequence must independently excite all requested taps.

New `TappedDelayLine`, `Rayleigh`, `Rician`, `FreeSpace` and `TDLProfile` channels with any nonzero tap delay default to a normalized 129-tap Kaiser-windowed sinc. This adds 64 samples to every path, including any direct path. Check `channel.latency_samples` before aligning frames. All-zero delays default to zero added latency. Select `interpolation="linear"` for zero added latency with high-frequency attenuation, or `interpolation="bandlimited"` to force the sinc filter. Unversioned channel dictionaries and v1/v2 worlds without an interpolation field retain linear interpolation. World v3 uses the current constructor defaults for missing fields. Dynamic channel coefficients are evaluated at output time.

Input blocks still produce the same number of output samples. Zero-extend past history at startup and fill timestamp gaps with zero; finite sinc ringing may precede the nominal delayed impulse peak. To drain the filter, process `channel.tail_samples(sample_rate)` consecutive zero inputs immediately after the final block, or read the same number of additional World samples. This drains the deterministic signal response; enabled channel/receiver noise continues. Direct channel calls and World reads include the extra filter latency. [Experiment sweeps](world-experiments.md) remove it before handing the packet to the receiver callback. For a known frame, account for the extra common delay, queue/read a sufficient tail, and exclude boundary transients before comparing; mixed links using different interpolation modes have different added latency. The acceptance test verifies <=0.1% interior tone EVM up to 0.4 fs for a sweep of 101 fractional positions and invariance to several read partitions. This is a bounded finite filter, not an exact reconstruction of non-bandlimited bursts or a timing-neutral default. The World clock-grid converter separately uses queued-waveform sinc interpolation. Continuous streams should supply adjacent timestamps. Gaps contribute zero IQ and changes in sample rate reset sample history. Zero Doppler produces one static realization, while nonzero diffuse Doppler approximates the classical spectrum using 16 sinusoids. The interpolation attenuates some near-Nyquist content. MIMO models independent links without spatial correlation or antenna patterns. The TDL profiles approximate the standard's Doppler spectra and use rounded tabulated delay values. Free-space propagation assumes fixed geometry and far-field conditions.

## Compare a direct path with one echo

From the repository root, run [the two-path example](../examples/python/rf_world_two_path.py):

```sh
PYTHONPATH=python python examples/python/rf_world_two_path.py
```

The example sends identical samples through two ideal-radio experiments at
2 MS/s. Adding a complex echo delayed by four samples (2 µs) changes the received
level by +3.52 dB at −125 kHz and −6.02 dB at +125 kHz, relative to the direct path.
The example checks the impulse arrivals and the full received waveform. The taps
are synthetic; replace them with a sampled, time-invariant impulse response on
the same sample grid to test another channel without changing the radio setup.

## Replay a ray-traced channel (optional Sionna RT)

[This example](../examples/python/rf_world_sionna.py) traces a single fixed
transmitter and receiver above Sionna RT's built-in metal reflector. It runs
locally on the CPU with [LLVM](https://pypi.org/project/sionna-rt/). From
the repository root, in a separate Python 3.12 environment:

```sh
python -m pip install sionna-rt==2.2.1
PYTHONPATH=python python examples/python/rf_world_sionna.py
```

At 3.5 GHz the direct path travels 12 m (40.028 ns, −64.91 dB) and the
reflection travels 20 m (66.713 ns, −69.35 dB). These are simulated path
gains, not measurements. The example sorts the rays by delay for comparison
with the geometry. [Sionna's taps](https://nvlabs.github.io/sionna/rt/api/paths.html)
preserve complex gain and absolute delay without normalization. Fractional
delays spread across samples rather than rounding to a tick. The causal
window keeps sinc lags 0–23 at 200 MS/s, truncating tails on both sides.

Two ideal RF World radios replay the taps via `MeasuredImpulse`. The example
checks the complex gains against a perfect-reflector approximation, then
compares all 30 received samples across two reads with a sum of sinc pulses
using geometric delays and the ray tracer's gains (relative L2 error below
`1e-5`). Only the example needs Sionna RT; the channel is static, not a
trained model or a live hardware link.
