# Changelog

## Unreleased

- Synchronize the Workbench footer and Python package versions from the canonical `package.json` version, and check committed mirrors in CI.
- Prepare distribution verification, cross-platform installation checks and literal offline browser checks. These are checks, not certification of every platform or hardware configuration.

- Python RF World v2 uses fixed expected received-power noise references for AWGN/Rayleigh/Rician, preserving v1 instantaneous behavior when loading legacy worlds. Common reference ppm now shifts sample clocks and carriers unless explicitly overridden. Queued-clock conversion uses windowed sinc; causal TDL/fractional tap delay and Studio parity remain unverified/legacy.
- Circuit source format v2 separates DC bias and signed AC excitation. Legacy single-source Studio saves migrate their former excitation; multi-source saves require explicit selection. Browser LC time-domain analysis reports unsupported and requires local ngspice. Native reference checks remain unverified in this environment.
- The bounded Uno sketch preview handles integer division and rejects unsupported overflow and invalid GPIO pins; open pull-ups and cross-controller wire limitations are explicit. Unsupported CLI options are rejected.

- Experiment sweep report schema v3 freezes registered channel configurations, adds independent per-condition seeds, carrier/Doppler axes, bounded random start, packet-boundary early stopping, and reproducible point-parallel execution. Adaptive-stop Wilson intervals remain nominal, not sequential confidence guarantees.

## 0.9.0-dev.2 (development snapshot)

- SDR/modem focus, offline capture manifest verification and bounded semiconductor models.
- Robotics wiring includes generic controller power/driver control terminals and branching connected nets. No measured RF hardware profile or validated mechanical model is claimed.
- Distribution notice inventory covers bundled third-party dependencies. Project licensing is unresolved.
