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
`examples/lab/b206mini-i-pending.fluxbench.json`. Its synthetic image contains
fixture identity data. The fixture capture,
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
out-of-range attenuation and deliberate measurement failures. All values in
this fixture are synthetic.

## Trust boundary

A portable project can name inputs, a test-interface ID and a manifest. Two
operator-owned files control how it runs on the lab host.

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

Pass the operator configuration to `fluxbench run` with `--lab-config`. Store
the site-specific values in a private file.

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

Use the configuration to run a selected experiment.

```sh
node cli/fluxbench.mjs run experiments/design.fluxbench.json \
  --backend lab --workspace . --out .fluxbench/runs/lab-candidate \
  --lab-config /secure/operator/lab.json
```

The backend reports `unavailable` when the local configuration is disabled or
when the rig is busy or mismatched.

## Remote worker configuration

Install `native/lab/worker.mjs` behind the fixed executable path. The wrapper
must preserve standard input/output and forward `HUP`, `TERM` and `INT`. Set
`FLUXBENCH_LAB_WORKER_CONFIG` in the worker service environment or install the
configuration at `/etc/fluxbench/lab-worker.json`.

The worker configuration has the following structure.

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

Set `uhdProduct` to the product name UHD returns for the commissioned unit.
The worker checks it alongside the serial and records the operator-inventoried
`B206mini-i` identity in the evidence.

## Capture harness contract

The fixed capture executable receives one JSON document on standard input. It
contains the verified device identity and the commissioned test settings. The
executable returns one JSON document with this structure.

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

Once the candidate loader starts, the worker restores the known-good recovery
image before releasing the serial. This covers success, error, timeout,
cancellation, `HUP`, `TERM`, and `INT`. On POSIX, the worker signals the command
process group before starting recovery. A recovery or release failure produces
an error. A forced kill or host failure can leave the lock in place. Before
removing a stale serial lock, verify the worker has exited and restore the
known-good image.

The worker records the requested image SHA-256, a digest of loader output,
actual UHD version, actual serial/product, design build ID when the capture
harness can read one, recovery evidence, alignment, lost samples, measurements
and capture hashes. It enforces the acceptance ranges commissioned and hashed
before the candidate run.

## Commissioning checklist

Complete the following checks on the physical bench.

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

Physical B206mini-i evidence remains pending until these checks pass on the
commissioned equipment.
