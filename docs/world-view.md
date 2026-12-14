# RF World Inspector

Call `world.launch_gui()` to inspect an RF world in your browser. The inspector
opens a standalone HTML snapshot. It uses the captured data and runs locally
once the file opens. Export a fresh snapshot after advancing the simulation to
inspect newly captured signals.

Use the transmitter, channel, and receiver selectors to inspect a path and
see its radio settings and recorded statistics. The inspector opens on the
latest receiver output when one is available. Changing the transmitter,
channel, or receiver switches to its corresponding captured output or
path signal when available. Choose any other capture with the IQ trace
selector. Use the timeline slider to move the analysis window in one-sample
steps. Nonzero clipping counters are highlighted in the radio details. Window start and end are shown in
simulation time. The scope and waterfall show time relative to the window
start.

- **Oscilloscope** shows the I and Q amplitudes in the capture's units.
- **Spectrum** shows a Hann-windowed FFT centered on zero baseband offset,
  with the strongest bin at 0 dB. The measurement panel gives that bin's
  frequency offset.
- **Constellation** plots raw I against Q in the capture's units.
- **Waterfall** shows overlapping Hann-windowed FFTs, with the earliest
  segment at the top. Colors span 60 dB relative to the brightest cell.
- **Window measurements** show the sample count, sample rate, time bounds,
  RMS and peak IQ magnitude, and crest factor for the selected window.
  RF captures in √mW also report mean power in dBm. Full-scale captures
  report RMS magnitude in dBFS relative to unit complex magnitude.

The inspector analyzes up to 512 samples at a time. Each HTML export embeds
the latest 16,384 samples per trace at the original sample rate. The timeline
indicates when a trace exceeds that limit.

To generate a file from a headless session, pass `open_browser=False`.

```python
path = world.launch_gui("lab-snapshot.html", open_browser=False)
```

## Watch an active Python simulation

Use a loopback inspector while the experiment runs. In the example, use the URL printed by Python to inspect the signal as each new block arrives. The connection is read-only. Exiting the context shuts down the local server. A standalone HTML export remains available through `launch_gui`.

```python
import time
import numpy as np
import fluxbench as fb

w = fb.World(seed=23, trace_samples=2048)
tx, rx = w.add_radio(), w.add_radio()
w.connect(tx, rx, fb.channels.AWGN(snr_db=24))
with w.live_gui() as display:
    print(display.url, flush=True)
    for k in range(120):
        tx.send(.5 * np.exp(2j * np.pi * (k + 1) * np.arange(1024) / 512))
        rx.receive(1024)
        display.update()
        time.sleep(.25)
```

Publish frames from the simulation thread at a convenient monitoring cadence. The page checks for updates four times per second. Keep the wiring fixed while the inspector is open. The URL includes a private path and binds to 127.0.0.1. Anyone who has this URL and access to the local machine can read the captured samples.
