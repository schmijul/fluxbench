# Foundation run 1

Branch `feature/foundation` starts at `0416dd3`, the tip of
`feature/company-pilot-correctness` at checkout. The owner's independent
findings refer to the earlier `341210b`. The base already included the
explicit user namespace, sized FIR and clock expressions, and new RF
defaults. This run tested those changes, completed isolation, and addressed
compatibility and verification failures that remained.

## Acceptance

Use the environment below for each command. Commit IDs identify the changes
or evidence. Run the commands on the branch tip.

| Task | Status | Commits | Reproduction |
|---|---|---|---|
| F-01 | done | `0416dd3`, `ed6da0e`, `669db77` | `CI=true node --test tests/foundation/sandbox.test.mjs` |
| F-02 | done | `0416dd3`, `efee9b3` | `CI=true node --test tests/fpga/*.test.mjs tests/verification.test.mjs` and `CI=true node --test tests/foundation/fir.test.mjs` |
| F-03 | done | `0416dd3`, `6d962f0` | `node --test tests/foundation/ci.test.mjs` |
| F-04 | done | `0416dd3`, `b1af2d1`, `eb21c13` | `python3 tests/python/test_world_foundation.py -v` and `python3 -m unittest discover -s tests/python -p 'test_snr*.py' -v` |
| F-05 | done | `0416dd3`, `b1af2d1` | `PYTHONPATH=python:tests/python python3 -m unittest -v test_world_foundation test_world_bandlimited_delay` |
| F-06 | done | `828fad1` | `CI=true python3 tests/python/test_hdlstream.py -v` |
| F-07 | done | `7018539`, `c6d1e12`, `06bd055` | `FLUXBENCH_RUN_SIL_INTEGRATION=1 node --test tests/sil/*.test.mjs` and `PYTHONPATH=python:tests/python python3 -m unittest -v test_foundation_clients test_world_pipe test_modem_verification test_world_report_provenance` |
| F-08 | done | `915d023`, `b401add`, `06bd055`, `c6d1e12`, `cfd2dc9`, `d7b828a`, `4924eef`, `06fdc24`, `923e4e7` | `node --test tests/foundation/review.test.mjs` checks the [ledger](foundation-review.md). `bash scripts/check-foundation.sh /usr/bin/chromium` runs its evidence. |

F-08 requires a disposition for every phase 0–2 item. Three items remain
deferred and receive no pass credit. License and release approval (0.1) and
physical SDR validation (2.4) are **blocked**. The ten-minute onboarding
target across three operating systems (2.8) is **not verified**. Run 1
does not establish the wider company pilot or Gate 0.

## Local reproduction

