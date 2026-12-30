# 1N4148 manual DC trial · 4 January 2027

**No measurements yet.** [Print one A4 sheet](run-sheet.pdf) per attempt.
[Simulated table](../../python/fluxbench/passport/january.json) ·
[Synthetic template](january-synthetic.json) · [Example only](january-example.md)

## Before acquisition

Archive the signed-off protocol and independently timestamp the following
digest and commit **before** collecting any readings. Git times alone cannot
prove acquisition order. Freeze `e02031da46a24cc91af373ab66deb9f3872ea1e0`,
30 December 2026 09:08:49 UTC, January table SHA-256
`0236e840bdaf7571bc0f4232c5a4e51c8d0f24e201024dccdbb4903ec23d1a16`.
The original [24-point freeze](../../python/fluxbench/passport/prediction.json)
at `a027d33` and its [old synthetic output](1N4148.md) are historical only.
Do not use the old CC procedure. The old mock SCPI interface is offline only.

```sh
export PYTHONPATH="$PWD/python:$PWD/tests/python"
sha256sum -c docs/lab/prediction.sha256
python3 -m fluxbench.passport verify
python3 -m unittest test_manual_passport test_passport test_diode
python3 -m fluxbench.passport report docs/lab/january-synthetic.json
```

## Frozen comparison

At each integer temperature from 18 to 28 °C ngspice evaluates the A1
simulated diode at 90%, 100% and 110% of each target. Assume the junction
equals measured room temperature, nominal 27 °C, silicon EG 1.11 eV and
XTI 3. Saturation current follows the ngspice temperature law, thermal
voltage scales with absolute temperature, RS and N are constant. No
self-heating correction. For each of three pairs use I = A − V/Rin.
At 0.6 V and 10 MΩ this removes 60 nA. Putting V before A would include
burden (10 Ω adds 40 mV at 4 mA). Keep the sense clips at the leads.

Use mean corrected current, interpolate **voltage** linearly in log current
between the adjacent knots, then linearly in measured ambient. Every pair
must be within ±10%. No extrapolation. Compare mean observed V before
fitting. **Pass only if every absolute error is at most 40 mV.** This is
a chosen engineering usefulness threshold (4% of a 1 V voltage budget).
Errors cannot cancel. An incomplete or invalid run has no verdict.
The fit uses only alternate points starting at point 1 and reports the
other six separately. It cannot change the decision.

[Vishay 81857 rev 1.6](https://www.vishay.com/docs/81857/1n4148.pdf),
p. 2 Fig. 1 and electrical table, gives about 0.72 V typical and 1.0 V
maximum at 25 °C and 10 mA. Round the roughly 0.28 V gap up to 0.30 V
and assume that magnitude in both directions for planning across this
sweep. This extrapolation is neither a guaranteed bound nor a standard
deviation. No lower limit or distribution is given for these currents.
The previous 50 mV standard uncertainty is withdrawn. A component may
meet its datasheet while the model fails this test. Trust stays V2.

## Protocol amendment · 30 December 2026

After freeze `e02031d` and before any measurement, the allowed supply
protection setting changed from exactly 5 mA to **5–20 mA inclusive** for
supplies with a higher minimum setting. The prediction bytes, SHA-256,
12 targets, 40 mV decision and all reading stop limits remain unchanged.
Use the lowest reliable setting in that range and record it on the sheet
and in each point's `limit_A` in amperes (10 mA = 0.010 A).

## Wiring and limits

Use an isolated CV supply, floating meters and a thermometer. Confirm the
specimen, instrument manuals, ranges, fuses and resistor derating first.
Verify a **12 V maximum including overshoot** and the chosen **5–20 mA limit**
on a dummy load. Reject an unverified setup. Keep a physical disconnect
accessible. Use 1% resistors rated at least 0.25 W at ambient. Meter A
must tolerate at least 13 mA on its fused DC range, meter V at least 12 V
in an open-circuit fault. Check resolution, burden and common grounds.

Output off, discharged and checked at zero, connect + through R and the
positive mA input, A COM to anode, banded cathode to supply negative.
V positive to anode and COM to cathode. Photograph this wiring. Use
10 kΩ through 1 mA inclusive and 1 kΩ above. At 1.1 mA with 10.1 kΩ
and 0.9 V the sum is 12.01 V even before burden. Aim for nominal,
never force the upper tolerance. Start low, adjust **voltage**, never
the current limit. Use I target × R + about 0.6 V as a guide. Disable
and discharge before any resistor or range change. Restart at zero.

### Fault bounds at the highest allowed setting

At 12 V and a 20 mA protection setting, the intact series resistor limits
the current even with a shorted diode. Use the −1% resistance for worst
case. The bounds below are rounded up. Lower limits can only reduce them.

| Nominal R | Minimum R | Short current (12 V / R) | Short resistor power (144 / R) | Maximum diode power (36 / R) |
|---|---:|---:|---:|---:|
| 10 kΩ | 9,900 Ω | 1.213 mA | 14.55 mW | 3.64 mW |
| 1 kΩ | 990 Ω | 12.122 mA | 145.46 mW | 36.37 mW |

An ideal short dissipates zero in the diode. Maximum possible diode
power occurs at a 6 V drop. An open diode can place 12 V on meter V.
The supply settings alone allow 12 V × 20 mA = 240 mW, but the specified
series path draws at most 145.46 mW. These are fault bounds only.
A bypassed resistor, mains or supply transients invalidate them.

## Record all attempts

At stable measured ambient 18–28 °C record UTC start, settle for 2 s
after adjusting, then take three paired readings within 6 s. Switch off
and cool at least 10 s between points, longer until ambient recovery.
Stop immediately at loss of CV, instability, unexpected heating, reversed
polarity, indicated current above 4.41 mA, diode voltage outside 0.2–0.9 V
at the setpoint, power above 4 mW or out-of-band corrected current.
Disconnect and retain aborted logs. Normal limits imply at most 3.969 mW
and about 1.39 K rise using Vishay p. 1's 350 K/W under its specified
lead conditions. Actual mounting can differ. Include heating in setup bounds.

Copy the synthetic JSON structure into a new file. Replace all dummy values,
use origin measurement, specimen and lot, actual UTC start, ambient, input
resistance, supply settings and paired **SI** arrays. Record model, serial,
range, calibration status and certificate in instrument fields. Attach a
relative photo path with #sha256= and 64 lowercase hex digits. Check that
digest manually. Keep thermometer details, timing and original sheet with
the raw file. Enter absolute rectangular half-widths for meter accuracy
(including counts) and setup (contacts, loading, temperature and drift).
Reading uncertainty combines standard error of three pairs with independent
bounds divided by √3 in quadrature, including voltage errors divided by
Rin for current. Review correlations separately.

Run `python3 -m fluxbench.passport report raw.json` (0 passed, 1 failed
for valid January records). Invalid inputs raise an error. Real equipment,
timing attestation and publication of a measured passport remain pending.
