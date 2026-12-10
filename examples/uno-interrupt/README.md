# Local Arduino Uno firmware capture in the Workbench

The local firmware runner compiles one of three bundled, read-only sketches
with Arduino CLI 1.3.1 and Arduino AVR core 1.8.6. FluxBench loads the compiled
HEX into AVR8js 0.21.1; no board, device discovery, upload, or network API is
used. The trace is captured from the simulated ATmega328P GPIO, not inferred
from the sketch text. Four predetermined D2 rising edges are injected at
2.000, 2.375, 3.145, and 4.820 simulated milliseconds.

The normal sketch drives D13, the wrong-pin example drives D12, and the broken
example produces a compiler diagnostic without a trace. The fixture at
`dist/examples/uno-interrupt.fluxbench.json` includes visible D12 and D13 wires.
The firmware runner differs from the fast browser sketch subset. It captures
a finite trace and does not provide live interactive GPIO inputs, analog,
full Uno peripheral behavior, or physical timing parity.

The route handler is opt-in in the local server. It takes no supplied code,
file path, pin selection, command, or compiler settings. It accepts known
fixture names only; POSTs are empty, same-origin and restricted to loopback.
Static/public Workbench instances do not expose this capability. Browser
consumers must invalidate captures after a project or wiring change and
label the four D2 pulses as fixed simulation inputs, not wired live controls.

## Try it locally

With the pinned tools installed, start `npm start -- --uno-firmware` and
open the loopback URL printed by the server. Select **Project → Load Uno
firmware example → Code Editor**, expand **Run compiled Uno firmware**,
and select a bundled program. After **Run firmware → Inspect captured
GPIO**, tap the D13 and D12 wires in the actual Workbench. Pick the other
program in the same editor to compare. The dark/bright LEDs on the canvas
are not live playback of the captured firmware; inspect the labeled GPIO
trace for the actual result.

Verification (Node.js 22+ and the pinned tools above installed):
```sh
npm ci --ignore-scripts --prefix native/sil
FLUXBENCH_RUN_SIL_INTEGRATION=1 node --test tests/sil/uno-workbench*.test.mjs
```
