# Fluxbench Local jobs

Start the local service with `npm start` and open its printed address. The browser app and Python client use the same local-only API. The downloadable single HTML file never contacts it. On Linux, configure trusted executables in the service environment. A project can supply data only.

| Engine | Purpose | Time budget |
| --- | --- | --- |
| `network` | Studio RF sweep, built in | 30 s |
| `ngspice` | Validated schematic and analysis settings, using ngspice or FLUXBENCH_NGSPICE | 120 s |
| `openems` | Board field solver, requires the local adapter and openEMS | 20 min |
| `5g-sa` | Preconfigured isolated full-stack simulator | 20 min |

Check `GET /api/v1/capabilities` for availability on this machine. A capability check does not qualify a simulation result.

```python
from fluxbench import capabilities, run_job

print(capabilities())
points = run_job("network", {}, on_progress=lambda s: print(s["status"]))
print(len(points))
```

Submit an engine and input object as JSON to `POST /api/v1/jobs`. A network sweep uses the following body.

```json
{"engine":"network","input":{}}
```

HTTP 202 returns an ID. Poll `GET /api/v1/jobs/{id}` until the status changes from queued or running to succeeded, failed or cancelled. Progress is a fraction. The service reports start and finish for solvers without intermediate progress. Success includes the result and an artifact descriptor. Download the exact JSON bytes at `GET /api/v1/jobs/{id}/result` and compare the SHA-256 digest and byte count. Digests detect changes and do not authenticate the physical origin of data.

Use `DELETE /api/v1/jobs/{id}` to request cancellation and poll for the terminal state. An interrupted Python client requests cancellation too. Linux jobs run in private temporary directories with their own process groups. The service accepts one active job and four waiting requests. A full queue returns HTTP 429. Inputs are limited to 4 MiB and outputs to 8 MiB. Keep a local copy of results. The service retains the last 24 results in memory for up to 15 minutes within a 32 MiB result budget. Stopping the service clears that history.
