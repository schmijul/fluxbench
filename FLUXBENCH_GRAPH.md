# FluxBench work graph

This file drives a long Codex run. The graph says what may run in parallel. The loop says how each node gets finished. `FLUXBENCH_MASTERPLAN.md` (German) defines the task IDs and their acceptance tests.

**Base:** `feature/shared-core` at `45923cc`. It already contains runs 1 and 2 and everything on `main`.
**Integration branch:** `feature/graph-run`

## Graph

```mermaid
graph LR
  G0[G0 Shared contract] --> A1[A1 Diodes in circuits]
  G0 --> B1[B1 MuJoCo engine]
  G0 --> C1[C1 Radio reference tests]
  A1 --> A2[A2 1N4148 part passport]
  A1 --> D1[D1 KiCad import]
  D1 --> D2[D2 Circuit fault checks]
  B1 --> B2[B2 Robot import]
  C1 --> C2[C2 Radio hardware effects]
  B1 --> E1[E1 Coupled FluxBot One]
  C1 --> E1
  A1 --> E1
  E1 --> E2[E2 Link-loss test]
```

Priority when several nodes are ready: **G0, A1, A2, B1, C1, E1, E2, D1, D2, B2, C2**. A2 comes first because its prediction must be frozen before the real measurement on 4 January 2027.

## Nodes

| Node | Needs | Tasks | Owns these files |
|---|---|---|---|
| G0 | – | Fix from the last review, F-25 scope, engine registry | `shared.py`, `engines.py` |
| A1 | G0 | Diodes for E-10 | `project_models.py`, circuit solver |
| A2 | A1 | M-02 to M-05, M-10 to M-13, M-20, 1N4148 only | new `passport/` package, `docs/lab/` |
| B1 | G0 | B-01 | new `engine_mujoco.py` |
| B2 | B1 | B-02 | new `robot_import.py` |
| C1 | G0 | R-01 to R-03 | `channels.py`, RF tests |
| C2 | C1 | R-04, R-05 | `devices.py`, `frontend.py` |
| D1 | A1 | E-01, E-02 | KiCad import modules |
| D2 | D1 | E-30, E-31 | new `circuit_checks.py` |
| E1 | A1, B1, C1 | B-11, B-12, B-14, simulated part only | new `engine_firmware.py`, FluxBot One example |
| E2 | E1 | B-16 with a simple local stand-in brain | new `link_loss.py` |

New files may be named differently. A node that needs a file owned by another node asks the orchestrator, who makes that change on the integration branch.

## What each node must prove

Every node also has to meet the master plan acceptance tests for its tasks.

**G0 Shared contract**
- In shared projects each RF interval is a new burst, so `AWGN(snr_db)` noise follows the transmit power. Dropping amplitude from 1 to 0.1 leaves SNR at 10 dB. Correct is -10 dB, with a constant noise floor. The same holds for Rayleigh and Rician.
- New engines register from their own file. Adding one must not require edits to `shared.py`. Prove it with a test engine defined only in a test.
- Signal connections work between any two registered engines, with units checked.
- F-25 covers computation, import, export and checks. Viewing actions such as zoom and pan are out of scope.

**A1 Diodes**
- A full 1N4148 model with IS, N, RS, CJO, M, TT, BV and IBV matches a direct ngspice run within 0.1 % or 1 mV: forward, reverse, transient, and at three temperatures.

**A2 1N4148 part passport**
- The prediction covers at least 20 operating points with uncertainty, and is committed with a hash. Importing a measurement without an earlier frozen prediction is refused.
- The procedure assumes a current-limited supply and two multimeters. It states current and power limits, wiring, settling time, and self-heating. It includes the error caused by where the voltmeter is connected.
- Synthetic data is labelled as synthetic. The part stays at trust level V2.

**B1 MuJoCo engine**
- A run through FluxBench is bit-identical to the same run directly in MuJoCo on the same machine, including after snapshot and restore.

**B2 Robot import**
- Five Menagerie models load, at least two with wheels. Each stores its own license. Impossible mass or inertia is reported.

**C1 Radio reference tests**
- Error rates match theory within the 95 % interval for every listed channel and modulation. An interferer 0.7 MHz away at 1 MS/s appears with the correct power.

**C2 Radio hardware effects**
- Each effect is off by default, tested alone against a formula, and leaves existing results unchanged when off. Report the measured speed and do not claim 20 MS/s unless it is reached.

**D1 KiCad import**
- Names such as `+3V3` and `Net-(R1-Pad2)` survive unchanged. Unknown parts are listed and pins are never guessed. Record source and license of every test project.

**D2 Circuit fault checks**
- At least 45 of 50 planted faults are found, with at most five false alarms on circuits known to be good. The reviewer writes 10 of the 50.

**E1 Coupled FluxBot One**
- A blocked wheel raises motor current, the battery voltage drops, the controller resets, and the robot stops. An undersized regulator causes this and a correct one does not.
- Halving every time step changes event times by at most 1 %. All values are labelled as simulated assumptions.

**E2 Link-loss test**
- In 1,000 seeded outages the robot always stops within the configured time and distance. Commands sent before an outage are not executed after it.

## The loop inside each node

1. **Build.** A builder works in its own worktree and branch `graph/<node>`. It writes the failing test first.
2. **Review.** A fresh reviewer gets only the node text, the diff and the repository, not the builder's reasoning. It must try to break the result with at least three cases of its own, checked against theory, direct ngspice, direct MuJoCo or another independent source. It changes no product code.
3. **Decide.** Accepted: merge into the integration branch, run the affected tests there, push, and update the state. Rejected: return the reproducible failures to the builder.
4. **Stop.** After three rejected rounds, or when something only the owner can provide is missing, mark the node `blocked` with the reason and go on. Nodes that depend on it wait. Everything else continues.

After every third merged node, and at the end, run the complete test suites on the integration branch. A failure there comes before any new node.

## State

Keep `docs/graph-state.json` on the integration branch. For every node store: status (`waiting`, `building`, `review`, `accepted`, `blocked`), branch, commit, review rounds, commands that prove it, and open problems. Commit and push after each change of status, so a run that stops at a usage limit can continue from there.

## Rules

- At most three builders at once. No two may own the same file.
- Never loosen a tolerance, skip a test or change a reference value to get a pass.
- Unsupported and unchecked results never count as passed.
- Never invent measurements, user feedback or accuracy figures.
- Existing project files keep opening and keep their results, or the format gets a new version.
- Prefer existing engines. Section 16 of the master plan lists what not to build. Check the license before adding a dependency.
- Allowed: edit code, install development tools in the workspace, run tests, commit, push `graph/*` and `feature/graph-run`.
- Not allowed: merge into `main`, publish a release, choose a license, buy anything, contact people, or use paid APIs.
