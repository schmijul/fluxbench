# Verify a modem in CI

Install the FluxBench wheel with the `world` extra, then run:

```sh
fluxbench verify examples/verification/bpsk-modem-suite.json --out evidence
```

The example is coherent BPSK at 6 dB mean signal SNR over the ideal virtual-radio
AWGN channel, gated on a one-sided 95% upper BER bound of 0.004. It uses
seeded RF World simulations.
The gate uses [active burst SNR](world-channels.md#active-burst-snr). Exact zeros are idle. Silent packets yield `not checked`. For this
one-symbol/one-bit BPSK case only, Es/N0 = Eb/N0 = the configured SNR.

The manifest selects channel (AWGN, Rayleigh, Rician, Nakagami, TDL-A–E),
SNR, metric (BER or PER), threshold, exact trial budget, minimum trials, packet
bits, seed, and optionally minimum BER compared bits. One named case per
channel or SNR point. No project paths, module names, or code are executed from
the manifest. Invalid or unsupported configurations cannot pass.

A verification succeeds only when the one-sided **upper** confidence bound
meets the target and all requested observations are valid. For coherent
built-in BPSK over AWGN, the bound is conservative binomial Chernoff (exact
at zero errors). For PER the independent observations are packet outcomes.
For other BER cases, including developer callbacks, a conservative empirical
Bernstein bound uses independent packet means, not an independence assumption
about decoded bits within a packet. Callbacks must be deterministic and
stateless between trials. Confidence is per case, not simultaneous across
a suite. The output is software simulation, not hardware validation.

- Exit 0: every check passed.
- Exit 1: a measured error rate violates a requirement (no unverified cases).
- Exit 2: unsupported, malformed, not checked, or insufficient evidence,
  including an upper bound exceeding the target despite a smaller point estimate.

Reports include actual error counts, compared bits, bounds, seeds, tool
versions (FluxBench, Python and NumPy), manifest hash and SHA256 of selected
callback source text (not closures, transitive dependencies or binaries).
Version 1 inputs remain readable. Report v5 identifies `mean_active_signal_power` and records `filterLatencySamples` per case.
For a completed case this gives the common interpolation delay removed before
decoding, in receiver samples. This is 64 for the named TDL profiles and zero
for AWGN. Physical path delays remain in the signal. Incomplete cases have a
null latency. Earlier reports may include unaligned TDL results. The source
scope field is explicit, and unavailable callback source cannot pass CI. JSON and JUnit evidence are written to a fresh output
directory; existing report files are never silently overwritten.

For your own modem, call `verify_modem_suite(suite, transmitter=tx, receiver=rx)`
from a **reviewed developer-owned Python script**. The callbacks accept binary
NumPy bits and complex IQ respectively, and the receiver returns exactly one
binary value per transmitted bit. See [the concrete example](../examples/verification/verify_own_modem.py).
The script, not a received manifest, explicitly supplies trusted callbacks.
This verifier does not dynamically import a file or run arbitrary native code;
run only your own reviewed CI program. Other modulation/propagation settings
need correctly calibrated RF World models and receiver synchronization.

The [13-line checkout workflow](../examples/verification/modem-ci.yml) runs
the [local composite action](../.github/actions/verify-modem/action.yml).
Its `python` input names an interpreter with the package and NumPy installed.
The action uses isolated Python, propagates the verification exit code and
writes JSON and JUnit results to `output` (default `evidence`). Keep checkout
permissions read-only, disable persisted credentials and avoid secrets in
pull-request jobs. See the [pilot tests](foundation-clients.md) for the
simulated 1 dB negative control.

### When a script sits next to a checkout named fluxbench

An uninstalled SDK can be misleading: the adjacent repository directory may
be imported as a namespace package, with `fluxbench.__file__ is None` and
`from fluxbench import World` failing. Verify that the exact Python interpreter
running the script has the wheel installed. For a correctly installed regular
wheel, the actual checkout directory has no top-level `__init__.py` and does
not override the package. This was reproduced using an empty virtual
environment and a real adjacent checkout, then checked using the installed
wheel with and without isolated mode.

Use a dedicated virtual environment and run the installed console command, or
use the virtual environment's interpreter in isolated mode to ignore
`PYTHONPATH` and script-directory imports:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install '/path/to/fluxbench_local-0.9.0.dev2-py3-none-any.whl[world]'
.venv/bin/python -I -c 'from fluxbench import World; print(World)'
.venv/bin/fluxbench verify /path/to/suite.json --out evidence
```

If your own modem script imports adjacent helper modules, install those
helpers as part of your reviewed Python project or use a correctly configured
virtual environment without isolated mode. Do not rename the repository or
edit its Python import paths merely to fix a missing installation.

### Idle leakage and variable envelopes

Use suite version 2 and a positive finite `signal_power` per case for a custom
waveform with multiple nonzero magnitudes. This is expected received power
in mW before random fading. For ideal BPSK at amplitude 0.1 set
`"signal_power": 0.01`, even when the waveform has a long guard interval.
Version 1 suites remain readable. Without this field the gate only infers
power for a constant nonzero envelope (relative roundoff up to 1e-12).
Variable envelopes including almost-silent padding return **not checked**
and exit 2. Completely silent transmissions cannot pass either way.
Report version 5 retains the selected reference in each case configuration.
