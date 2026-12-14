# Studio field guide

Open **Signal** from the Workbench, or choose **Tools → OFDM lab** on a phone. The standalone HTML opens on the signal view. For the full checkout run `npm start` with Node.js 22+ and use the printed loopback address. Only the server edition can call local tools such as ngspice or Verilator. Circuits and recordings can stay on the user's machine.

## A filter that changes the decoded bits

1. Choose **Project → Load 915 MHz filter example**. This loads a full project. Save your work first if you want to keep it beyond Undo.
2. Check the run label for **Receiver · RX**. The project automatically runs through the wired filter. To measure elsewhere, open **Experiments → Use Lab wiring**, select a probe and choose **Run through probe**.
3. Choose **Pin run**. In **Transmitter**, change **Rate · MS/s** from 0.5 to 1. Choose **Run OFDM**. The selected probe stays active. Compare the constellation and select the EVM by carrier plot.
4. Inspect the bandpass in **Lab**, or use **Tools → I/Q explorer** and select successive probe positions. Use **Signal** to return and rerun. The pin retains its original wiring, even after edits to the current circuit. Markers and recording bytes are temporary.

The [fixture](../dist/examples/filter.fluxbench-studio.json) uses QPSK, 256 FFT bins, a 64-sample prefix, 32 payload symbols and seed 42. The center frequency is fixed at 915 MHz. With a fixed FFT and bin map, doubling sample rate doubles subcarrier spacing. The bandpass is 160 kHz wide. The 51-bin span grows from 99.61 to 199.22 kHz. At the higher rate the outer carriers encounter a rapidly changing transfer function.

| Sample rate | RMS EVM | Errors / 2,688 bits |
|---|---:|---:|
| 0.5 MS/s | 1.427% | 0 |
| 1 MS/s | 14.25% | 2 |

These are deterministic model results. The 65-tap FIR includes finite transition width and a delayed stopband term. The Lab path aligns the frame by removing modeled group and propagation latency before applying the front end and channel. Alignment can change edge transients. The test records the change in EVM and received power. No hardware was measured.

## Which tool should I use?

| Question | View | Model boundary |
|---|---|---|
| Which pin or cable carries the signal? | Lab | Digital GPIO and scalar RF budget. Select a cable or pin. Press A to search components. |
| What voltage and current should I see? | Schematic | Browser modified nodal analysis, up to 32 idealized parts. Select two terminals to join their nets. Equal labels share a net. |
| Will my receiver decode this frame? | Signal | SISO, known seeded training and payload. The channel model operates at complex baseband. |
| Did the filter change my recording? | Tools → I/Q explorer | Block processing, up to 64 nodes, 8,192-pair rolling display. File processing can exceed the display length. |
| What do the manufacturer's scattering parameters imply? | Tools → Network analyzer | Linear small-signal model. Impedance conversion, cascade, fixture inversion and LC matching. |
| How does a waveform move through my DSP chain? | [Signal flow](flow.md) | Draw, edit and replay stateful blocks. |
| Can I decode a WLAN frame or a cellular broadcast? | [Wireless PHY](radio.md) | Legacy OFDM and 5G NR SS/PBCH. |
| How can I inspect bus traffic or adjacent-channel power? | [Instruments](instruments.md) | Logic traces, test sources, spectrum, phase noise and jitter. |
| Will my board trace match its load? | [RF & PCB](physics.md) | Quasi-static line fields, harmonic balance, envelope and thermal models. |
| Can the receiver separate two spatial streams? | [MIMO & arrays](arrays.md) | 2 × 2 MIMO or linear arrays with known paths and synchronized sampling. |
| Does a learned equalizer improve reception? | [Neural receiver](receiver.md) | Train on a separate frame, compare BER and EVM, export weights. |
| Which radio limits can I rule out? | [Compare SDRs](measurement.md) | Necessary independent limits. User-supplied prices and performance data. Blank targets are ignored. |

Use **Ctrl/Cmd K** to find a tool. **Project** in Studio controls appearance, import, reset and export. The current workspace autosaves in browser storage when available. Export before closing a private session or moving the offline file. Storage quotas vary. Edits in different tools merge across tabs. When the same tool changes in a second tab, autosave pauses. Choose **Load saved changes** or **Keep this tab**. Export any edits you want to retain first. Applying external changes starts a new undo history. This local coordination uses browser storage and cannot serialize simultaneous writes across processes. Undo holds 40 edits in memory and restarts on a full page change. Lab exports preserve the old wiring format. Studio exports include all tool configurations and Lab wiring. External I/Q bytes remain separate. Studio v2 accepts up to 12 MB including a Workbench document of up to 5 MB.

## Replay a saved measurement

Studio v2 saves the active path, engine version, settings, seed and SNR sweep points. Signal runs again on opening. **Pin run** keeps a reference including its own settings and any wiring or network used. Choose **Unpin** to remove it. A Lab probe uses the component ID and port. Renaming a label or changing wire order leaves that selection intact. A disconnected probe stops the run. Reconnect it, select a new probe, or choose **Use baseband**.

For a capture, Studio saves the sample rate and SHA-256 of decoded little-endian CF32 pairs. Keep the recording alongside the project. Choose **Reattach RX file** after reopening, and **Reattach reference** for a separate pinned capture. Verification requires Web Crypto. A different rate or sample digest stops replay. To replace a recording deliberately, choose **Use baseband**, then load the new RX file.

