# Verification suites

A verification suite runs several Fluxbench projects and compares each run with
an expected result. The example [preflight suite](../examples/verification/preflight.fluxbench-suite.json)
contains an FPGA FIR reference case, successful Python and C++ GPIO handshake
cases, and a wrong-pin case that is expected to fail.

Run the example from the repository root.

```sh
node cli/fluxbench.mjs verify examples/verification/preflight.fluxbench-suite.json
```

The optional `--workspace DIR` sets the root used to resolve project and input
paths. Project paths in the suite are relative to that workspace. Use
`--out DIR` to choose a new or empty output directory.

```sh
node cli/fluxbench.mjs verify examples/verification/preflight.fluxbench-suite.json --out "$(mktemp -d)"
```

FPGA cases require Verilator, GNU Make and a C++ compiler. The Uno
software-in-the-loop (SIL) cases require Arduino CLI, the pinned AVR core and
avr8js. The bundled GPIO hosts also use Python and a C++ compiler. A missing
required tool is reported as an error. [Install the Uno toolchain](gpio-sil.md)

The output directory contains `index.html`, `report.json`, and `junit.xml`,
along with `cases/{id}/report.json` and `cases/{id}/trace.json` for each case.
Exit code `0` means all expectations matched, `1` means one or more results did
not match, and `2` means an error occurred or required tooling was unavailable.
GitHub Actions runs the example and publishes these files as the
`electronics-preflight` artifact. Extract it and open `index.html`.

![Report from a real Fluxbench preflight showing four cases and the expected wrong-pin failure](screenshots/electronics-preflight.png)

To write a suite, copy the example and choose a unique lowercase `id` for each
case. A case names the project file, the `fpga` or `sil` backend, and its
expected run status. A passing case can require a named `checkId`. A deliberate
failure must match the first failing `checkId` and, when specified, its
`signal`. This detects failures at unexpected checks and treats setup errors as
errors even for deliberate negative cases. Use `"status": "completed"` to check
that a custom FPGA block compiles and simulates when the project has no numerical
reference.

Run trusted suites and projects. The SIL backend compiles firmware and executes
the selected local host program. Physical hardware acceptance uses the
commissioned lab runner. [B206mini-i acceptance](fpga-lab.md)
