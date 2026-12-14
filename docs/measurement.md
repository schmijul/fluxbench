# Compare radios against an experiment

In [Studio](studio.md), open **Tools → Compare SDRs**. Choose **Use OFDM bandwidth** to copy the current sample rate and occupied frequency span, including the DC gap. Enter the RF center separately. The occupied span excludes spectral skirts. Clear a target to leave it out.

**Within limits** means every enabled check has supporting data and passes. One known violation rules out a candidate. Incomplete evidence otherwise shows **Missing data**. Nominal limits come from the linked manufacturer pages. A successful comparison still needs verification on the intended host, RF path and firmware.

The LibreSDR profiles distinguish the B210 Mini with AD9363 from the B220 Mini with AD9361. The vendor listing gives the B220 Mini a 70 MHz–6 GHz tuning range and a maximum sample rate of 61.44 MS/s. The profile leaves usable RF bandwidth, simultaneous channel rates and sustained throughput open. Use the existing OFDM and MIMO experiments to test a proposed waveform, then verify the exact hardware, firmware and UHD version before using physical captures. [SDRstore listing](https://www.sdrstore.eu/software-defined-radio/instruments/usrp/libresdr-b210-mini-b220-mini-2r2t-xc7a200tad9361-or-xc7a100tad9363-sdr-uhd-pluto-oai-compatible/?variation_id=751&currency=EUR&sl=en)

## Link capacity, clocks and kit price

- Enable **Host transport** only if the active transmit and receive streams share a link. The required aggregate payload in decimal MB/s equals MS/s × bytes per complex sample × (TX + RX). For example, 20 MS/s in both directions over SC16 requires 160 MB/s. Enter measured sustainable payload under **Kit & clock**. Protocol overhead, competing traffic, buffering and dropped samples must be reflected in the measurement.
- Supply a fixed clock in MHz when the radio uses an integer conversion ratio. A 40 MHz clock at 20 MS/s passes this check. Actual driver restrictions, fractional conversion, filter choices and tuning steps need separate verification.
- Enter the radio price in euros. Add required parts in **Kit & clock**. Assign the same group name to mutually interchangeable lines. The selector minimizes total line cost including quantity in each group. Ungrouped lines are all required. A missing quote leaves the total unknown unless another priced line covers that group. Include shipping, taxes and licenses if they affect the budget.
- The least expensive complete kit appears above the list. **Export BOM** saves the selected lines for every candidate. **Export report** includes limits, conditions, user notes, quotes and any imported RX evidence. Check for serial numbers and other private information before sharing.

## Receiver evidence

Use **Check RX file** for a single recording of the complete known OFDM frame. Check the detected timing, setup and identity first. **Use observed values** copies that frame's point estimates and notes. Zero errors in one frame do not establish an error-free link.

For repeated observations, use `capture_profile` and **Import RX profile**. Here is a reproducible synthetic example using the [Python SDK](studio-python.md). Run from the repository root with `PYTHONPATH=python`. The two gain factors produce distinct sample buffers for a software check. They provide no independent laboratory evidence.

```python
import json
from pathlib import Path
from fluxbench import Recording, run_ofdm
from fluxbench.instruments import capture_profile

config = dict(symbols=24)
tx = run_ofdm(config, traces=True)["tx"]
recordings = iter(
    Recording([gain * x for x in tx], 20e6, 2450e6, 2, "Synthetic")
    for gain in (.25, .251)
)
profile = capture_profile(
    config, lambda: next(recordings), radio_id="B200mini",
    serial="SIM-001", setup="Synthetic example only", repeats=2,
    evm_standard_pct=.5,
)
with Path("example-rx.json").open("x") as f:
    json.dump(profile, f, allow_nan=False)
```

Expand **USRP B200mini**, select the file and choose **Use RX profile**. The serial and device ID are operator statements. The file format is `fluxbench.rx.v1`, limited to 64 KiB in the browser. The SHA-256 digest identifies canonical CF32 data. Preserve raw recordings separately. A digest cannot authenticate their origin.

The center frequency, sample rate, occupied bandwidth and channel counts must agree with the enabled targets. **Use RX conditions** copies the first three values. A single-channel recording only supports single-channel RX quality checks. TX quality and simultaneous operation require their own measurements. Confirm that the modulation, coding, signal level, gain, receiver configuration and environment match the intended application.

### Taking measurements

Supply a callable returning a fresh [Recording](studio-python.md#local-instrument-adapters) for each trial, with fixed gain and sample clock. An already configured receiver can use `lambda: acquire_uhd(device, count)` or `lambda: acquire_soapy(device, count)`. Arrange external triggering so each capture contains the complete matching frame and no more than one FFT length of lead-in. The software opens no instrument from a project. The caller owns all driver sessions.

- Collect 2–64 frames. The profile builder rejects changes to receiver settings, repeated capture hashes and invalid metadata. Distinct hashes alone do not prove independence.
- Supply the common standard uncertainty of EVM in percentage points as `evm_standard_pct`. For mean EVM, the comparator combines it in quadrature with the sample standard deviation divided by √n. The limit check uses the mean plus twice that combined standard uncertainty. This coverage factor does not guarantee 95% coverage for small samples.
- BER uses a one-sided 95% upper bound under independent bit errors. Zero errors in N bits gives 1 − 0.05^(1/N). Positive error counts use a conservative binomial Chernoff bound. Coding, correlated fading or replayed data can invalidate the independence assumption.
- Optional `meter=` accepts an open VISA-style session. The builder queries the meter after each capture. Record the power unit, reference plane, averaging and timing in the setup. The RF meter reading retains the instrument's configured unit.

## Level calibration

Use three or more independent pairs of a recording and known input power in dBm, spanning multiple levels at fixed receiver settings. Supply standard uncertainty in dB and a maximum acceptable absolute residual in dB for the setup. Replace the example readings, tolerances and recordings `low`, `mid`, `high` and `check` with your own measurements.

```python
from fluxbench.calibration import fit_level

cal = fit_level(
    [(low, -50.1), (mid, -40.0), (high, -29.9)],
    serial="RX-001", reference="Meter 12, RX connector, 2026-02-01",
    reference_standard_db=.2, max_residual_db=.25,
)
print(cal.apply(check, serial="RX-001"))
```

The model estimates an additive offset from RMS dBFS to input dBm. The reference for 0 dBFS is a unit complex sinusoid. Readings with full-scale components, zero energy, a mismatched setup or levels outside the calibration range are rejected. Inspect clipping and linearity separately. Expanded uncertainty for a new reading uses twice the root sum of squares of reference uncertainty and offset scatter multiplied by √(1 + 1/n).

Supply `calibration=cal` to `capture_profile` with the same serial to include per-frame input power and the calibration record in the HTML report. Power calibration and EVM uncertainty are separate. The supplied tests use synthetic samples and a scripted meter. Physical rig commissioning remains a separate [lab procedure](fpga-lab.md).

## Source and confidence

**Receiver limits** adds a maximum noise figure and minimum dynamic range, both in dB. Enter values for the same bandwidth, gain and signal conditions. They are never inferred from the model name. **Within limits** describes the supplied numbers. The **Source** column in the HTML report distinguishes published specifications, quotes and user input from observations.

Supply `origin="measured"` to `capture_profile` only for independent physical recordings, or `origin="simulated"` for model data. Unmarked profiles and manually entered EVM or BER remain **Missing evidence**. Synthetic backends always report **Simulated**. A compatible measured profile can mark its **input power** as **Calibrated** only when every reading agrees with its level calibration, serial number, range, receiver settings and expanded uncertainty. This does not calibrate BER or EVM. Operator declarations must be verified against original records.
