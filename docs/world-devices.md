# Virtual SDR front ends

A device converts complex full-scale IQ from a modem into a signal with an absolute RF power scale. On receive it converts that signal back to full-scale IQ. Device profiles set tuning and sample-rate limits, converter precision and baseline model parameters.

```python
import numpy as np
from fluxbench.devices import Device, from_dict

tx = Device("USRP B210").configure(frequency=915e6, sample_rate=2e6, gain=-10)
rx = Device("RTL-SDR").configure(frequency=915e6, sample_rate=2e6,
                                lo_offset_hz=450, agc_target_dbfs=-18)
rng = np.random.default_rng(42)
samples = np.full(1024, 0.1 + 0.1j)
at_tx_port = tx.transmit(samples, time=0.0, rng=rng)
at_rx_port = at_tx_port * 10 ** (-40 / 20)  # 40 dB path loss
capture = rx.receive(at_rx_port, time=0.0, rng=rng)

another_rx = from_dict(rx.to_dict())
print(rx.stats)
```

## Profiles

| Canonical model | Nominal tuning | Maximum nominal sample rate | ADC / DAC model bits | Duplex |
| --- | ---: | ---: | ---: | --- |
| `ideal` | 0 Hz and above | Unbounded | Bypassed | Full |
| `b200`, `b205mini`, `b206mini-i`, `b210` | 70 MHz–6 GHz | 61.44 MS/s | 12 / 12 | Full |
| `libresdr-b210-mini` | 325 MHz–3.8 GHz | 61.44 MS/s | 12 / 12 | Full |
| `libresdr-b210-mini-extended`, `libresdr-b220-mini` | 70 MHz–6 GHz | 61.44 MS/s | 12 / 12 | Full |
| `x310` | 10 MHz–6 GHz | 200 MS/s | 14 / 16 | Full |
| `n310` | 10 MHz–6 GHz | 125 MS/s | 16 / 14 | Full |
| `hackrf-one` | 1 MHz–6 GHz | 20 MS/s | 8 / 8 | Half |
| `pluto` | 325 MHz–3.8 GHz | 61.44 MS/s | 12 / 12 | Full |
| `limesdr` | 100 kHz–3.8 GHz | 61.44 MS/s | 12 / 12 | Full |
| `limesdr-mini` | 10 MHz–3.5 GHz | 30.72 MS/s | 12 / 12 | Full |
| `rtl-sdr` | 24 MHz–1.766 GHz | 3.2 MS/s | 8 / — | RX only |
| `bladerf` | 300 MHz–3.8 GHz | 40 MS/s | 12 / 12 | Full |
| `bladerf-2` | 47 MHz–6 GHz | 61.44 MS/s | 12 / 12 | Full |

The limits describe single-stream simulation envelopes. The B206mini-i entry uses the same family-level assumptions as the B205mini pending [lab measurements](fpga-lab.md). The X310 range combines coverage across representative daughterboards. RTL-SDR V3 and V4 names select the same tuner model. Profile names are case-insensitive and accept common punctuation variants. Use `models()` for the canonical names and `Device(model).to_dict()` to inspect default assumptions.

## LibreSDR Mini

The LibreSDR B210 Mini pairs a Xilinx XC7A100T FPGA with an AD9363 transceiver. Its default profile uses the AD9363's specified tuning range. Select `libresdr-b210-mini-extended` to simulate the wider 70 MHz–6 GHz tuning range advertised for the board. The LibreSDR B220 Mini pairs a XC7A200T with an AD9361 and uses 70 MHz–6 GHz by default. Both boards are advertised as 2 RX / 2 TX with 12-bit converters. The 61.44 MS/s ceiling is a single-stream simulation assumption and gives no guarantee of sustained board or transport throughput. [LibreSDR board listing](https://www.sdrstore.eu/software-defined-radio/instruments/usrp/libresdr-b210-mini-b220-mini-2r2t-xc7a200tad9361-or-xc7a100tad9363-sdr-uhd-pluto-oai-compatible/?variation_id=751&currency=EUR&sl=en) · [Analog Devices AD9363](https://www.analog.com/en/products/ad9363.html) · [Analog Devices AD9361](https://www.analog.com/en/products/ad9361.html)

