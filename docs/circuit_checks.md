# Checking simulated DC operating points

Run with the checkout's Python package and ngspice on PATH (or set
`FLUXBENCH_NGSPICE`). Supply a shared project’s nominal circuit model and
datasheet limits. This example uses illustrative assumptions.

```python
from fluxbench.circuit_checks import check_circuit

model = dict(mode="op", probe="sense", parts=[
    dict(id="V1", a="+5V", b="0", value=5),
    dict(id="R1", a="+5V", b="sense", value=1000),
    dict(id="R2", a="sense", b="0", value=1000),
])
report = check_circuit(
    model,
    ratings={"R1": dict(voltage_v=50, current_a=.01, power_w=.125)},
    inputs={"U1.3": dict(net="sense", level="high", vih_v=3)},
    grounds={"U1.4": "0"},
)
print(report["faults"])  # wrong_level at U1.3, simulated 2.5 V
print(report["table"]["R1"]["current_a"])  # 2.5 mA, 25%
```

The shared op schema supports R, C, V, I and full numeric D models, up to 128
parts, with optional temperature. Load current uses the part's nominal value.
For a KiCad inventory, select a subcircuit explicitly. For example,
`from_kicad(project, {"V1": ("J1","1","2",5), "R1": ("R1","1","2",1000)}, "GND")`
from this same module models an assumed supply across connector pins and
a resistor. Each binding gives the physical reference, ordered pins and SI
value (or diode parameter dictionary). Only these bindings are modeled.
Use the returned net names for checks, including "0" for the chosen reference.

- The table maps each model ID to magnitude of terminal voltage and current
  and positive absorbed power. Source delivery is excluded from dissipation.
  Each entry gives actual, limit, percent and status. Exceeding a supplied
  positive maximum gives overvoltage, overcurrent or overpower. Equality is
  allowed within relative solver tolerance 1e-9.
- Inputs are ideal high impedance. Supply a net for connectivity and optionally
  an expected high with minimum vih_v or low with maximum vil_v. A threshold
  violation gives wrong_level. A missing net or no DC path via R, V or D
  to reference gives open_input. A diode counts as a path even in reverse bias.
  This test cannot establish drive strength. Capacitors block DC.
- Grounds declare pins required directly on net "0". The fault (code
  `missing_ground`) identifies a miswired pin, absent reference ("0"), or
  voltage source on an unreferenced island. With no reference, input path
  checks are suppressed. Floating nodes or absent reference prevent the
  entire operating point solve. Check solved, floating_nets, unchecked_levels
  and voltages_v. Invalid models or failed simulations raise exceptions.
- Empty faults alone never establish safety. Unrated and unchecked entries
  carry null percentages. Thermal derating, startup, switching peaks, polarity
  limits and component tolerances need separate checks.

Run `PYTHONPATH=python python3 tests/python/test_circuit_checks.py` with
ngspice (tested with 44.2). Seed 31030 generates 40 distinct unloaded dividers
and 40 matched mutations. The independent oracle uses V/(R1+R2), I·R2 and
I²·R2. Mutations lower one rating, raise the required high threshold, detach
the input or remove the reference. Each test checks the exact fault code and
location list. The original XML fixture is synthetic. These are simulated
test circuits, with no measured hardware claims.
