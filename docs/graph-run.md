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
- [A2 January review](reviews/A2-january-3.json) tests the offline workflow only. Before acquisition
  verify the [prediction](../python/fluxbench/passport/january.json)
  against commit `e02031da46a24cc91af373ab66deb9f3872ea1e0` and independently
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
- [C2](reviews/C2-1.json) preserves captured bytes in four comparisons with
  the earlier RF World and checks each impairment separately. Throughput
  remains blocked. Cloud medians ranged from 0.129 to 0.297 MS/s after
  the window optimization, including 0.261 on integration. The initial
  0.161 MS/s run falls inside that range. The runs do not establish a
  reliable speedup or performance on an ordinary laptop. Run
  `python3 examples/python/benchmark_clocked_awgn.py` and inspect the
  printed rate. Success verifies signal quality, not the 20 MS/s target.
- E1 reopened after the [historical v3 review](reviews/E1-3.json). See the [simulated roller bench](fluxbot-one.md).
  The 350 ms jam raises simulated current from 0.302 to 1.775 A. Pack
  voltage falls from 3.978 to 3.549 V. The controller resets at 350.8 ms
  and the bench stops at 445.4 ms. The control regulator avoids the reset.
  Refinement checks elapsed timestamps. Latencies measured from the jam
  remain sensitive to step size. Neither safety nor battery life has been
  measured. The [second review](reviews/E1-2.json) found heating after
  disconnect. The fixed 1 mAh example stays at 25.02448 °C instead of
  reaching 25.04896 °C at 3.6 s.
- [E2](reviews/E2-1.json) simulates 1,000 local outages. The worst stop
  was 155 ms versus a 165 ms limit. Maximum travel was 79.728 mm versus
  85 mm. The controller rejected 453 delayed commands and 1,000 additional
  stale probes. The simulation assumes a fixed 4.2 V supply, symmetric
  straight motion and a local stand-in controller. It does not validate
  a cloud service or physical stopping distance.

From the checkout, replay the longest simulated travel or run all seeds.

```sh
python3 -m fluxbench.link_loss --seed 854
python3 -m fluxbench.link_loss --count 1000 > outages.jsonl
```

## Integration results

Local Linux runs with native checks enabled. Every row had zero failures
and zero skips. Counts refer to test cases, not measurements.

| Integrated nodes | Commit | Node | Python |
|---:|---|---:|---:|
| 3 | `069ab0f` | 456 | 272 |
| 6 | `dac70da` | 456 | 294 |
| 9 | `7cc5865` | 457 | 314 |
| 11 | `ed5c374` | 457 | 326 |

At that checkpoint nine nodes were accepted. Consult the current state for reopened work. A2 and C2 have reviewed software on the branch
and remain blocked for the reasons above. No main-branch merge or release
is part of this run.