Each virtual endpoint represents a single front end. To model two streams per board, create two endpoints per side and connect them with a matrix whose rows are receive streams and columns are transmit streams. This example sets zero sample clock error and disables RX noise for a deterministic check.

```python
import numpy as np
from fluxbench import World, open_radio

world = World()
settings = dict(frequency=915e6, sample_rate=1e6, clock_ppm=0,
                tx_full_scale_dbm=0, rx_full_scale_dbm=0, noise_figure_db=None)
tx = [open_radio("virtual://libresdr/b210-mini", world=world, name=f"tx{index}")
      .configure(**settings) for index in range(2)]
rx = [open_radio("virtual://libresdr/b220-mini", world=world, name=f"rx{index}")
      .configure(**settings) for index in range(2)]

world.connect_mimo(tx, rx, [[1, 0.25j], [0.25j, 1]])
tx[0].send(np.full(128, 0.125))
tx[1].send(np.full(128, 0.25))
captures = world.run()
print(captures["rx0"][0], captures["rx1"][0])
```

The extended profile is also available as `virtual://libresdr/b210-mini-extended`. The two front ends per board in this example have independent simulator state. Board-specific clock sharing and RF coupling are outside the profile model.

## Power and impairments

An average squared magnitude of 1 in the RF stream corresponds to 1 mW or 0 dBm. This is a power-wave amplitude convention. A path loss of (L) dB multiplies samples by `10 ** (-L / 20)`. A constant full-scale digital tone of magnitude 1 corresponds to `tx_full_scale_dbm + gain` dBm before applying converter and other impairments. At the receiver a tone at `rx_full_scale_dbm - gain` dBm produces an amplitude of 1 before filtering and quantization. One `gain` control applies in dB to both paths.

| Setting | Effect |
| --- | --- |
| `adc_bits`, `dac_bits` | Signed component-wise saturation and rounding. `None` bypasses the relevant converter. Positive full scale is one converter step below 1. |
| `tx_full_scale_dbm`, `rx_full_scale_dbm` | Reference power for a unit-magnitude complex sample at zero gain. |
| `noise_figure_db` | Adds complex white RX noise using −174 dBm/Hz and the configured sample rate as the noise bandwidth. `None` disables the generator. |
| `clock_ppm` | Common reference error in ppm. The effective sample rate is `sample_rate * (1 + clock_ppm * 1e-6)`. The world uses this rate when mapping device samples to its time grid. Unless explicitly overridden, the same fractional error shifts the carrier. |
| `carrier_ppm` | `None` (default) couples carrier drift to `clock_ppm`. Set an independent value, including 0 for sample-rate-only drift. Positive drift adds carrier frequency on TX and subtracts it on RX; `lo_offset_hz` is additional. |
| `lo_offset_hz` | Multiplies TX by a positive frequency rotation and RX by its inverse. Each block's `time` is the RF time in seconds of its first sample. |
| `phase_noise_std_rad` | Standard deviation of per-sample random-walk phase increments, with independent TX and RX state. Supply a seeded NumPy generator for repeatable runs. |
| `iq_gain_db`, `iq_phase_deg` | Scale the Q component and rotate its axis, introducing I/Q imbalance. |
| `dc_i`, `dc_q` | Complex offset in full-scale sample units. On TX it precedes the oscillator, which models carrier leakage. |
| `bandwidth_hz` | Optional total baseband bandwidth for a one-pole filter, with a continuous-time cutoff at half the stated bandwidth. The discrete response approximates that cutoff when bandwidth is small relative to the sample rate. |
| `tx_compression` | Nonnegative coefficient for soft gain compression proportional to input power. Zero disables compression. |
| `tx_memory_s` | Nonnegative time constant in seconds for tracking power when `tx_compression` is active. Zero uses the original instantaneous limiter. |
| `agc_target_dbfs` | Optional RX RMS target in dB relative to unit complex magnitude. AGC acts after the filter and ahead of the converter. |
| `agc_time_constant_s`, `agc_max_gain_db` | Set the exponential averaging time and the maximum AGC boost or attenuation. |