Studio v1 and standalone Lab files open with the original baseband default. The older browser save stays under its own key. Export a separate v2 project to keep the new experiment.

For a second opinion on one tool, use **Project → Live review**. You can compare a file or exchange changes through a direct connection. See the [review guide](review.md) for privacy, connectivity and the tests.

## Measurement conventions

- **Signal** uses BPSK or Gray-coded square QAM through 1024-QAM, FFT sizes 64–4096, two training symbols and payload pilots. SNR refers to nominal energy per active bin relative to additive noise. Correctable carrier offset is ambiguous beyond ±1 bin. The training estimator can use LS or an LMMSE approximation with a uniform short-delay prior. The receiver can also interpolate pilots. Capture decoding uses the configured SNR as an estimator prior when applicable.
- **BER** counts decoded payload bit errors. **SER** is measured at the constellation slicer. **PER** treats each payload symbol as a packet. **EVM** is RMS relative to transmitted data symbols after the selected corrections. Zero errors in a short run do not establish a zero population error rate. The displayed one-sided 95% bound assumes independent Bernoulli errors. Coding and bursts can invalidate that assumption.
- **FEC** options use small educational convolutional, LDPC and polar codes. Choose hard decisions or max-log soft decisions under Receiver. The receiver expects this exact frame with up to one FFT of lead-in. It cannot infer an arbitrary radio standard. **PAPR** and CCDF use sampled peaks. The spectrum analyzer uses Hann FFTs and supports mean and max hold. Use a longer capture and explicit oversampling for peak studies.
- **SNR sweep** reuses a seed. **PA back-off sweep** tests 14 operating points against entered EVM and observed BER limits using a Rapp model. Both sweeps use the active Lab probe, network or baseband channel at every point. Choose a simulated path to sweep after loading a recording. Use multiple seeds in Python and validate a separate capture before making a decision.
- **Use Lab wiring** includes the selected branch at resting GPIO levels. Source samples are relative. Cable and splitter losses and linear gain come from Lab. Flight delay is rounded to samples. **Insert RF network** applies per-bin S21 around the network marker, assuming no intersymbol interference. These are separate run options.
- **Network analyzer** accepts Touchstone v1/v2 full matrices from .s1p to .s32p with a common real reference. Additional ports are matched by default. [Connect other networks or change their terminations](network.md). Individual files are limited to 600 kB and combined data to 1.2 MB. No extrapolation beyond the data. A small-signal model cannot predict compression.
- **I/Q explorer** supports CF32, SC16, NumPy complex arrays, CSV and paired SigMF. Use a known full-scale reference to display dBm. It is fixed across all displayed probes. The power budget in Lab is a separate calculation.
- **Schematic** supports R/L/C, independent sources, ideal voltage-controlled gain, a diode model, generic NPN and NMOS models. It uses DC, linearized AC, step, sweep, resistor noise, tolerance and temperature analyses. Temperature changes resistor values using the chosen coefficient. Noise covers resistors only. GPIO drive can sample threshold feedback from a circuit. The [SPICE guide](spice.md) covers subcircuits, transient excitation, native ngspice analyses, KiCad XML exchange and local execution of trusted vendor decks.

## Hardware evidence

**Use OFDM bandwidth** takes the current bin span and sample rate. The center frequency is a separate requirement. Expand a radio to enter a quote or measured values. **Check RX file** decodes a matching capture locally. **Use observed values** copies the frame's values and measurement notes into that radio. Check that the selected radio, frequency, gain, waveform and clock settings really match. A file can contain synthetic samples. A sample hash identifies data and cannot authenticate the instrument. Recheck evidence whenever requirements or operating conditions change. A passing row only describes entered numbers.

The [Ettus manual](https://files.ettus.com/manual/page_usrp_b200.html) and [ADALM-Pluto product page](https://www.analog.com/en/resources/evaluation-hardware-and-software/evaluation-boards-kits/adalm-pluto.html) supply the built-in nominal limits. Channel counts and clock ceilings do not guarantee simultaneous sustained streaming over a host interface. Host bandwidth, tuning steps, temperature, calibration, phase noise, usable dynamic range and gain-dependent RF performance still require measurements. No profile is lab-validated.

## Builds and checks

Use the [Python guide](studio-python.md) for batch experiments, instruments and HDL integration. The browser build has no runtime npm dependencies. For a single-file download install esbuild 0.25.12 as a build tool, then run `node scripts/build-offline.mjs Fluxbench.html`. Use a modern browser with module workers, Blob URLs and local storage. If local files are restricted, serve the repository with `npm start`.

```sh
node --test
python3 -m unittest discover -s tests/python -v
python3 tests/browser/studio.py --browser chromium
python3 tests/browser/studio_tabs.py --browser chromium
python3 tests/browser/studio_offline.py Fluxbench.html --browser chromium
python3 tests/studio/network_reference.py
python3 tests/studio/network_ports_reference.py
python3 tests/studio/radio_reference.py
```

The browser test uses the project's Playwright environment. The independent RF checks need NumPy and scikit-rf. The NR check uses py3gpp 0.6.0 and NumPy. Set FLUXBENCH_NGSPICE to the absolute ngspice path for cross-solver checks. Use the existing [verification guide](verification.md) for native toolchain requirements.
