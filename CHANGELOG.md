# Changelog

## Unreleased

- Workbench OFDM replay now adds thermal noise with the receiver's noise figure before decoding. The probe reports RX signal power, noise power and SNR even when decoding fails. Previously, a noise-free replay could decode through 105 dB of loss. Cable samples and SC16 exports are unchanged. This replay omits amplifier noise, fading, interference, frequency offset and phase noise. See [OFDM message packets](docs/iq-packet.md).

- Shared v4 solves the FluxBot winding currents and pack voltage simultaneously. V1–v3 retain their time stepping. See [the corrected simulated bench](docs/fluxbot-one.md).

- The [January 1N4148 trial](docs/lab/README.md) freezes 12 manual settings, measured-current interpolation and an absolute error decision. No hardware results yet.

- The [local link-loss test](docs/graph-run.md) exercises the simulated FluxBot One watchdog and rejects commands from previous sessions.

- The [simulated FluxBot One bench](docs/fluxbot-one.md) couples wheel load, motor current, pack voltage, regulator headroom, RF heartbeat and reset. The original descriptive project remains available.

- RF World adds optional [amplifier memory](docs/world-devices.md). The default remains instantaneous.

- [DC fault checks](docs/circuit_checks.md) report per-component stress against supplied ratings.

- [KiCad project import](docs/kicad.md) retains net labels and lists missing mappings. Studio XML now requires explicit pin order for all components, including passives. Existing Studio project files retain their stored pin mapping.

- New RF Worlds filter partially overlapping transmitters. Saved worlds without the spectral overlap flag retain legacy behavior. Studio and Python distinguish sample SNR, Es/N0 and Eb/N0. See the [simulated RF reference catalog](docs/rf-catalog.md).

- Shared and Studio circuits support full numeric diode cards, including junction charge, breakdown and temperature, through ngspice. See [the simulated 1N4148 example](docs/spice.md).

- Shared robotics v2 runs [MuJoCo](docs/engine-mujoco.md) with the optional robotics extra. Robotics v1 stays descriptive.

- Shared v3 registers independent adapters and routes unit-checked signals. AWGN, Rayleigh and Rician keep a nominal noise reference as transmit amplitude changes. Reducing amplitude from 1 to 0.1 now takes 10 dB SNR to −10 dB. Shared v1 and v2 retain their original results. See [the adapter contract](docs/shared-core.md).

