# Virtual radio experiment sweeps

Run the same packet modulator and demodulator across virtual radio models, channel models, SNR values and receive clock offsets. Install the Python package with NumPy support.

```bash
python -m pip install -e './python[world]'
```

```python
import fluxbench as fb

def our_modulator(bits):
    return 0.5 - bits

def our_demodulator(iq):
    return iq.real < 0

experiment = fb.Experiment(
    transmitter=our_modulator,
    receiver=our_demodulator,
    packet_bits=256,
    seed=17,
).sweep(
    radio=["ideal", "b210", "plutosdr", "hackrf"],
    channel=["awgn", "rayleigh", "rician"],
    snr_db=range(-5, 16, 5),
    clock_offset_ppm=[0, 20, 50],
    trials=20,
)

results = experiment.run()
print(results.dashboard("radio-sweep.html"))
results.to_json("radio-sweep.json")
if results.failures:
    print(experiment.replay(results.failures[0]))
```

Open the HTML file locally to compare BER and PER by radio and channel, plot BER versus SNR, and inspect the failing packets. The dashboard embeds the result and runs offline. JSON includes aggregate counts, intervals and a record for each packet, with a seed and an error message when a callback fails.

The [QPSK reference experiment](../examples/python/rf_world.py) uses a separate 96-point grid. Its dashboard below shows the effect of SNR on packet reception for a simple receiver without carrier recovery. Select a radio and channel to isolate the curves for its two clock offsets.

![The QPSK example dashboard showing 1,152 packets, a BER plot and per-condition measurements](screenshots/rf-world-sweep.png)

The transmitter receives a 1-D NumPy array of binary values and may generate any number of IQ samples. The receiver receives complex IQ with the same sample count and should return a 1-D array with one binary decision per transmitted bit. Implement synchronization and equalization in your receiver if your waveform requires them. The default callbacks are one sample per bit with hard-decision BPSK.

Each grid point uses a fresh pair of radios of the selected model for each trial, with the selected clock offset on the receiver relative to the transmitter. The experiment defaults to a 2 MS/s sample rate at 915 MHz. Receiver gain compensates for the difference between the TX and RX full-scale power references. The `gain` constructor argument adds RX gain in dB relative to that reference. With fading channels, channel SNR uses the mean transmit signal power and deterministic path loss, not the instantaneous fade. Reports use the mean-power reference. The receiver clock offset now moves both sampling and carrier frequency by default. Rayleigh and Rician use flat block fading with the default channel settings. Receiver noise, clock offsets and front-end effects can change the SNR at the demodulator.

A packet fails if any decoded bit differs or if the transmitter or receiver callback raises an exception or returns an invalid array. Failed callbacks are counted in PER. BER uses only packets with valid binary decisions and is unavailable if no bits could be compared. The intervals use Wilson's binomial formula at 95% confidence by default. The BER interval is nominal when errors are correlated within a packet. Repeat with more trials to estimate rare failures.

Raw EVM is the RMS sample error normalized by the fitted reference RMS after estimating a single complex gain per packet. It compares aligned sample indices before receiver processing, so timing error and uncorrected waveform distortion contribute. EVM is unavailable when the reference has no power or the fitted gain magnitude is below 10⁻¹². The sweep row shows a sample-weighted RMS of the available trial EVM values. RX saturation is the fraction of receiver samples that clipped on either I or Q. Both measurements are available when the waveform was received, even if the decoder callback fails.

Call `experiment.replay(trial)` with a trial record and the original experiment configuration and callbacks to repeat its generated payload and simulated RF conditions. Replay also depends on deterministic callbacks and equivalent model and NumPy versions.

### Open sweep conditions (report schema 5)

```python
import fluxbench as fb

def tdl(*, snr_db, doppler_hz):
    return fb.channels.TDLProfile("TDL-C", delay_spread=100e-9, doppler_hz=doppler_hz)

# When using multiprocessing from a script, put the run in a main guard.
if __name__ == "__main__":
    result = fb.Experiment(seed=42).sweep(
        channel=[fb.channels.Nakagami(m=2), tdl],
        snr_db=[0, 10, 20],
        carrier_offset_hz=[-100, 0, 100],
        doppler_hz=[0, 20],
        random_start_s=.001,
        trials=100,
        stop_after_errors=30,
    ).run(processes=4)
    result.to_json("our-modem-sweep.json")
```

A channel can be a named standard model, a registered normalized scalar channel object
(AWGN, Rayleigh, Rician, Ideal, Nakagami, TDL-A–E), or a local callable returning one of
these. Factories receive `snr_db` and `doppler_hz` keywords, or can take no arguments.
They are evaluated during grid construction, and the resulting configuration is
validated and frozen in each point. Reconstruct fresh channel and RNG state for every
trial; mutation of the original object cannot alter a point or its replay. Unsupported
custom/non-normalized models and nonzero Doppler on AWGN/Ideal are rejected explicitly.
The separate fixed-reference AWGN stage for Nakagami and TDL uses the configured expected
mean path power, not instantaneous fading. TDL fractional tap interpolation still has the
limitations described in [Propagation models](world-channels.md).

Positive `carrier_offset_hz` adds a positive baseband rotation (independent of the common
clock reference drift). `doppler_hz=None` preserves the supplied channel's configuration.
The optional random starting interval is quantized to receiver ticks and bounded to one
million samples; the prelude is not counted in packet RX statistics. A separate seed
controls the starting interval. A seed derived from canonical point parameters and trial
number is independent of grid order. Schema v5 records the chosen configuration, axes, requested budget, early-stop threshold,
tool versions and modem source provenance. Every trial includes `filter_latency_samples` (null when sampling failed).
Sweeps advance the simulated receiver by the common causal filter latency before
capturing the packet. This excludes 64 startup samples for bandlimited channels,
and zero for linear or flat channels. Physical excess delay, Doppler, clock offsets
and receiver impairments still affect decoding and EVM. The raw World API always
includes the filter startup. Older reports through v4 used an unaligned receive
window, so a short packet could contain only the filter startup. Version 4 added
tool versions and callback provenance. Version 3 introduced condition-based seeds,
replacing the positional seeds of v2. Use the original callbacks and model version for replay. `processes=1`
and `processes=4` produce identical reports with deterministic callbacks.
Parallel execution is between independent points; Python callbacks must be picklable
and defined at module scope. No fallback silently switches to serial if the requested
parallel mode is unsupported.

`stop_after_errors` counts compared bit errors per sweep point and stops only at packet
boundaries. It can overshoot the requested count by at most one packet. Failed callbacks
are separately counted in PER rather than fabricated into bit errors. Intervals after
adaptive stopping are nominal fixed-sample Wilson intervals, not guaranteed
sequential-confidence bounds. Do not treat this mode as a fixed-confidence CI gate.

### Verify result identity

The sweep captures FluxBench, Python and NumPy version strings and a SHA256
of the retrievable transmitter/receiver **source text** when it runs. The hash
uses length-prefixed UTF-8 bytes in transmitter-then-receiver order; it is not
a hash of dependencies, closure values, runtime state, binary extensions, or
an entire project. No source text or local file paths are included. A callable
whose source cannot be inspected is represented by null and scope
`unavailable`. Keep the same original callbacks and model/tool versions when
replaying. Reports are identical between serial and parallel point execution
with deterministic callbacks in the same environment.
