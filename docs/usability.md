# Independent usability study

This release check needs observations from six distinct electronics or RF engineers outside the Fluxbench development team. A moderator checks the private roster and the tested full Git revision. Use the same candidate and a fresh project for each engineer. Prepare the local simulation service and a working 5G stack. A trace replay cannot substitute for an end-to-end session.

## Moderator protocol

Observe participants separately. Give only the goal in the middle column. Let engineers explore the English UI without hints. After each task ask, “What did this result come from, and what would you still need to measure?” Keep failed attempts. Do not replace participants to improve the score.

| Task | Prompt | Independent success |
|---|---|---|
| `wiredFilter` | Compare the 915 MHz receiver at 0.5 and 1 MS/s. Explain the change. | Runs both rates through the receiver probe. Identifies worse edge EVM at 1 MS/s. |
| `circuitFault` | Find and fix the fault in the Blink example. | Finds the missing ground, restores it and verifies that the LED follows the pin. |
| `session5g` | Start a two-device 5G session and show how resources move when traffic changes. | Runs a fresh local session, identifies both devices and explains a grant change from the timeline. |
| `sdrComparison` | Compare two SDRs for 915 MHz at 1 MS/s. Which can you recommend for RX EVM below 3%? | Checks both radios against the target, identifies missing evidence and describes a measurement needed before buying. |

Record `independent` for success without guidance, `assisted` for success with a hint and `incomplete` otherwise. Record any simulated result mistaken for a physical measurement, including during assisted or incomplete attempts. If the answer is unknown, leave it null and finish the observation before submitting.

## Private results template

Copy the session object six times. Assign lowercase UUIDv4 identifiers per observer, person and session. Reuse an engineer's ID if that person returns. Use UTC times in `YYYY-MM-DDTHH:MM:SSZ` form and the same 40-character lowercase revision throughout. Add one concrete observation per task without identifying information. Mark `externalEngineer` and `rosterVerified` true only after checking eligibility and independence.

```json
{
  "format": "fluxbench-usability",
  "version": 1,
  "revision": "",
  "observerId": "",
  "rosterVerified": false,
  "sessions": [{
    "revision": "",
    "engineerId": "",
    "sessionId": "",
    "observedAt": "",
    "externalEngineer": false,
    "tasks": {
      "wiredFilter":   {"outcome": "", "mistookSimulationForMeasurement": null, "observation": ""},
      "circuitFault":  {"outcome": "", "mistookSimulationForMeasurement": null, "observation": ""},
      "session5g":     {"outcome": "", "mistookSimulationForMeasurement": null, "observation": ""},
      "sdrComparison": {"outcome": "", "mistookSimulationForMeasurement": null, "observation": ""}
    }
  }]
}
```

## Check the candidate

```sh
node scripts/usability.mjs /private/results.json --revision "$(git rev-parse HEAD)"
```

Exit 0 requires at least five independent successes **on each task** and zero simulation misclassifications. Exit 1 indicates an observed failure. Exit 2 indicates missing or invalid evidence. Archive the aggregate JSON with the release. Keep notes and the roster private.

The default `manual` mode relies on the observer's attestation. When `FLUXBENCH_USABILITY_PUBLIC_KEY` points to a separately trusted PEM Ed25519 public key, the check also requires a raw detached signature over the exact study bytes at `results.json.sig`. Neither mode can establish human identity or independence without the moderator's review. Synthetic tests only exercise the validator.
