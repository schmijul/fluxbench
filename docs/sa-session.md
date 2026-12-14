# Two-device 5G Standalone sessions

Open **Tools → Wireless PHY → Waveform → 5G session**. The first option is a synthetic scheduling rehearsal. Choose **Run session** to inspect the two devices, eight traffic windows and a HARQ recovery. Open **Protocol events and grants** for the session timeline, PRB assignments, MCS and ACK history. Use **Save trace** and **Open session trace** to rerun the consistency checks offline.

The rehearsal generates illustrative traffic and connection events. It does not execute the 5G stack. A replayed file can demonstrate internal consistency only. Even a file that declares itself to be an OAI run cannot satisfy the release job.

## Live software trials

**Full stack · local OAI** starts three cold runs on a separately provisioned Linux host. The Node runner manages an isolated OpenAirInterface deployment with RFsimulator, two registered virtual UEs and one unknown test subscriber. It uses no SDR. The operator must supply images, private test provisioning, isolated networking and the version-specific telemetry hooks below. An unmodified upstream Compose installation does not provide these hooks. This integration has not been qualified against live OAI images.

1. Choose compatible builds of [OAI RFsimulator and CN5G](https://github.com/OPENAIRINTERFACE/openairinterface5g/blob/develop/ci-scripts/yaml_files/5g_rfsimulator/README.md) with the [n78 reference cell](https://github.com/OPENAIRINTERFACE/openairinterface5g/blob/develop/ci-scripts/conf_files/gnb.sa.band78.106prb.rfsim.yaml). Review the software and redistribution licenses for each selected revision. Use the [multiple UE setup](https://github.com/OPENAIRINTERFACE/openairinterface5g/blob/develop/doc/NR_SA_Tutorial_OAI_multi_UE.md) with two distinct test identities and a third identity absent from the private core. Use one layer, TDD, 30 kHz spacing, 106 PRBs and a 40 MHz carrier.
2. On the dedicated Linux runtime provide Docker Compose v2, the local Docker socket and the TUN device. Preload every image by immutable SHA-256 digest. Verify host CPU, memory, node versions and lifecycle recovery before a release run. The controller never builds or pulls images. It always starts a unique Compose project and requests removal of its containers and volumes on exit.
3. Prepare an operator-owned, self-contained Compose JSON file. Use the exact service names below. Include health checks and explicit internal bridge networks. Never expose ports or connect to a real radio. Restrict mounts to read-only absolute configuration files and per-project volumes. Preserve only required virtual TUN and scheduling capabilities. Privileged services are rejected. The upstream example needs adaptation to these constraints.
4. Save the private configuration outside the application. The archive directory must exist and be writable. Hash the exact bytes of the reviewed Compose JSON. Keep the manifest, configuration, libraries and archives accessible only to users trusted to operate this runtime. Access to Docker is a high-trust permission. Use a dedicated machine or VM.

```json
{
  "format": "fluxbench.sa.config.v1",
  "composeFile": "/srv/fluxbench/isolated-oai.json",
  "composeSha256": "<64 lowercase hexadecimal characters>",
  "archiveRoot": "/srv/fluxbench/session-evidence"
}
```

Run the host check and the mandatory live gate from the source directory.

```sh
export FLUXBENCH_OAI_CONFIG=/srv/fluxbench/sa.json
node scripts/sa-session.mjs --check
node scripts/sa-session.mjs --out /tmp/fluxbench-sa-report.json
```

Use a new report path. Exit code 0 requires three successful cold starts with fresh endpoint digests. Code 1 indicates a failed trial. Code 2 indicates unavailable prerequisites or an invocation error. The host check covers runtime prerequisites and local image availability. It does not prove interoperability. The operator archive contains one trace per successful cycle, plus an aggregate report with topology, image and trace digests after all checks pass. Preserve the actual traces. A digest alone cannot authenticate the deployment.

To run through the UI, start Fluxbench Local from the same configured environment, select the local OAI scenario and choose **Run session**. Opening a saved project never starts a session automatically. The CLI, UI and Python SDK use the same runner. The equivalent SDK call is `run_5g_session(url="http://127.0.0.1:4174")`. The local job accepts exactly `{"engine":"5g-sa","input":{"scenario":"n78-two-ue"}}`. Paths and executable names cannot come from project data.

## Runtime contract

- Core and data endpoints are `mysql`, `oai-amf`, `oai-smf`, `oai-upf` and `oai-ext-dn`. The data network endpoint uses 192.168.72.135. Require Python 3 on both ends of a transfer.
- Radio services are `oai-gnb`, `oai-nr-ue`, `oai-nr-ue2` and `oai-nr-ue3`. Explicitly include `--rfsim` in each service's `USE_ADDITIONAL_OPTIONS`. Configure one isolated PDU address per UE under 12.1.1.0/24 on `oaitun_ue1`. Require iproute2 with JSON output. Configure the UE health checks for process readiness even on the deliberately unregistered UE.
- The tenth service is `fluxbench-observer`. It must observe actual protocol transitions and scheduler decisions in the selected OAI build. It receives a unique `FLUXBENCH_RUN_ID`. Run the collector from startup. The controller invokes `/opt/observer/control arm FIRST_SLOT` after both sessions are active and `/opt/observer/control finish` after final release.
- The observer emits a line starting with `FB5G ` followed by JSON with `runId`, `type` and the fields below. Do not write real subscriber identities or keys to this stream. Invalid records abort the trial.

| Type | Payload |
| --- | --- |
| cell | The `profile` observed by the instrumentation must be `n78-40MHz-30kHz-106PRB-TDD-1L`. This is the first record. |
| armed | `firstSlot` acknowledges measurement arming before that slot arrives. |
| clock | `slot` is an unwrapped monotonic absolute slot. Emit at least every 100 slots, including idle time. |
| event | `value` contains `slot`, `ue` and `kind`. A PDU event also contains integer `rnti` and IPv4 `ip`. |
| grant | `value` is the ten-element array below. Emit one record per data attempt after correlating actual ACK or CRC feedback. |
| impairment | `value` contains integral `start` inclusive and `end` exclusive in slots relative to FIRST_SLOT. Report the single controlled channel loss, lasting at most one second. |
| end | `rows` is the final count of grant records. Emit after all feedback is settled. |

The expected event order for A and B is **sync → sib1 → random-access → rrc → authentication → security → registered → pdu-session → release**, followed by the same sequence on reconnect. Subscriber X must yield **registration-rejected**. A PDU event without matching protocol observations is insufficient.

Grant fields are `[absoluteSlot, rnti, direction, firstPrb, count, mcs, harqPid, round, transportBlockBytes, ack]`. Direction is UL or DL. Use the scheduled air slot, including UL scheduling offsets, and absolute PRBs on the common active bandwidth part. Correlate actual payload and HARQ feedback, exclude control and padding-only traffic and report acknowledged transport blocks separately from application bytes. Use the single-layer, nonoverlapping PRB profile. The controller verifies ownership, idle periods, contention, retransmission history, bounded loss and throughput.

Every UL and DL sequence uses four 20,000-slot windows, first A, then both, then B, then idle. The built-in endpoint probe sends 128 indexed 1,000-byte UDP datagrams per active UE and period. Both endpoints hash the ordered payload independently. Traffic must drain within its interval. The transfer fails on missing data, duplicate indices or mismatched hashes. This is a fixed workload, not a maximum throughput benchmark. Three runs share a 1,180-second deadline. A hard host failure can interrupt teardown. Check for remaining dedicated session resources before retrying.

## Reference observer and integration hooks

The [observer](../native/sa/observer.py) consumes build-specific OAI observations, parses the [gNB downlink](https://github.com/OPENAIRINTERFACE/openairinterface5g/blob/develop/openair2/LAYER2/NR_MAC_gNB/gNB_scheduler_dlsch.c) and [uplink](https://github.com/OPENAIRINTERFACE/openairinterface5g/blob/develop/openair2/LAYER2/NR_MAC_gNB/gNB_scheduler_ulsch.c) scheduling lines, checks the air frame and slot modulo the 1,024-frame SFN cycle and joins CRC or ACK results by slot, direction, RNTI and HARQ process. Unsupported formats or missing feedback stop the trial. A new upstream release may need a new parser.

Build the observer on the provisioning host using a reviewed and digest-pinned Python base. Store the resulting immutable registry digest in the operator topology.

```sh
docker build --build-arg PYTHON_BASE="$PINNED_PYTHON_IMAGE" -t fluxbench-observer:local native/sa
```

Mount a fresh, per-project named volume at `/trace` in the observer and the trusted instrumentation. The runner injects `FLUXBENCH_RUN_ID` in every service. The observer publishes `arm.json` and `finish.json` there and tails `events.jsonl`. A single instrumentation writer must append one newline-terminated JSON object per event, including the current `runId`. The control files are requests. Only observed events count as evidence. The following adapter hooks belong to the selected OAI images and are **not provided by stock images**.

- Read the configured cell and emit `type=cell` and `profile`, followed by `type=clock` records with an absolute `slot`. Correlate actual radio, RRC and NAS observations to produce `type=event` with top-level `ue`, `slot`, `kind`, and the session IP and RNTI where applicable.
- On `arm.json`, validate the test clock, duration and identity, arm the channel impairment, and emit `type=armed` and `firstSlot`. Apply bounded loss to one active data attempt in RFsimulator and record actual absolute `start` and `end` slots as `type=loss`.
- For user data in the armed interval, emit a `grant` with absolute `slot` and its raw scheduler `line`. Emit a matching `feedback` with `slot` of the original air allocation, integer `rnti`, `direction`, `pid` and boolean `ack`. Use the actual PUSCH air slot when extracting an uplink grant. A diagnostic allocation alone cannot establish successful delivery.
- On `finish.json`, drain pending acknowledgements and send `type=end` with the total number of recorded grant `rows`. Leave the observer running until Compose teardown.

Until these image-specific hooks and the complete deployment pass an actual trial, 5G software acceptance remains open.

## Regression tests

```sh
node --test tests/sa/*.test.mjs
python3 -B tests/sa/observer.py
python tests/browser/sa_session.py --browser chromium
python tests/browser/sa_session.py --browser firefox
python tests/browser/sa_session.py --offline Fluxbench.html --browser chromium
python tests/browser/sa_session.py --offline Fluxbench.html --browser firefox
```

These tests verify a deterministic rehearsal, the trace validator, rejection of missing runtime prerequisites, offline review and navigation. The offline checks disable networking and exercise the Fluxbench Local guard. Where a managed browser prohibits file URLs, add `--in-memory` for a diagnostic run with the same HTML served from memory. Record that result separately from a file URL test. The live gate remains separate.