Use a clean checkout and a non-root Linux user with working user namespaces.
The local reference host ran Node 24, Python 3.12, bubblewrap 0.12, Verilator
5.032, ngspice 44.2, openEMS 0.0.35, Arduino CLI 1.3.1, GNU Make, GCC 14,
CMake, Icarus Verilog and Chromium. Install bubblewrap, prlimit, Python 3,
awk, Perl, Make, the C++ compiler and Verilator in standard system paths
visible to the sandbox. Place the other tools on PATH. The complete local
run also enables both optional openEMS tests. Set `FLUXBENCH_OPENEMS`
or `FLUXBENCH_NGSPICE` to absolute executable paths if needed.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix native/sil
arduino-cli core update-index
arduino-cli core install arduino:avr@1.8.6
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install setuptools wheel numpy onnx onnxruntime cocotb==2.0.1 -r tests/browser/requirements.txt
python3 -m playwright install chromium firefox
bash scripts/check-foundation.sh /usr/bin/chromium
```

To use Playwright's own Chromium for every browser check, omit the
executable argument. The offline checks use Playwright's two browsers even
when a local executable is provided for HTTP testing.

The runner sets `CI=true`, `FLUXBENCH_TEST_NATIVE=1` and
`FLUXBENCH_RUN_SIL_INTEGRATION=1`, then runs `node --test` and
`python3 -m unittest discover -s tests/python`. It rejects skips in those
suites. It also runs the four pilot checks, electronics preflight, Chromium
flows and a clean local bundle install with offline Firefox and Chromium runs.
The install test closes the service through its stdin pipe using
`--exit-on-stdin-end` so Windows launchers cannot leave Node holding the
temporary working directory open. The bundle step requires a clean tracked tree. It publishes nothing.

## Evidence and limits

- **Sandbox and HDL.** Both self-tests passed as uid 1000 in a fresh Ubuntu
  Base 24.04.4 userspace with bubblewrap 0.9.0 and Python linked through
  `/etc/alternatives`. The kernel was the Linux host's. This does not test
  every Ubuntu AppArmor policy. [Ubuntu setup](ubuntu.md#native-hdl-and-firmware) describes the additional permission on GitHub runners. The 46 FPGA and verification tests ran
  with no skips on 5.032. A separate signed full-scale step checks the
  333,333 ps clock interval. Targeted runs also passed with 5.020.
  The CI negative controls remove each required tool in turn and require
  exit 1. These are local results. Hosted runner results are separate.
- **Simulated RF.** Replaying the same seed against `341210b` and this
  branch gave 30.000997 → 10.000997 dB after a quiet first burst,
  20.000997 → 10.000997 dB after a gapped start, and −10.200353 →
  +0.000078 dB gain at 0.4 fs for a half-sample delay. World v4 estimates active power for non-unit payloads. New nonzero tap delays add
  64 samples of filter latency. Packet sweeps compensate that latency.
  Direct streams retain it. World v4 reads v1/v2/v3 files with their previous
  defaults. See [RF evidence](foundation-rf.md) and [format changes](../CHANGELOG.md).
- **Simulated firmware.** The original Uno compiler path refused every
  build. A new ATmega328P sketch disables interrupts and places eight NOPs
  between SBI and CBI. The port edges are ten cycles apart, 625 ns at
  16 MHz, matching the instruction timing. The floating pull-up changed
  from LOW to HIGH. External LOW wins. Serial, Wire and SPI now report
  unsupported. Both host languages completed the handshake and the
  wrong-pin fixture failed at FP0.1 as expected. The first Chromium Uno
  run did not expose the example button. A separate rerun passed at both
  widths. The cause of the initial failure was not established.
- **C++ and modem.** See the [independent client examples](foundation-clients.md)
  for analytic BFSK, a simulated quadrature echo, repeatable million-pair
  transfers, the 1 dB negative control and RF-to-HDL backpressure.
  The [phase ledger](foundation-review.md) records detailed checks, platform
  limits and reasons for deferral. No physical measurements were used.

## F-04 follow-up acceptance at eb21c13

Simulated results from the SNR tests above. The baseline uses the same tests
against `80fcce2`. No physical radio was involved.

| Check | Baseline | Corrected |
| --- | ---: | ---: |
| Rayleigh and Rician noise after a quiet start, dBm | −29.997 | −9.997 |
| Same noise after 90% idle, dBm | −19.997 | −9.997 |
| AWGN SNR at amplitude 0.1, dB | −10.002 | 9.998 |
| 3 dB sweep with 768 idle samples after 256 active, dB | 9.030 | 3.010 |
| Same sweep with interleaved zeros, dB | 9.018 | 2.997 |
| Padded modem BER over 640,000 bits | 0.00003281 | 0.02291875 |
| Padded modem upper 95% bound against 0.004 | 0.00349652 (pass) | 0.02687409 (fail) |

The unpadded control yielded 3.010 dB and BER 0.02291875 on both revisions.
Coherent BPSK theory predicts 0.02287841. The gate uses the bundled threshold
with trusted callbacks and 2,500 independent packets to resolve the bound.
See [reference semantics and migration](world-channels.md#active-burst-snr).

## Run 2 — Shared project core

Branch `feature/shared-core` starts at main `342badf`, fast-forwarded on
the feature branch to `071c0dd` for the prerequisite Foundation work.
The [two-page design](shared-core-design.md) is commit `9d336d7`, preceding
the format. See the [usage and limits](shared-core.md).

Run the Python checks from the repository root with NumPy and ngspice
available. Set `PYTHONPATH=python:tests/python` for the individual tests.

| Task | Status | Commit | Check |
| --- | --- | --- | --- |
| SNR follow-up | done | `306a374`, `01e407e` | `python3 tests/python/test_snr_gate.py -v` |
| F-20 | done | `01e407e` | `python3 -m unittest test_shared_core -k f20` |
| F-21 | done | `01e407e` | `python3 -m unittest test_shared_core -k f21` |
| F-22 | done | `01e407e` | `python3 -m unittest test_shared_core -k f22` |
| F-23 | done | `9d336d7`, `01e407e` | `python3 -m unittest test_shared_core -k f23` verifies the documented rejection of native FMUs |
| F-24 | done | `01e407e` | `python3 -m unittest test_shared_core -k f24` |
| F-25 | partial | `01e407e` | `python3 -m unittest test_shared_core -k f25`, `node --test tests/jobs/local.test.mjs`, `python3 tests/browser/shared_core.py --browser chromium` and repeat with `firefox` |

Simulation at 3 dB with 256 active BPSK symbols followed by 768 samples at
1e-9 or 1e-3 previously passed with BER 0.00003281. Both now return not
checked without reference power, and fail with BER 0.02291875 given
0.01 mW. The analytic value is 0.02287841.

The simulated FluxBot control uses two clock pairs (1 and 0.75 ms, then
1.3 and 1.7 ms). Every repeated report for a fixed pair is byte-identical.
Ohm's law predicts 4.08 and 3.15 V. Squared complex amplitude predicts 0.25
and 0.0025 mW. Each interval is checked against those references. The example
fails its requirements by design. Firmware and mechanics are descriptive,
and no measured performance or physical feedback is claimed. Imported
documents are preserved for their own engines. UI parity covers the shared
project menu. See [operation gaps](operation-gaps.md). Full editor parity remains
unverified.

### Shared core follow-up to 06a78d9

The following evidence supersedes the original import and connection limits.
Use a checkout with Node, NumPy and ngspice. Run
`PYTHONPATH=python:tests/python python3 -m unittest -v test_project_engines test_shared_core`.
All values below are simulated.

| Task | Status | Commit | Evidence in test_project_engines |
| --- | --- | --- | --- |
| F-20 | done | `1fde9e5` | test_converted_inputs, test_workbench_free_space_against_friis, test_imported_filter_does_not_invent_ac_drive |
| F-21 | done | `1fde9e5` | test_transient_snapshot_against_continuous_ngspice, test_capacitor_state_changes_with_new_drive, test_world_waveform_snapshot_and_direct_reference |
| F-22 | done | `1fde9e5` | test_driven_link, test_failed_driver_cannot_leave_link_passing |
| F-24 | done | `1fde9e5` | test_nonideal_receivers_are_reported_in_digital_units, test_converted_inputs |
| F-25 | partial | `1fde9e5` | test_parity_inventory, test_inventory_tracks_studio_pages_and_workbench_controls. See [remaining operations](operation-gaps.md). |

The [example](shared-core.md#shared-v2-and-result-v2) uses one held voltage
to drive RF amplitude. The 2 ms capacitor voltage is 1.729329 V. A separate
continuous ngspice deck agrees within 1 µV at all three boundaries. Direct
RF World and restored adapter I/Q match sample for sample. The converted
divider yields 2.5 V without a pass verdict. No firmware or robot execution
is inferred. Fixed control IDs and Studio tool names are checked automatically.
Dynamically generated operations still require a manual inventory review.

## Graph run after the shared core

See the [integration checks and limitations](graph-run.md) and
[per-node state](graph-state.json) for the work based on `45923cc`.
The historical run results above refer to their respective commits.
[Headless operation coverage](operation-gaps.md) remains partial.
