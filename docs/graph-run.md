# Reproducing the FluxBench graph run

[Graph](../FLUXBENCH_GRAPH.md) · [Master plan](../FLUXBENCH_MASTERPLAN.md) ·
[Current state and commands](graph-state.json) · [Review process](reviews/README.md)

Use the integration branch `feature/graph-run`. The identifiers in the state
refer to reviewed builder commits. Run the checks on the integrated checkout
to include package registration and dependencies. A blocked node may still
have passing software checks. Those checks do not certify its missing work.

## Setup

Start with the [native test environment](masterplan-status.md) and
[CI setup](../.github/workflows/ci.yml). Use Python 3.12 and Node 22.
The robotics tests require MuJoCo 3.3.7. Install it in the active test
environment. The native tests need a Linux user with working bubblewrap
namespaces, the pinned Verilator toolchain, Arduino tools and ngspice.
The UI commands in the state use Playwright with Chromium at
`/usr/bin/chromium`. From the repository root, activate the test environment
and set the following variables.

```sh
export PYTHONPATH="$PWD/python:$PWD/tests/python"
export CI=true FLUXBENCH_TEST_NATIVE=1 FLUXBENCH_RUN_SIL_INTEGRATION=1
export FLUXBENCH_NGSPICE="$(command -v ngspice)"
python3 scripts/graph.py ready
node --test
python3 -m unittest discover -s tests/python
```

Check the summary for zero skips and failures. The two corpus tests also
require external data. Follow the [Menagerie checkout](robot-import.md)
and [KiCad package](kicad.md) instructions and keep both environment
variables set. The test corpus is not distributed with FluxBench.

```sh
python3 tests/python/accept_robot_import.py
python3 tests/python/accept_kicad.py
```

## What the evidence establishes

- [G0](reviews/G0-3.json) tests fixed receiver noise power as transmit
  amplitude changes in shared v3 and exercises independently registered
  engines. [Headless coverage](operation-gaps.md) remains partial.
- [A1](reviews/A1-1.json) compares simulated DC and transient results to
  separately generated ngspice inputs. This tests solver integration.
- [A2](reviews/A2-1.json) tests the offline workflow only. Before acquisition
  verify the [prediction](../python/fluxbench/passport/prediction.json)
  against commit `a027d33792b10d2145d649a6d617a900022835cc` and independently
  attest the hash. Follow the [lab protocol](lab/README.md). Never treat
  the synthetic report as a hardware measurement.
- [B1](reviews/B1-1.json) checks exact agreement with native MuJoCo on the
  same machine. [B2](reviews/B2-2.json) checks trusted imports, inertias
  and model licenses. The five models include two with driven wheels.
- [C1](reviews/C1-1.json) tests 56 predicted error rates against simultaneous
  95% intervals. The adjacent-channel acceptance criterion is power. At
  1.4 MS/s the peak complex waveform error was 0.000101002, slightly above
  an exploratory 0.0001 threshold. See [filter limits](rf-catalog.md).
- [D1](reviews/D1-1.json) checks 20 unchanged KiCad projects. Exact label
  preservation applies to Python connectivity import. The Studio XML solver
  retains its own naming restrictions.
- [D2](reviews/D2-1.json) found 50 of 50 simulated faults with no false
  alarms on 50 paired controls. The [ten reviewer pairs](../tests/python/test_circuit_review.py)
  include a diode current limit, a floating supply and a capacitor across
  opposite rails. [DC checks](circuit_checks.md) cannot certify switching
  transients, thermal margins or components without ratings.
