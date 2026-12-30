# FluxBot One on a split roller bench

**All numbers in this example are simulated assumptions (V0).** The source is the
hypothetical design in [the coupled project](../examples/fluxbot-one-coupled.json).
No physical component, battery runtime, reset voltage or radio range has been
validated. The older descriptive `fluxbot-one.json` remains unchanged.

Use ngspice on PATH (or set `FLUXBENCH_NGSPICE`) and the Python `world` and
`robotics` extras. From the repository root, run the following comparison.

```sh
PYTHONPATH=python python - <<'PY'
from fluxbench import engine_firmware, shared

for dropout in (0.65, 0.15):
    doc = shared.load("examples/fluxbot-one-coupled.json")
    doc["domains"]["regulator"]["parameters"]["dropout"]["value"] = dropout
    report = shared.run(shared.seal(doc))
    rows = report["results"]
    if any(r["value"] is None for r in rows):
        raise RuntimeError(next(r for r in rows if r["value"] is None))
    reset = next((r["time_ns"] / 1e6 for r in rows
                  if r["domain"] == "supervisor" and r["value"]), None)
    print("Simulated assumptions, dropout V", dropout, "first reset ms", reset)
    for r in rows:
        if r["time_ns"] in (350000000, 351000000, 500000000):
            print(r["time_ns"], r["domain"], r["observable"], r["value"], r["unit"])
PY
PYTHONPATH=python:tests/python python -m unittest -v test_fluxbot
```

The standard command `python -m fluxbench project run examples/fluxbot-one-coupled.json`
writes all observations with units and provenance when the built-ins are registered.
The CLI exits with code 2 and leaves individual observations at `not checked` because they have no
minimum. The tests check the coupled behavior, including the absence of reset in
the control runs.

## What changes at the obstruction

Only the left wheel's brake engages at 350 ms. Its speed falls, reducing motor
back EMF. The simulated winding current rises from 0.302 A at 350 ms to 1.775 A
at 350.6 ms. The pack falls from 3.978 V to 3.549 V by 351 ms. The undersized
regulator needs 0.65 V of headroom to supply the controller. With a 0.15 V
dropout regulator the same sag keeps the rail above 3 V, so there is no reset.
The free wheel keeps turning in that control run.

| Simulated event | 0.2 ms steps | 0.1 ms steps |
|---|---:|---:|
| First heartbeat | 55 ms | 55 ms |
| First nonzero duty | 55.2 ms | 55.1 ms |
| Full duty | 205 ms | 205 ms |
| Left speed below 0.05 m/s after obstruction | 350.2 ms | 350.1 ms |
| Left current above 1 A | 350.4 ms | 350.2 ms |
| Pack below 3.6 V | 350.4 ms | 350.2 ms |
| Controller rail below 3 V | 350.6 ms | 350.3 ms |
| Supervisor asserts reset | 350.8 ms | 350.4 ms |
| Controller disables drive | 351 ms | 350.5 ms |
| Supervisor releases reset, drive still latched off | 351.6 ms | 350.8 ms |
| Absolute chassis speed below 0.01 m/s | 445.4 ms | 445.3 ms |

The largest change in this table is 0.8 / 351.6 = 0.23% of elapsed simulation time.
The tests also compare rising and falling edges for obstructions at 250 ms,
205 ms and power-on. The v4 bus group allows 25,000
scheduled steps per engine. This 500 ms project uses 2,500 steps and 5,000
in the refined run. The blocked joint uses four MuJoCo substeps per interval
to resolve the stiff brake.
All engine steps and the RF sampling interval are halved together. Packet
period, latency and physical constants stay fixed. Outside the electrical group, signal edges hold the previous
interval's value. This contributes a step of delay per edge. Short latencies
measured **from the obstruction** are therefore sensitive to step size. These
are event timestamps from simulation start, unsuitable for specifying
hardware response times.

## Initial sag and sustained obstruction

The v4 solver holds speed and duty during the electrical solve. Both
windings, bridge and battery use the same terminal voltage. Simulated
minimum voltage with 0.65 V dropout at 200, 100, 50 and 20 µs was
3.54908, 3.54945, 3.54965 and 3.55022 V respectively.
Freezing the right motor speed at the pre-jam equilibrium gives no
reset with 0.42, 0.45, 0.50 or 0.54 V dropout and reset with 0.60 or
0.65 V. The fixed-speed experiment isolates the instantaneous sag.

In the 500 ms moving-wheel example the other wheel slows. At full duty
its steady current is 0.8 Vbus / 10.6 A from motor force and drag.
Neglecting tiny slip, the stalled motor takes Vbus / 2 A. Thus Vbus tends
to (4.2 − 0.34 × 0.05) / (1 + 0.34 × (0.5 + 0.8 / 10.6)) ≈ 3.499 V.
At 200 µs steps the 0.54 V and 0.50 V cases cross the 3 V threshold
and reset at 356.8 and 447.6 ms respectively. The 0.50 V case is
within millivolts of the threshold. Neither case meets an unconditional
no-reset requirement. The 0.42 V and 0.45 V controls stay on.

## Assumptions and limits

- Each wheel is a MuJoCo slide joint in tread coordinates with 0.125 kg
  effective mass and 0.8 N s/m drag. The obstruction adds 10,000 N s/m
  damping to the left joint. This approximates a jam with tiny residual slip.
  Mean tread velocity gives forward odometry. The bench omits yaw and contact
  dynamics. When drive is disabled the bridge shorts the windings for braking.
- For each ideal geared DC motor, winding current is
  `(duty * bus - 3 * tread_speed) / 2` in A, clipped at ±2.5 A.
  Each amp produces 3 N through the 0.4/A connection and 7.5 N actuator.
  The averaged bridge draws idle current plus duty times positive currents.
  The physical load precedes the legacy 10 mA shunt quantizer. No regeneration or winding
  inductance is modeled.
- The existing ngspice adapter solves the pack operating point. Open-circuit
  voltage varies linearly with remaining charge (1 mV resolution). Charge is
  integrated exactly in ampere-nanoseconds from decimal inputs. The simulated cell heats adiabatically by `I² R dt / C`,
  with linear resistance dependence on temperature (1 µΩ resolution).
  Empty charge disconnects the pack. The linear regulator supplies the lower
  of nominal voltage and available headroom, bounded below by zero.
- RF World supplies ideal carrier power referenced to one metre. The receiver
  integrates radial travel, scales power by inverse square distance and drops
  frames below sensitivity. The effective range uses this normalized reference.
  A frame every 40 ms has 15 ms latency. This is a threshold packet model with
  no demodulation. Setting the floor to 0.7 mW on an unblocked run causes loss
  as the robot travels. Cutting RF at 350 ms also leaves the last heartbeat
  at 335 ms, so the 45 ms watchdog expires at 380 ms.
- The behavioral controller requires a heartbeat before a 150 ms duty ramp.
  A brownout clears armed state. Both reset and watchdog expiry latch drive
  off until an explicit controller reset. It runs no MCU binary.