- Shared project v2 runs stored RC circuits and RF Worlds, including voltage-driven transmitter amplitude. Result v2 reports supported calculations and exclusions for imported projects that previously returned only unsupported. Native v1 remains unchanged. See [the simulated example](docs/shared-core.md#shared-v2-and-result-v2) and [remaining operation gaps](docs/operation-gaps.md).

- Shared project v1 and result v1 add unit-checked model inputs, timed events, local ngspice and RF World adapters, and Studio, CLI and Python access. Older project data is preserved under a versioned domain index. See [shared projects](docs/shared-core.md).

- Modem suite v2 supports per-case `signal_power` in mW. Report v5 marks ambiguous envelopes without a reference as unchecked, including in v1 inputs.

- RF World v4, Experiment schema v6 and modem report v4 use [mean active power per burst](docs/world-channels.md#active-burst-snr). This corrects non-unit AWGN levels, fading after quiet starts and false modem passes caused by idle padding. Silent packets cannot pass. Explicit received-power references and legacy v1–v3 world results are preserved. The input suite remains v1. Rerun padded waveforms before relying on old reports.

- Standalone builds use self-contained classic workers so Chromium can start OFDM from a file URL. Windows archives preserve upstream notice bytes. The clean-install test resolves Windows temporary directory aliases before checking the wheel location.

- Synchronize the Workbench footer and Python package versions from the canonical `package.json` version, and check committed mirrors in CI.
- Prepare distribution verification, cross-platform installation checks and literal offline browser checks. These are checks, not certification of every platform or hardware configuration.

- Python RF World v2 uses fixed expected received-power noise references for AWGN/Rayleigh/Rician, preserving v1 instantaneous behavior when loading legacy worlds. Common reference ppm now shifts sample clocks and carriers unless explicitly overridden. Queued-clock conversion uses windowed sinc. Version 2 kept linear tap delay as the default. Full cross-engine parity remains unverified.
- Circuit source format v2 separates DC bias and signed AC excitation. Legacy single-source Studio saves migrate their former excitation; multi-source saves require explicit selection. Browser LC time-domain analysis reports unsupported and requires local ngspice. An independently authored ngspice deck verifies AC gain.
- The bounded Uno sketch preview handles integer division and rejects unsupported overflow and invalid GPIO pins; open pull-ups and cross-controller wire limitations are explicit. Unsupported CLI options are rejected.

- Experiment sweep report schema v3 introduced (superseded by v4 below) frozen registered channel configurations, adds independent per-condition seeds, carrier/Doppler axes, bounded random start, packet-boundary early stopping, and reproducible point-parallel execution. Adaptive-stop Wilson intervals remain nominal, not sequential confidence guarantees.

- FPGA verification report schema v2 distinguishes unchecked and unsupported runs from passing numerical comparisons. Signed CSV/SC16 references must match nonzero expected sample counts, latency and LSB tolerance. Native HDL requires a verified isolation probe, explicit source-hash trust for non-default code, and confined artifacts; in environments without the required sandbox native execution is unavailable. FPGA per-project report v3 identifies failed HDL assertions by source line and returns exit 1. The clock parameter and the FIR truncation have explicit widths.
- HDLStream uses the same Linux sandbox as Studio for both build and runtime. A SystemVerilog wrapper enforces signed I/Q port widths. A missing sandbox or a disallowed source stops the run.
- SIL report v2 restores Uno compilation using a private staged sketch and read-only Arduino tools. Open pull-ups read HIGH in simulated firmware. Enabling Serial, Wire or SPI reports an unsupported peripheral. Host environment variables and raw host stderr stay out of reports. SIL project inputs remain at v1.
- The FBW1 C++ client validates accepted and unread sample counts on each acknowledgement.
- Workspace persistence validates run settings before save, preserves independently valid sections, retains damaged originals and supplies recovery/export paths. HDL consent is tied to exact source content; BER assessment uses an upper confidence bound and cannot accept insufficient evidence. Unsupported cases and limitations remain explicit.

- Recording alignment diagnostics use explicit alignment schema v1 and report each enabled correction; diagnostic-only alignment has `passed: null`, not a CI pass. SigMF metadata and annotations round-trip rather than being silently lost. This is not hardware calibration.

- Studio coherent-theory receiver is explicitly restricted to a static flat fade; it does not replace the ordinary receiver or claim a full fading model. Backoff CSV version 2 records the receiver choice. Keep time-unit case and signed constellation labels legible.

- RF World fixed-point HDL stimulus/reference vectors include hashes, signed IQ mapping and an explicit manifest comparison status of not checked. The cocotb fixture verified 1,000 samples in Icarus and detected a stuck-ready fault under backpressure.

- Modem CI suite v1 and verification report v1 (superseded by v2 below) run real seeded RF World software simulations, compare one-sided conservative confidence bounds against fixed trial budgets, and return nonzero for failed/unsupported/not checked/insufficient evidence. Confidence is per case, not simultaneous across a suite, and generic BER uses independent packet means rather than assuming independent bits. Reviewed caller-owned callbacks and installed CLI alias are supported; no untrusted manifest code is loaded.
- RF World v3 saves the resolved tap interpolation and noise reference modes. In v3 AWGN defaulted to unit reference power, independent of the first burst. New nonzero tap delays use a 129-tap Kaiser-sinc filter with 64 samples of common latency. Direct World reads include this delay. Loading and resaving v1/v2 worlds preserves their original defaults and explicit choices. See [RF channels](docs/world-channels.md) for tail handling.

- Experimental FBW1 C++ client connects local stdio streams to RF World with bounded buffers, explicit flush/error handling and simulated-clock operation. Software fixture tests include million-pair round trips, nonideal propagation and backpressure; a separate CMake client passed on Linux. Windows/macOS, SoapySDR and physical radios remain unverified.

- Studio BER sweep CSV v2 includes Es/N0 and Eb/N0 (per uncoded modulation bit), observed BER, explicitly labelled zero-error 95% independent-bit upper limits, applicable uncoded AWGN theory, and normal-receiver estimated penalty where meaningful. Logarithmic BER plotting handles subnormal values without zero or nonfinite axis labels. Unsupported theory conditions report unsupported; no calibrated hardware or general fading curve is claimed.

- Python Experiment report schema v4 and modem verification report schema v2 (input suite remains v1) record FluxBench, Python and NumPy versions and a deterministic SHA-256 of retrievable selected callback source text. Unavailable source is explicitly null; the digest does not cover closures, transitive dependencies or binaries. Installation guidance describes isolated environments and the source-directory import trap.

- Experiment report schema v5 records `filter_latency_samples` per trial. Packet sweeps compensate the common filter delay so the receiver sees the whole simulated packet. Physical delays remain in the signal. Modem verification report v3 records this alignment as `filterLatencySamples`. No hardware accuracy is implied.

## 0.9.0-dev.2 (development snapshot)

- SDR/modem focus, offline capture manifest verification and bounded semiconductor models.
- Robotics wiring includes generic controller power/driver control terminals and branching connected nets. No measured RF hardware profile or validated mechanical model is claimed.
- Distribution notice inventory covers bundled third-party dependencies. Project licensing is unresolved.