All optional impairments are available on the `ideal` profile. At its defaults, the ideal device passes any finite one-dimensional IQ array through with unit scaling and no clipping or noise. Hardware profiles supply illustrative full-scale power, noise figure and clock error. Set them to measured values when comparing against a particular radio.

Counters in `stats` report processed samples and converter-clipped samples per direction. Each sample contributes at most one clip even if both components saturate. Filters, phase noise and AGC preserve state across blocks. AGC initializes its power estimate from the first input sample. `reset()` clears counters and running state. `to_dict()` and `from_dict()` round-trip settings, and a restored device starts with fresh state.

## Checking the hardware effects

The [isolated tests](../tests/python/test_rf_hardware.py) check the ideal
profile with one impairment at a time. Phase noise has independent normal
increments of variance `phase_noise_std_rad²`, with opposite TX and RX signs.
A unit complex tone with Q-axis multiplier `q = 10^(iq_gain_db/20) exp(jφ)`
produces desired and image amplitudes `(1+q)/2` and `(1-q)/2`, where φ is
the IQ phase error in radians. A b-bit converter rounds each component
to the nearest step of size `2^(1-b)`, ties to even, saturating at its
signed code limits. After an input power step from A to B the AGC estimate
at sample n of the new level is `B + (A-B) exp(-n/(rate τ))`, starting at
n = 1. Gain is target RMS divided by estimated RMS, limited in both
directions by `agc_max_gain_db`.

For example, use `tx.configure(tx_compression=2, tx_memory_s=5e-6)`
to apply soft compression with a 5 µs power detector. At physical sample
rate F, let `a = exp(-1/(F tx_memory_s))`, or zero with memory off.
For each filtered DAC sample x the simulated amplifier updates its mean
square `P = a P + (1-a) |x|²` and emits `x / sqrt(1 + tx_compression P)`.
The detector starts at zero and decays during idle intervals as if fed
zeros. Resetting the device or changing the clock rate, compression or
memory clears this state. A saved scenario omits the memory setting when
it is zero. These equations describe simulated assumptions, without
calibration to any hardware profile.

## Clock and noise benchmark

Run from the checkout with NumPy installed.

```sh
PYTHONPATH=python python3 examples/python/benchmark_clocked_awgn.py
```

The benchmark times `send` through `receive` on a fresh default World,
including 129-tap sinc interpolation, tracing, 20 dB AWGN and +20 ppm RX
sampling and carrier drift. It excludes setup, tone synthesis and checks.
The nominal sample rate is 20 MHz. Every run checks measured SNR and
compares the noise-subtracted waveform to the analytic shifted tone,
excluding 128 samples per edge. The script prints all five measured times
after a warmup and reports the median rate for 131,072 complex RX samples.

A Linux x86-64 cloud run on Intel Xeon Platinum 8573C with Python 3.12.14
and NumPy 2.3.5 took 0.526565, 0.474362, 0.440614, 0.355139 and 0.375968 s.
**Median throughput was 0.297 MS/s. The 20 MS/s target remains unmet.**
Laptop performance has yet to be measured.

## Model scope

Each device represents one complex stream at a time. The scheduler uses its duplex capability when arranging streams. The front ends apply sample-domain behavior and provide no vendor driver, register, transport, firmware, FPGA or timing emulation. Real radios have frequency-dependent gain, selectable analog filters, frontend-specific gain controls, supported rate grids, and external clock and synchronization options. These profiles model gain as a scalar and the optional filter as a single pole. They also omit tuning transients, external clock lock, packet loss and inter-channel coupling.
