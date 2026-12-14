# Compare virtual and measured SDR captures

`compare_recordings` measures waveform agreement between a hardware capture and the corresponding simulated capture. It accepts two [Recording](studio-python.md#local-instrument-adapters) objects. The report includes receiver settings and the limits used for each check.

1. Choose a repeatable stimulus and measure the same point in the simulated and physical signal paths. Use matching nominal center frequencies and sample rates. Record the gain, bandwidth, signal level, clock source and RF path for each trial.
2. Trigger both captures on the same waveform event or align them using a known preamble. Trim both to the same sample interval and length. Correct fractional delay or sample-rate drift separately if present. Select a region with useful signal energy across the capture.
3. Set tolerances from the requirements of your experiment and any repeatability data. Keep raw captures and repeat at representative levels, gains, frequencies and bandwidths.
4. Save the comparison report alongside the trial metadata. If you adjust model parameters from a capture, use separate captures to check the adjusted model.

The example uses a `World` for the simulated capture and synthetic IQ for the stand-in hardware recording. For a physical trial, use an already configured receiver with `acquire_uhd` or `acquire_soapy`, then build a `Recording` for the aligned samples with the returned metadata.

```python
import json
import numpy as np

from fluxbench.instruments import Recording
from fluxbench.validation import compare_recordings
from fluxbench.world import World

rate, frequency = 1e6, 915e6
rng = np.random.default_rng(42)
stimulus = 0.1 * (rng.choice([-1, 1], 2048) + 1j * rng.choice([-1, 1], 2048))

world = World(seed=42)
tx = world.add_radio("ideal", sample_rate=rate, frequency=frequency)
rx = world.add_radio("ideal", sample_rate=rate, frequency=frequency)
world.connect(tx, rx)
tx.send(stimulus)
simulated = Recording(rx.receive(len(stimulus)), rate, frequency, 0, "Virtual world")

rotation = np.exp(2j * np.pi * 225 * np.arange(len(stimulus)) / rate)
recorded = Recording(1.05 * stimulus * rotation, rate, frequency, 0, "Synthetic")
report = compare_recordings(
    recorded,
    simulated,
    tolerances={"gain_error_db": 0.5, "residual_cfo_hz": 300,
                "evm_pct": 2, "recorded_clip_fraction": 0},
)
print(json.dumps(report, indent=2, allow_nan=False))
```

| Report field | Interpretation |
| --- | --- |
| `gain_error_db` | Signed fitted gain of the recording relative to the simulation. Positive means the recording has higher amplitude. |
| `residual_cfo_hz` | Signed fit for the constant frequency offset of the recording relative to the simulation, in the interval from −sample rate / 2 inclusive to +sample rate / 2 exclusive. |
| `phase_error_deg` | Fitted phase at the first sample, after accounting for the fitted frequency offset. |
| `evm_pct` | RMS waveform error after fitting a single complex gain and frequency offset, expressed as a percentage of the fitted simulated waveform's RMS amplitude. |
| `recorded_clip_fraction`, `simulated_clip_fraction` | Fraction of samples with either component at or above the absolute threshold. |
| `clip_fraction_delta` | Recorded fraction minus simulated fraction. |

Each tolerance is a maximum absolute value in the units of its report field. Clip fractions use the range from 0 to 1. `checks` gives the observed value, maximum and pass/fail for each supplied tolerance. `passed` is true if all supplied checks pass, false if any fail, or null when no tolerances were supplied.

Clipping is inferred from sample occupancy near full scale. Set `recorded_clip_level` and `simulated_clip_level` for the sample formats at hand. Digital scaling can conceal analog clipping, so a zero clip count means no samples reached the selected threshold. Use the existing [level calibration](measurement.md#level-calibration) when an absolute input-power comparison in dBm is needed. The waveform fit estimates a relative gain in dB.

The fit assumes a common aligned signal and one constant frequency offset. Low SNR, short bursts, repeating cross-product peaks, fractional delay and clock drift can reduce accuracy. Corrected EVM includes remaining waveform differences such as noise, compression, time variation and filtering. It is a time-domain IQ residual over the supplied interval. Modulation standards may define EVM on selected, synchronized symbols with a different normalization. A pass applies to the supplied captures and tolerances. The example and automated tests use synthetic IQ.
