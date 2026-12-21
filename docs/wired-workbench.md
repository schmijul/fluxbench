# Build and measure a DC circuit in Workbench

In the Workbench component library, choose **Components**. Add a DC voltage
source and two resistors. P1 is the positive terminal of the source; resistor
and capacitor properties use ohms and farads. Connect source P1 → upper P1,
upper P2 → lower P1, and lower P2 → source P2. Expand **Signals & connections**
and select **Circuit DC**.

With the default 5 V and two 10 kΩ resistors, the midpoint reads 2.500 V and
both resistors carry 0.250 mA. Wire a third 10 kΩ resistor from the midpoint to
the return in parallel with the lower resistor: the midpoint reads 1.667 V.
Alternatively, open [the example project](../dist/examples/wired-divider.fluxbench.json).

The electrical analysis uses the same Studio nodal solver, but builds the
netlist from actual Workbench wires. It does not merely display controller
GPIO state. Source P2 is the reference unless the circuit is wired to one
Uno, in which case Uno GND is the reference. Uno rails and discrete DC
sources are ideal; the same ideal-source net cannot drive conflicting
voltages. Uno signal pins are undriven in Circuit DC. Capacitors are open
at DC, so a floating node can be unsolvable. RF, unrelated components,
and the guided Breadboard tab are not part of this analysis. The browser
solver limit is 32 circuit-model elements, including Uno supply sources.

The portable JSON project uses the existing Workbench `parts` and `wires`
format. From the repository root, `PYTHONPATH=python python` can run the
same circuit through the local Node bridge:

```python
from fluxbench import run_wired_circuit
result = run_wired_circuit('dist/examples/wired-divider.fluxbench.json')
print(result['terminalVolts']['["lower","P1"]'])
```

A headless Node client can call the same analysis directly:

```js
import {readFileSync} from 'node:fs';
import {solveWiredWorkbench} from './dist/bench/wired-circuit.mjs';
const project = JSON.parse(readFileSync('dist/examples/wired-divider.fluxbench.json','utf8'));
const measured = solveWiredWorkbench(project);
console.log(measured.terminalVolts[JSON.stringify(['lower','P1'])]);
```

`rc-sampler.mjs` is a separate, ideal one-pole event-driven RC adapter for
firmware integration. It is not a general time-domain Workbench solver. Its
input and output share monotonic integer microsecond timestamps, and a voltage
drive step does not instantaneously change the capacitor voltage.
