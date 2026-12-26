# Phase 0–2 acceptance review

This is the F-08 ledger for the owner's 25 December revision of
`FLUXBENCH_ANWEISUNGEN.md`, supplied in the task. The newer table takes
precedence over the earlier findings. All signals, timing results and
captures here are **simulated**. A check of an explicit refusal verifies the
diagnostic only. It gives the unsupported operation no pass credit.

Run [the foundation checks](masterplan-status.md) from the repository root.
`tests/foundation/review.test.mjs` checks coverage of the ledger and the
presence of its test files. The individual tests provide the evidence.

| Item | Disposition | Automated evidence | Finding or reason for deferral |
|---|---|---|---|
| 0.1 | deferred | — | The owner must resolve rights, select a license and authorize a release. Local packaging alone cannot establish licensed distribution. |
| 0.2 | checked | `tests/fpga/verification-hardening.test.mjs`, `tests/foundation/sandbox.test.mjs`, `tests/browser/workspace_recovery.py` | The source gate rejects `$c` before compilation. Real namespace probes check filesystem and environment isolation. Cancelling sends no HDL and each changed source requires fresh consent. |
| 0.3 | checked | `tests/sil/host-isolation.test.mjs` | Both host languages failed to see a synthetic CI_SECRET or write a sibling file. |
| 0.4 | checked | `tests/browser/workspace_recovery.py` | Invalid 500 Hz clock, seven parts after export and reload, damaged storage preserved on recovery. |
| 0.5 | checked | `tests/fpga/server.test.mjs`, `tests/browser/workspace_recovery.py` | Navigation URLs including /robotics/ returned HTML on the npm start server implementation and static hosting. |
| 1.1 | checked | `tests/python/test_world_rf_correctness.py`, `tests/studio/ofdm.test.mjs` | Both coherent BPSK intervals contain 0.0233. Three QPSK relative errors are below 10%. |
| 1.2 | checked | `tests/python/test_world_foundation.py`, `tests/python/test_world_rf_correctness.py` | Tested quiet and gapped starts, split reads and 1,000 to 20,000 sample windows. World v4 uses mean active power per burst. See `tests/python/test_snr_channels.py`. |
| 1.3 | checked | `tests/python/test_foundation_rf.py` | Two independent tones give 48 kHz offset and 19.9996 ppm sample drift. |
| 1.4 | checked | `tests/python/test_foundation_rf.py`, `tests/python/test_world_bandlimited_delay.py` | The bandlimited mode meets the interior EVM target on the documented grid. Finite tests cannot establish a bound for every real delay. |
| 1.5 | checked | `tests/studio/circuit-ac-source.test.mjs`, `tests/browser/circuit_ac_source.py` | An independently authored ngspice deck and browser solver give gain 20 with an AC-grounded supply. |
| 1.6 | checked | `tests/foundation/hdl-cli.test.mjs`, `tests/browser/smoke.py` | 1,000 correct pairs exit 0. A changed multiplier exits 1 at cycle 102, expected 2, actual 4. Editing detaches the old reference. |
| 1.7-integers | checked | `tests/bench/interpreter-correctness.test.mjs` | Integer division truncates and signed Uno overflow is rejected. |
| 1.7-boards | checked | `tests/browser/combined_ce.py` | Inter-controller signals are explicitly unsupported. |
| 1.7-pin | checked | `tests/bench/interpreter-correctness.test.mjs` | Invalid Uno GPIO 99 gives a source location. |
| 1.7-pullup | checked | `tests/bench/interpreter-correctness.test.mjs`, `tests/sil/foundation.test.mjs` | Open inputs read HIGH. Driving LOW overrides the pull-up. |
| 1.7-peripherals | checked | `tests/sil/foundation.test.mjs` | Enabling Serial, Wire or SPI stops SIL with the peripheral name. |
| 1.7-widths | checked | `tests/python/test_hdlstream.py`, `tests/foundation/hdl-cli.test.mjs` | Reject mismatched 12-bit input and 18-bit output at build time. |
| 1.7-assert | checked | `tests/foundation/hdl-cli.test.mjs` | The failing assertion exits 1 and identifies source.sv line 11. |
| 1.7-surface | checked | `tests/bench/interpreter-correctness.test.mjs` | The unsupported surface option exits 2 before opening the firmware. |
| 1.7-ber | checked | `tests/studio/assessment.test.mjs`, `tests/studio/hardware-planning.test.mjs` | Zero observed errors with insufficient evidence cannot pass an arbitrary BER limit. |
| 1.7-units | checked | `tests/python/test_world_view.py` | Timeline labels preserve case-sensitive µs units. |
| 1.7-minus | checked | `tests/browser/studio_coherent.py` | The canvas draws the complete -0.6567 label inside its bounds. |
| 1.7-lc | checked | `tests/browser/circuit_ac_source.py` | Browser LC transient is unsupported and refers the user to ngspice. |
| 2.1 | checked | `tests/python/test_foundation_rf.py` | Nakagami and TDL-C trials replay with identical JSON at one and four processes. |
| 2.2 | checked | `tests/python/test_modem_verification.py`, `tests/pilot/acceptance.py` | 20 seeded passes, a failed 1 dB degradation, JSON and JUnit, 13-line workflow. Local verification covers the command used by the action. |
| 2.3 | checked | `tests/pilot/acceptance.py`, `tests/python/test_recording_alignment.py` | Fourier shift and frequency rotation recovered within 0.02 samples and 5 Hz. SigMF metadata and sample bytes survived. |
| 2.4 | deferred | — | No real SDR, setup record or independent holdout recordings were provided. A simulated capture cannot establish the ±2 dB target. |
| 2.5 | checked | `tests/pilot/acceptance.py` | The CMake modem transmitted and received a million complex samples twice. Both runs matched the independent byte pattern. |
| 2.6 | checked | `tests/pilot/acceptance.py` | Icarus and cocotb identified the stuck-ready fault at cycle 4 with seed 109. |
| 2.7 | checked | `tests/python/test_foundation_rf.py`, `tests/browser/studio_ber_theory.py` | Ideal QPSK agrees with erfc from 0 to 10 dB. The ordinary receiver reports its penalty. |
| 2.8 | deferred | — | A timed first result by newcomers on Linux, macOS and Windows requires three user trials. The Linux install and browser checks below cover only part of this criterion. |

## Installation evidence and limits

`tests/release_install.py` verifies a clean wheel installation, version,
CLI, SDK and loopback service. `tests/python/test_world_report_provenance.py`
checks versions and callback hashes. `tests/browser/studio_offline.py`
loaded the standalone HTML via a literal file URL in Playwright Firefox and Chromium on Linux in
both locales and both viewports. Managed system Chromium denied file URLs with
`ERR_BLOCKED_BY_ADMINISTRATOR`. A memory-backed load cannot prove file URL
support. A fresh virtual environment avoids the source directory import
trap. Automatic resolution of arbitrary conflicting module names remains
unverified.

See [RF calculations](foundation-rf.md) and [client and pilot checks](foundation-clients.md)
for independent references and the limits of these results.
