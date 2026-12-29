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
        if r["time_ns"] in (350000000, 356000000, 500000000):
            print(r["time_ns"], r["domain"], r["observable"], r["value"], r["unit"])
PY
PYTHONPATH=python:tests/python python -m unittest -v test_fluxbot
```

The standard command `python -m fluxbench project run examples/fluxbot-one-coupled.json`
writes all observations with units and provenance when the built-ins are registered.
The report leaves individual observations at `not checked` because they have no
minimum. The tests check the coupled behavior, including the absence of reset in
the control runs.

## What changes at the obstruction

Only the left wheel's brake engages at 350 ms. Its speed falls, reducing motor
back EMF. The simulated winding current rises from 0.301 A at 350 ms to 1.969 A
at 352 ms. The pack falls from 3.979 V to 3.404 V by 356 ms. The undersized
regulator needs 0.65 V of headroom to supply the controller. With a 0.15 V
dropout regulator the same sag keeps the rail above 3 V, so there is no reset.
The free wheel keeps turning in that control run.

| Simulated event | 1 ms steps | 0.5 ms steps |
|---|---:|---:|
| First heartbeat | 55 ms | 55 ms |
| First nonzero duty | 56 ms | 55.5 ms |
| Full duty | 205 ms | 205 ms |
| Left speed below 0.05 m/s after obstruction | 351 ms | 350.5 ms |
| Left current above 1 A | 352 ms | 351 ms |
| Pack below 3.6 V | 354 ms | 352 ms |
| Controller rail below 3 V | 355 ms | 352.5 ms |
| Supervisor asserts reset | 356 ms | 353 ms |
| Controller disables drive | 357 ms | 353.5 ms |
| Absolute chassis speed below 0.01 m/s | 449 ms | 447 ms |

The largest change is 3.5 / 357 = 0.98% of elapsed simulation time.
All engine steps and the RF sampling interval are halved together. Packet
period, latency and physical constants stay fixed. Signal edges hold the previous
interval's value. This contributes a step of delay per edge. Short latencies
measured **from the obstruction** are therefore sensitive to step size. These
are event timestamps from simulation start, unsuitable for specifying
hardware response times.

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
  Its simulated current readout resolves 10 mA. No regeneration or winding
  inductance is modeled.
- The existing ngspice adapter solves the pack operating point. Open-circuit
  voltage varies linearly with remaining charge (1 mV resolution). Charge is
  counted in Ah. The simulated cell heats adiabatically by `I² R dt / C`,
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
