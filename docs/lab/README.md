# 1N4148 forward DC passport · V2

[Simulated prediction](../../python/fluxbench/passport/prediction.json) ·
[Synthetic example](synthetic.json) · [Synthetic comparison and raw data](1N4148.md)

**Physical test pending.** The part remains V2 based on the A1 ngspice
comparison. This dry run exercises the data path. It provides no evidence of
laboratory accuracy. The only template here is for one 1N4148 in forward DC.

## Before touching the bench

Freeze commit `a027d33792b10d2145d649a6d617a900022835cc`, committed
2026-12-29 21:37:07 UTC. The SHA-256 of the UTF-8 prediction (LF including
final newline) is
`c2dfbd49f2211f706a775c3d736030284b14bec947d7f11b9e5ef24673dceaaa`.
Check that the published commit predates acquisition. Retain an independent
copy of its ID and digest before measuring. Do not edit the prediction or
replace the pin for this trial. From the repository root with ngspice available
for the A1 comparison, use

```sh
export PYTHONPATH="$PWD/python:$PWD/tests/python"
git show a027d33792b10d2145d649a6d617a900022835cc:python/fluxbench/passport/prediction.json | sha256sum
sha256sum -c docs/lab/prediction.sha256
python -m fluxbench.passport verify
python -m unittest test_passport test_diode
python -m fluxbench.passport synthetic > /tmp/mock.json
python -m fluxbench.passport analyze /tmp/mock.json
python -m fluxbench.passport report /tmp/mock.json
```

The import pins the original bytes independently of the submitted JSON and
requires the matching digest and a UTC start strictly after the commit and
no later than the current clock. Git commit dates and operator timestamps
are assertions. This cannot authenticate a capture time or prevent a party
rewriting both code and history. Archive the original raw file, photographs,
published freeze and acquisition log with independent timestamps.

The A1 circuit drives D1 with an ideal current source at 27 °C. Its model
is the original simulated fixture in [the A1 test](../../tests/python/test_diode.py).
Each prediction assumes 50 mV standard uncertainty for planning. No coverage
probability is claimed. Use all 24 targets in order, even if the model misses.

## Manual protocol for the planned 4 January 2027 run

1. Confirm the exact specimen's ratings, polarity, meter fuses and supply
   behavior from their manuals. Use an isolated low-voltage DC bench supply
   with reliable constant-current control down to 100 µA. Test its limits
   and turn-on overshoot on a dummy load first. Use a hard voltage ceiling
   of 2.5 V and a maximum current setting of 4.00 mA. If regulation or
   transient protection is uncertain, stop. Keep the physical disconnect
   within reach. No RF, mains, SDR, reverse bias or powered rewiring.
2. With output off, discharge and check zero. Wire supply + through a
   330 Ω 1% ¼ W resistor, then the fused positive mA input of meter A,
   its COM to the anode, banded cathode to supply −. Connect floating
   meter V directly at the diode leads, positive on anode and COM on
   cathode. Use fixed DC ranges accommodating 4.1 mA and 0.9 V. Never
   put the ammeter across the supply. Record ranges, V input resistance,
   A burden and instrument IDs. Confirm no shared COM or USB earth path
   bypasses a meter. Photograph connections and markings.
3. At 27 ± 1 °C ambient, record UTC start before energizing. For each
   frozen target, set the current limit with output off and voltage
   compliance at 2.5 V. Enable, confirm CC operation and wait 2 s.
   Record three closely paired A and V readings over at most 1 s, then
   switch off. Allow at least 10 s cooling and wait for ambient recovery.
   Repeat the entire run separately if drift suggests self-heating.
   Record ambient and the estimated thermal contribution to uncertainty.
   Keep the same timing and do not warm the body with fingers.
4. Immediately disable and physically disconnect for loss of regulation,
   unstable readings, timeout, heating, wrong sign, diode voltage outside
   0.2–0.9 V, indicated current above 4.1 mA, diode power above 3.7 mW,
   or corrected current more than 2% off target. Preserve aborted logs.
   At the indicated limits the diode dissipates at most 3.69 mW and
   the resistor under 6 mW. The series resistor alone cannot guarantee
   the current limit. The current meter burden can exhaust compliance,
   especially at high current. Never increase either ceiling to compensate.

### Connection error

The specified ammeter includes meter V's input current. Subtract V/Rin
from every pair. At 0.6 V and 10 MΩ, the extra 60 nA biases a 100 µA
reading by +0.06%. Moving V upstream of A instead includes A's burden
and contact drops. For example, 10 Ω extra at 4 mA adds 40 mV to the
voltage reading. Even 0.5 Ω of shared wire adds 2 mV. Clip directly to
the diode and bound residual contact, thermal and loading errors.
A changed topology requires a different protocol.

## Import template and interpretation

Copy the **structure** of [synthetic.json](synthetic.json) into a new UTF-8
JSON file. Replace all example data. Supply `origin` = `measurement`,
sample/lot ID, `started_utc` in YYYY-MM-DDTHH:MM:SSZ, measured ambient,
actual timing, setup string as shown, input resistance in ohms and
`photo` as a relative path followed by `#sha256=` and 64 lowercase hex
digits. Include the photo alongside the record and check its hash manually.
For each instrument record model, serial, range and settings in `id`,
calibration status, date and certificate reference in `calibration`.
Use the frozen target order. Arrays contain uncorrected paired SI readings.
Preserve separate logs for excursions and failed attempts.

Give conservative absolute rectangular half-widths in A and V over the
sweep. Use meter accuracy including counts and resolution, and separate
setup bounds including input resistance tolerance, drift and contacts.
The example bounds and simulated clock are assumptions. The standard
uncertainty of a mean combines sample standard deviation divided by √3
with each independent bound divided by √3 in quadrature. Current uses
paired corrected samples and propagates V bounds through 1/Rin. Correlated
systematics and junction temperature need independent review.

Run `python -m fluxbench.passport report path/to/raw.json` or call
`fluxbench.passport.analyze(run)`. A1 errors use frozen targets, so they
include residual setpoint mismatch. Fit only the 18 preassigned training
points by least squares on V = slope × ln(1 + I/IS) + RS × I at corrected
current, retaining A1 IS and RS. Report RMS error on the six untouched
points. The fitted curve is exploratory. Call `evaluate(result, current_A,
temperature_C)` for the recorded ambient and corrected current span.
Extrapolation returns a warning, V0 and no voltage.

The SCPI sequence uses mock PyVISA-style resources and simulated waits.
No VISA driver is loaded. Hardware-specific command support, actual
settling, independent interlocks, shutdown, real acquisition, calibration,
public timing evidence and publication of a real passport remain unverified
and require the operator. No hardware session or external publication is
performed by these commands.
