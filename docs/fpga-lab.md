# FPGA RTL and the self-hosted B206mini-i lab

Fluxbench records digital RTL and physical RF results independently. The FIR
example uses a local Verilator process. The portable lab example exercises the
reservation, worker protocol, comparator, recovery and evidence handling with
synthetic capture values. Its `pending` report leaves physical RF acceptance
open until the commissioned B206mini-i is available.

## Public fixtures

The FIR example compares Verilator output with an independent numerical
reference for 256 signed I/Q samples. With Verilator installed, run it from
the repository root. [FIR source](../dist/examples/fir.sv) · [Testbench](../native/fpga/testbench.sv)

```sh
node cli/fluxbench.mjs run dist/examples/fir.fluxbench.json --backend fpga
```

The lab protocol fixture is
`examples/lab/b206mini-i-pending.fluxbench.json`. Its synthetic image is an
identity fixture and is visibly marked as not loadable. The fixture capture,
image manifest, preselected comparator ranges, equipment profile and capture
bytes all live in `examples/lab/`. Run the fixture from the repository root.

```sh
node cli/fluxbench.mjs run examples/lab/b206mini-i-pending.fluxbench.json \
  --backend lab --lab-config examples/lab/lab-config.fixture.json
```

The command writes `report.json` and a synthetic capture under the run
directory it prints. Exit code `2` indicates that physical evidence is
pending. Run the protocol and comparator tests with this command.

```sh
node --test tests/lab/lab-runner.test.mjs
```

That test verifies exact image identity, UHD 4.9-or-newer policy, an exclusive
serial reservation, the commissioned loopback envelope, alignment, sample
loss, gain/EVM limits, interruption recovery, release and a locally
materialized capture artifact. It also exercises old-UHD, wrong-image,
out-of-range attenuation and deliberate measurement failures. All numbers in
this fixture are synthetic and are not publishable measurements.

## Trust boundary

A portable project can name inputs, a test-interface ID and a manifest. It
cannot name a host, executable, arbitrary image path or shell fragment. Those
are controlled by two operator-owned files:

1. The local lab configuration selects an existing SSH alias and fixed worker
   executable.
2. The remote worker configuration inventories one B206mini-i serial, maps
   opaque asset IDs to absolute pre-hashed files, fixes the UHD and capture
   executables, fixes the known recovery image and records the commissioned RF
   envelope.

SSH is started with `BatchMode=yes`, no shell interpolation, and one JSON-line
request on standard input. The worker emits protocol-1 event lines followed by
one result line. A physical result is considered only when both the local
configuration and equipment profile explicitly authorize it. Fixture results
always retain `physicalEvidence: "pending"`.

## Local configuration

An operator configuration passed to `fluxbench run ... --lab-config` can look
like this (use site-specific values; do not commit it):

```json
{
  "enabled": true,
  "sshAlias": "fluxbench-b206-lab",
  "workerCommand": "/usr/local/bin/fluxbench-lab-worker",
  "connectTimeoutSeconds": 10,
  "timeoutMs": 300000,
  "authorizePhysical": true,
  "profilePath": "private/lab/b206mini-i-profile.json"
}
```

`sshAlias` is an alias already constrained in the operator's SSH
configuration. `profilePath` resolves inside the selected Fluxbench workspace.
The profile has the same v1 shape as
`examples/lab/operator-profile.fixture.json`, but a real profile uses the
commissioned serial, approved remote asset ID and RF settings, and sets
`approval.physicalLoopback` to `true` only after bench review.

Example invocation:

```sh
node cli/fluxbench.mjs run experiments/design.fluxbench.json \
  --backend lab --workspace . --out .fluxbench/runs/lab-candidate \
  --lab-config /secure/operator/lab.json
```

Without an enabled local configuration, or when the rig is busy or does not
match, the backend is `unavailable`; it does not silently substitute fixture
data.

## Remote worker configuration

Install `native/lab/worker.mjs` behind the fixed executable path. The wrapper
must preserve standard input/output and forward `HUP`, `TERM` and `INT`. Set
`FLUXBENCH_LAB_WORKER_CONFIG` in the worker service environment or install the
configuration at `/etc/fluxbench/lab-worker.json`.

A reduced configuration skeleton is:

