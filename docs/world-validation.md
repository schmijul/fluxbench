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

## Reproducible offline validation of saved IQ

For a single matched trial, the offline runner verifies file byte counts,
SHA-256 and capture metadata before calling the same comparison API. It
never opens a radio or changes either input. Both captures must be aligned
before running it. Store the interleaved little-endian complex float32
(`cf32_le`, eight bytes per sample) files and JSON manifest in one local
directory. Keep the original raw recordings and the alignment procedure
separately; the runner does not perform synchronization.

The following is an illustrative **synthetic** manifest. Replace the example
digests with the actual lowercase SHA-256 values of the files and set the
metadata for the actual experiment. Do not substitute a synthetic capture
for a measurement.

```json
{
  "format": "fluxbench.rf-validation.v1",
  "trial_id": "synthetic-fixture-01",
  "recorded": {
    "path": "standin.cf32",
    "format": "cf32_le",
    "sha256": "<64 hexadecimal digits>",
    "origin": "synthetic",
    "source": "Synthetic example, seed 42",
    "clip_level": 0.99,
    "metadata": {
      "radio_profile": "b210",
      "sample_rate_hz": 1000000,
      "center_frequency_hz": 915000000,
      "rx_gain_db": 0,
      "stimulus_id": "synthetic-seed42",
      "alignment_id": "same-index",
      "sample_count": 2048
    }
  },
  "simulated": {
    "path": "virtual.cf32",
    "format": "cf32_le",
    "sha256": "<64 hexadecimal digits>",
    "origin": "simulated",
    "source": "Synthetic World simulation, seed 42",
    "clip_level": 0.99,
    "metadata": {
      "radio_profile": "b210",
      "sample_rate_hz": 1000000,
      "center_frequency_hz": 915000000,
      "rx_gain_db": 0,
      "stimulus_id": "synthetic-seed42",
      "alignment_id": "same-index",
      "sample_count": 2048
    }
  },
  "tolerances": {
    "gain_error_db": 0.5,
    "residual_cfo_hz": 300,
    "evm_pct": 2,
    "recorded_clip_fraction": 0
  }
}
```

From the repository root:

```sh
PYTHONPATH=python python -m fluxbench.validation_manifest /path/to/trial.json > report.json
```

The module emits one JSON report on stdout: exit 0 means all checks passed;
1 means at least one tolerance failed; 2 means invalid input, with diagnostics
on stderr. A failed tolerance still yields the full report. The example
thresholds are a software demonstration, not a specification for a radio.
Choose and freeze appropriate tolerances before collecting held-out trials.
Only supply `origin: "measured"` for an authorized physical capture and describe
its source precisely. The result labels this operator declaration
`operator-declared-measured`; it cannot authenticate the recording's origin or
prove the physical profile valid. Every result explicitly sets
`hardware_validated: false`. A single passing pair is not model calibration
or a hardware endorsement. Report hashes identify exact input bytes, not
their provenance. Preserve instrument settings, reference planes, signal
levels, uncertainties, alignment method and separate held-out repeat captures.
Raw files are never embedded in the report. Commit and model configuration
identifiers can be included in source metadata. Use relative capture paths
inside the manifest directory, matching receiver settings and stimulus and
alignment identifiers on both sides, and at most 4,200,000 complex samples per
capture.

Synthetic CLI regression tests (requires NumPy):

```sh
python -m unittest discover -s tests/python -p test_validation_manifest.py
```

### Optional alignment diagnostic (not a validation pass)

Compare an explicitly chosen window from two benign, matching-rate CF32
recordings. Delay, carrier offset, phase and gain are estimated jointly but
only the corrections explicitly named in `--remove` are applied to the
comparison. Without that option the corrected metric is exactly the raw EVM.

```sh
python -m fluxbench.validation recorded.cf32 reference.cf32 \
  --sample-rate 1000000 --center-frequency 915000000 \
  --start 0 --count 8192 --max-delay 15 --max-cfo 10000 \
  --remove delay cfo phase gain
```

This separate `fluxbench.recording-alignment.v1` report always has
`passed: null` and `hardware_validated: false`; an exit 0 means the
diagnostic completed, not that a modem passed validation. It records
the actual input-window hashes, raw and compensated EVM, each estimated
correction and enabled/disabled removal, clipping before alignment, and the
window interior used for comparison. Positive delay means recorded arrives
later; phase is relative to sample zero of the selected window. Search is
bounded to 1–64 samples, explicit CFO below Nyquist, and equal 1,024–32,768
sample windows. A finite Kaiser-windowed sinc shifts the reference without
circular edge wrap, excluding fixed guard samples. Repetitive signals,
nonoverlapping energy, inconsistent or out-of-bound peaks are refused rather
than given an alignment. Use a known, sufficiently broadband stimulus.
The fit may absorb real differences; never substitute compensated EVM for
the strict aligned-input validation manifest above. No calibration has been
performed. The synthetic regression uses a Fourier-generated fractional
shift and independently known oscillator error, not FluxBench's channel model.

### SigMF metadata

`fluxbench.studio.read_sigmf(path)` returns both decoded IQ and all original
metadata; `write_iq(destination, samples, sigmf_metadata=metadata)` retains
that metadata and the supported original sample datatype for an unchanged
recording. Segment bounds and present SHA-512 digests are checked. Do not
reuse source annotations for cropped, filtered, or otherwise altered IQ.
`Recording.save(path)` writes nominal center frequency and configured gain
using the [FluxBench optional extension](fluxbench.sigmf-ext.md).
Only contiguous single-channel CF32/CI16 are supported, and binary reads
consume 4,096 pairs at a time (the Python convenience API still materializes
up to its existing sample limit). The browser I/Q explorer streams input
blocks and can export the original selected SigMF pair unchanged, separately
from its derived last-8,192-sample probe-history exports.
