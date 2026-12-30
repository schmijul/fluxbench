# Graph review records

Only the orchestrator runs `python3 scripts/graph.py` from the integration
checkout. Commit and push the record and state after each transition.
Use `ready` to see waiting nodes in priority order. A slot must be free
when `start NODE BUILDER` runs. Once the builder has committed the changes,
run `review NODE SHA` and give the diff and node requirements to a fresh
reviewer.

The reviewer writes `docs/reviews/NODE-ROUND.json` with `node`, full
`commit`, `reviewer` (distinct agent ID), `verdict` (`accepted` or
`rejected`) and `cases` (at least three independent comparisons with
inputs, reference and outcome). Include reproducible failure commands.
The orchestrator verifies the reviewer identity and evidence. The script
checks the recorded identity and cannot authenticate who wrote a file.

After approval merge the reviewed commit into the integration checkout.
Run `accept NODE "command one" "command two"` with the actual checks for
that node. The script runs each argument directly without a shell. Set up
dependencies in the calling environment. Inspect output for untested
cases even when exit codes are zero. For rejection use `start NODE BUILDER`
again after recording the review. After three rejections or a missing
owner prerequisite use `block NODE "reason"`.

Run `python3 -m unittest discover -s tests/python -p test_graph_guard.py`
to check these transitions in a temporary repository.
