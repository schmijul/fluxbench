# FluxBench SigMF extension v1.0.0

Optional namespace `fluxbench`; declared with name `fluxbench`, version
`1.0.0`, and `optional: true` in the Global `core:extensions` list.
See the [SigMF specification](https://sigmf.org/).

## Global

No new keys.

## Captures

| Field | Required | Type | Unit | Meaning |
| --- | --- | --- | --- | --- |
| `fluxbench:rx_gain_db` | no | double | dB | Configured receiver gain, not a calibrated measurement. |
| `fluxbench:backend` | no | string | none | Recording backend identifier. |

The nominal center frequency uses `core:frequency`.

## Annotations

No new keys.
