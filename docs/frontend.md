# RF front-end experiments in Python

Use the [Studio SDK](studio-python.md) to feed a simulated, power-calibrated waveform through the same OFDM decoder as **Signal**. Set `PYTHONPATH` to the repository's `python` directory. The experiment is local and requires no hardware.

## Compare a clean receiver and an interferer

The following example uses synthetic calibration values and an illustrative amplifier. Replace them with data for your operating frequency, bias, temperature and reference planes before comparing hardware.

```python
from dataclasses import replace
from fluxbench.frontend import (
    Blocker, FrontEnd, PACurve, noise_figure_y_factor, run_frontend,
)

nf = noise_figure_y_factor(hot_dbm=-70, cold_dbm=-80, enr_db=15)
pa = PACurve(
    [(-55, -35, 0), (-10, 10, 0), (0, 16, 10)],
    reference="Synthetic CW curve at 915 MHz",
)
model = FrontEnd(
    drive_dbm=-15, pa=pa, path_loss_db=75,
    noise_figure_db=nf, gain_db=45, full_scale_dbm=-10,
    noise_seed=1,
)
settings = dict(channel="ideal", sampleRate=20e6, symbols=4, seed=42)
baseline = run_frontend(settings, model)
blocked = run_frontend(
    settings,
    replace(model, blockers=(Blocker(offset_hz=8.7e6, power_dbm=-85),)),
    traces=True,
)
for result in (baseline, blocked):
    print(result["frontEnd"])
    print(result["metrics"]["evm"], result["metrics"]["ber"])
```

With the blocker, expect about 4.91 dBm average PA output, −70.09 dBm desired power at the receiver input, and −95.51 dBm integrated input noise. Both cases share the same noise sequence. Change `noise_seed` between independent trials. For unit tests run `python tests/python/test_frontend.py`.

The model also works directly with `run_ofdm(settings, channel=model)`. The wrapper `run_frontend` adds a `frontEnd` report. Its `model` field includes every input parameter, including the PA table and tone levels, for reproducibility. The callback replaces the built-in propagation and impairment chain. The OFDM settings still define the transmitter frame and decoder, including any estimator prior. Keep the receiver's SNR setting appropriate for the experiment if using an SNR-dependent equalizer. For separate I/Q data call `model.analyze(samples, {"sampleRate": 20e6})`. It returns a dictionary with complex `samples` and the same budget fields.

## Set physical levels

1. **Transmitter.** The model scales the entire complex frame, including training and prefix, to `drive_dbm` mean power. Internally squared complex amplitude is in milliwatts. With a PA table this is the amplifier input. Otherwise it is the launch power.
2. **Channel.** Apply flat `path_loss_db` to the PA output. Add up to 32 coherent continuous-wave blockers at the receiver input. Their signed offsets must lie strictly inside ± half the complex sample rate. Specify power in dBm and optional starting phase in degrees. Coherent tones can add or cancel.
3. **Receiver.** Add zero-mean circular Gaussian noise with available power `k B [Ts + 290 (F − 1)]` watts. Here B is the full complex sample rate, Ts is `source_k` at the receiver input and F is the linear noise factor. Use `noise_power_dbm(bandwidth_hz, noise_figure_db, source_k=290)` for a separate bandwidth calculation. At 290 K the source contributes about −173.98 dBm/Hz.
4. **Digitizer.** Apply `gain_db`. A unit complex sinusoid at the ADC represents `full_scale_dbm` at that plane. By default I and Q each saturate at ±1. The report counts samples with either component above full scale, even with `clip=False`. If a [level calibration](measurement.md) is available, the model's `full_scale_dbm - gain_db` should match its `offset_db` at the same operating point.

`thermalSnrDb` compares desired input power with total thermal noise. It excludes blockers and includes all energy in the desired amplifier output, including distortion. Use EVM, BER and overload counts to assess the combined end-to-end effects. Flat noise bandwidth, a memoryless PA, linear receiver gain and an ideal hard limiter are approximations. The model omits RF selectivity, receiver intermodulation, quantizer noise and out-of-band folding. Leave enough sample-rate headroom for spectral regrowth.

## Use a measured PA curve

Read a UTF-8 table with `PACurve.from_csv("pa.csv", reference="fixture, date, frequency, bias")`. Rows should contain calibrated CW input and output power at the amplifier ports and output phase shift relative to input. Use strictly increasing input power and 2–4096 points.

```csv
input_dbm,output_dbm,phase_deg
-55,-35,0
-10,10,0
0,16,10
```

The complex envelope model interpolates output dBm against instantaneous input dBm. Phase follows the shortest arc between adjacent readings, so use enough points to keep true changes below 180°. Zero input produces zero output. Below the first point, gain and phase stay at the first reading. `belowTableSamples` counts those nonzero samples. A peak above the last point stops the run. Reduce drive or supply higher-power measurements. Characterization applies to a single setup. A static curve cannot represent memory effects or validate emissions.

## Combine receiver stages

For matched stages, use Friis’ formula with available power gain and noise figure in dB. Enter pairs in signal order. At 290 K a 3 dB passive input loss adds 3 dB to the noise figure of the following amplifier. Moving the same loss after a high-gain amplifier has a much smaller effect.

```python
from fluxbench.frontend import cascade

budget = cascade([(-3, 3), (20, 1)])
print(budget["stages"])  # Cumulative gain and NF after each stage
model = replace(model, gain_db=budget["gainDb"], noise_figure_db=budget["noiseFigureDb"])
```

Include the input loss only once. If measured noise figure and gain already include that cable, enter the measured totals directly.

## Derive receiver noise figure from measurements

Use a calibrated excess noise ratio at the receiver input. Record the same channel, bandwidth, center frequency and fixed gain with the noise source in its two states. Remove intervening loss from the reference values as appropriate. Reject clipped, compressed, contaminated or AGC-controlled readings. For scalar powers in dBm use `noise_figure_y_factor(hot_dbm, cold_dbm, enr_db, cold_k=290)`.

For two [Recording](measurement.md) objects the following calculation checks matching receiver settings, finite energy and clipping. A shared linear scale offset cancels in the power ratio. Keep the receiver serial number and setup with the source reference.

```python
from fluxbench.frontend import measure_noise_figure

report = measure_noise_figure(
    hot, cold, enr_db=15.0, cold_k=294.0,
    reference="Receiver serial, source certificate, setup and date",
    enr_u_db=0.15, ratio_u_db=0.08, cold_u_k=1.0,
)
print(report["noiseFigureDb"], report["standardUncertaintyDb"])
model = replace(model, noise_figure_db=report["noiseFigureDb"])
```

Supply independent standard uncertainties for ENR in dB, measured hot/cold power ratio in dB and cold temperature in kelvin. The first-order result includes only these three terms. Use repeated observations for the ratio uncertainty and account separately for mismatch, drift and loss. With Y equal to linear hot power divided by cold power and ENR defined as `(Thot − Tcold) / 290`, the linear noise factor is `ENR / (Y − 1) + 1 − Tcold / 290`. Results become unstable as Y approaches one. The example uses synthetic values and supplies no hardware validation.
