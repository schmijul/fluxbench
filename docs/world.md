# RF World for Python

Keep your modem in your own process. Pass full-scale complex I/Q samples to a virtual radio and read the received waveform from a second radio. FluxBench handles scheduling, radio front ends, propagation, interference and measurements. Simulations run locally with Python 3.9+ and NumPy. The built-in RF models require no drivers, Node.js or radio hardware.

## Run the reference experiment

From the repository root in an activated virtual environment ([Ubuntu setup](ubuntu.md)):

```sh
python -m pip install -e './python[world]'
python examples/python/rf_world.py --out rf-results
```

Open `rf-results/inspector.html` to follow the signal through a B210, a fading channel and a B205mini. Select **RX input** to see received power before gain and **RX output** for digital levels. Open `sweep.html` to compare error rates and clipping across 96 conditions. The [example modem](../examples/python/rf_world.py) uses a simple rectangular QPSK pulse, fixed sample alignment and no equalizer. Its errors at low SNR and under rotation illustrate where that particular receiver fails. The sweep uses independent packet trials and different channels from the single-link demo.

![QPSK transmitter and receiver traces in the interactive RF World Inspector](screenshots/rf-world-inspector.gif)

[Inspect a live run](world-view.md#watch-an-active-python-simulation) · [Compare straight and curved tunnels](tunnel.md) · [Build a Workbench link on video](videos/rf-lab-build.mp4)

## Connect your own modem

```python
import numpy as np
import fluxbench as fb

world = fb.World(seed=42)
tx = world.add_radio("usrp_b210", name="base")
rx = world.add_radio("usrp_b205mini", name="client")
tx.configure(frequency=2.4e9, sample_rate=10e6, gain=20)
rx.configure(frequency=2.4e9, sample_rate=10e6, gain=34, clock_ppm=12)
world.connect(tx, rx, fb.channels.Rician(
    k_factor_db=9, doppler_hz=120, delay_spread=200e-9, path_loss_db=85,
))

# Substitute your modulator and decoder here.
bits = np.random.default_rng(42).integers(0, 2, 1024)
iq = np.repeat(0.5 - bits, 4)
tx.send(iq)
capture = rx.capture(len(iq))
decoded = capture.samples.reshape(-1, 4).mean(axis=1).real < 0
print("Bit errors", np.count_nonzero(bits != decoded), rx.stats)
world.launch_gui("experiment.html", open_browser=False)
world.save("link.json")
```

`rx.receive(count)` returns a complex NumPy array. `rx.capture(count)` consumes the same number of samples and wraps them in an SDK `Recording` with nominal radio settings for [SigMF export](studio-python.md) or [hardware comparison](world-validation.md). A physical endpoint uses [open_radio](world-endpoints.md). The same guide shows how to place an exported Workbench RF circuit in a World link.

### Interpret gain and loss

Each radio has one stream. At the RF port, squared complex magnitude is power in mW. For a tone with magnitude 0.5, TX reference +10 dBm and gain 20 dB, output is approximately 24 dBm. After 85 dB path loss, received power is approximately −61 dBm. With RX reference −15 dBm and gain 34 dB, the expected digital level is −12 dBFS before fading and noise. These reference levels are modeling assumptions. A direct connection between devices without appropriate attenuation can saturate the ADC. Start with two `ideal` devices to check your waveform.

- [Device settings and assumptions](world-devices.md) cover nominal limits, clocks, IQ imbalance, AGC, quantization and noise.
- [Propagation models](world-channels.md) cover AWGN, Rayleigh, Rician, Nakagami, measured impulse responses, free space and TDL profiles. Use a known training signal and `channels.estimate_impulse_response` to fit a stationary FIR to aligned observations.
- [Trajectories](world-mobility.md) accept positions from external simulators. Use `fb.MovingLink` with a carrier matching your TX and two `fb.Trajectory` objects.

## Schedule and inspect a run

Set up the radios and directional links before the first send or read. Each connection owns a separate copy of the channel and a seeded random stream. Multiple paths add coherently before the receiver front end. To model two-way communication, connect each direction explicitly.

```python
w = fb.World(seed=11)
a, b, monitor = [w.add_radio(name=name) for name in ("A", "B", "monitor")]
w.connect(a, monitor)
w.connect(b, monitor)
a.send(np.ones(6))
b.send(np.full(2, 1j), at=2e-6)
print(w.run()["monitor"])  # [1, 1, 1+1j, 1+1j, 1, 1]
```

- Times are in seconds. Frequencies are in Hz. `radio.rate` includes the sampling clock error. `radio.time` gives the next RX timestamp. Each receiver can read at its own pace. `world.time` tracks the latest simulated deadline.
- Queue overlapping transmissions on different radios **before** reading the interval. A send without `at` starts at the next free TX tick at or after the simulated deadline. Earlier or overlapping sends on the same radio raise an error. Empty airtime contributes zero input to the channel. Filters and noise can still produce output.
- `world.run()` reads every connected receiver through the last queued TX end. Use extra reads for delayed paths and filter tails. `world.run(duration=...)` advances by an explicit interval. `world.stream(block_size=1024, blocks=10)` yields dictionaries by receiver name for aligned clocks. Process all receivers so queued bursts can be released. `World(realtime=True)` paces the simulation against a monotonic wall clock. It provides no deadline guarantee.
- For MIMO use `world.connect_mimo([tx1, tx2], [rx1, rx2], [[1, .2j], [.1, 1]])`. Rows are receivers and columns are transmitters. Entries can also be individual scalar channel models.
- `world.inspect()` returns the topology, counters and bounded recent IQ history. The [inspector](world-view.md) has both standalone and live modes. Set `trace_samples=0` for throughput.
- `world.reset()` rewinds clocks, state, counters and random generators while keeping the radio objects. You can now change radio settings. `branch = world.fork()` copies the current state including queued data. Use `branch["client"]` to address a copied radio.
- `world.save(path)` and `fb.World.load(path)` store built-in link and device configurations and the seed. Replay requires the original input samples, send/read order, block sizes and equivalent model and NumPy versions. Snapshots and scenario files serve different purposes. Python callbacks and hardware access cannot be loaded from a scenario.
- [Experiment sweeps](world-experiments.md) accept your own modulator and demodulator and report BER, PER, EVM, clipping and confidence intervals. Use `experiment.replay(trial)` to reproduce a failed packet.

## Add a channel from another simulator

```python
class Attenuator(fb.Channel):
    def process(self, iq, *, sample_rate, time, rng):
        return iq * 10**(-40 / 20)

w = fb.World()
tx, rx = w.add_radio(), w.add_radio()
w.connect(tx, rx, Attenuator())
```

The array is sampled on the effective receiver clock in square-root milliwatts. Return one finite complex number per input sample. Use the supplied block start time and persistent NumPy generator. Channel instances must support deep copying. Keep external sessions outside the channel object and pass simulated data into Python. After a callback error, reset the world before replaying.

## Limits of the model

The engine simulates narrowband complex envelopes. New worlds filter the intersection of TX and RX Nyquist bands before translating frequencies on the receiver grid. Queue contiguous bursts ahead of reads for differing clocks or tuning. See [the RF reference catalog](rf-catalog.md) for units, passbands and limitations. Half-duplex radios mute their RF input during TX. Receiver noise and analog state still apply. The model omits USB and firmware timing. An accurately reproduced simulation establishes behavior **under the selected assumptions**. Predicting a specific radio's performance requires calibrated parameters and independent captures from that device.

### Clock and noise behavior in World v4

For fully covered TX bands, unequal-rate conversion uses a normalized Kaiser-windowed sinc with 129 taps, based on the already queued TX samples. Bursts must be queued before receiving a window influenced by them; unqueued samples are zero. The converter retains past support across reads. This is not a general anti-aliasing filter for arbitrary ratios or an exact reconstruction of non-bandlimited transients at burst edges. Set `World(resampling="linear")` for the older converter.

New scenarios use `fluxbench.world.v4` with explicit `spectral_overlap: true` and [active burst SNR](world-channels.md#active-burst-snr). New tapped channels with any nonzero delay use a causal bandlimited filter. Read [the latency and tail guidance](world-channels.md) before aligning received frames.

`World.load()` preserves explicit channel choices. Files without `spectral_overlap` retain the historical center-frequency cutoff. Set `World(spectral_overlap=False)` to reproduce this behavior in a new scenario. For omitted settings, v1 keeps linear resampling, rate-only clock error and instantaneous noise references. Version 2 keeps the first nonzero burst as the AWGN reference. Both v1 and v2 default to linear tap interpolation. Version 3 keeps unit AWGN power and first-burst fading references. Resaving writes resolved settings explicitly. Loaded v3 worlds without active-mode links retain v3 for HDL scenario hash replay.