```json
{
  "format": "fluxbench-lab-worker",
  "version": 1,
  "device": {
    "product": "B206mini-i",
    "serial": "SITE_SERIAL",
    "target": "b200",
    "uhdProduct": "B206mini"
  },
  "uhd": { "minimumVersion": "4.9.0" },
  "commands": {
    "configInfo": "/usr/bin/uhd_config_info",
    "findDevices": "/usr/bin/uhd_find_devices",
    "imageLoader": "/usr/bin/uhd_image_loader",
    "capture": "/usr/local/bin/fluxbench-b206-loopback-capture"
  },
  "reservationDirectory": "/run/lock/fluxbench",
  "captureEvidenceDirectory": "/var/lib/fluxbench/captures",
  "maxTimeoutMs": 300000,
  "assets": {
    "candidate-2026-12": {
      "path": "/var/lib/fluxbench/images/candidate.bin",
      "sha256": "64_HEX_DIGITS",
      "target": "b200"
    },
    "known-good": {
      "path": "/var/lib/fluxbench/images/known-good.bin",
      "sha256": "64_HEX_DIGITS",
      "target": "b200"
    }
  },
  "recovery": { "remoteAssetId": "known-good" },
  "commissionedLoopback": {
    "profileId": "site-loopback-v1",
    "interfaceId": "iq-gain-loopback-v1",
    "acceptanceSha256": "64_HEX_DIGITS",
    "attenuationDb": { "min": 39.5, "max": 40.5 },
    "txGainDb": { "min": 0, "max": 0 },
    "rxGainDb": { "min": 14, "max": 16 },
    "centerFrequencyHz": { "min": 914000000, "max": 916000000 },
    "sampleRateHz": { "min": 1000000, "max": 1000000 }
  }
}
```

The model name returned by UHD for this unit is configured separately as
`uhdProduct`; the evidence identity is still the operator-inventoried
`B206mini-i` and exact serial. This avoids treating a different discovered UHD
product as the commissioned device.

## Capture harness contract

The fixed capture executable receives one JSON document on standard input. It
contains the verified device identity and the commissioned test settings. It
must return one JSON document such as:

```json
{
  "deviceBuildId": "design-specific-readable-id",
  "alignment": { "score": 0.997, "offsetSamples": 64 },
  "lostSamples": 0,
  "metrics": { "gainDb": 6.01, "evmPercent": 1.2 },
  "assets": [
    {
      "id": "rx-iq",
      "path": "/var/lib/fluxbench/captures/job.rx.iq",
      "mediaType": "application/octet-stream"
    }
  ]
}
```

Evidence paths must resolve beneath `captureEvidenceDirectory`. The worker
reads and hashes the files itself, limits the combined payload to 2 MiB, and
returns the bytes through the authenticated SSH session. The local runner
checks byte count and SHA-256 again, writes them beneath `lab-capture/` in the
run directory, and declares them in `report.artifacts`. A hash-only or missing
payload cannot pass.

## Reservation, timeout and recovery

The worker creates an atomic per-serial lock directory before probing or
loading. A concurrent request gets `unavailable`. Every accepted job checks the
actual `uhd_config_info` version and `uhd_find_devices` serial/product, hashes
the selected image immediately before loading, and enforces the request timeout
locally as well as in the caller.

On success, error, timeout, cancellation, `HUP`, `TERM`, or `INT`, the worker
loads the fixed known-good recovery image before releasing the serial. Recovery
does not reuse the cancelled signal. If recovery or release fails, the result
is an error and cannot become physical evidence. An uncatchable process or
host failure can leave the lock directory behind; that is deliberately
fail-closed. An operator must verify that no worker is alive, restore the
known-good image and only then remove the specific stale serial lock.

The worker records the requested image SHA-256, a digest of loader output,
actual UHD version, actual serial/product, design build ID when the capture
harness can read one, recovery evidence, alignment, lost samples, measurements
and capture hashes. Acceptance ranges are hashed and commissioned before a
candidate run; a project cannot widen them.

## Commissioning checklist

Before changing physical status from pending:

1. Inventory the exact B206mini-i serial and confirm the UHD-reported product.
2. Install UHD 4.9 or newer and record the actual version.
3. Measure the fixed attenuated TX/RX loopback, including safe power at the RX
   connector, and encode narrow permitted frequency, gain, rate and attenuation
   ranges in the worker configuration.
4. Freeze and hash the acceptance document before candidate runs.
5. Map both candidate and known-good recovery images by SHA-256 and target.
6. Validate the comparator with synthetic captures, then run one known-good
   physical case and one intentional, safe known fault.
7. Archive the report and materialized capture artifacts with publishable rig
   metadata.

Until those steps are performed on real equipment, the portable fixture and
the independently passing local RTL result are the available evidence; neither
is a physical B206mini-i pass.
