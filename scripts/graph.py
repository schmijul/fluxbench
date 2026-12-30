"""Run from the integration checkout. Only the orchestrator writes the state."""
import argparse
import json
from pathlib import Path
import re
import shlex
import subprocess

cli = argparse.ArgumentParser(description=__doc__)
cli.add_argument("action", choices=["ready", "start", "reopen", "review", "accept", "block"])
cli.add_argument("node", nargs="?")
cli.add_argument("args", nargs="*", help="builder ID, commit, quoted check commands or blocker")
options = cli.parse_args()
action, node, args = options.action, options.node, options.args
path = Path("docs/graph-state.json")
original = path.read_bytes()
graph = json.loads(original)


def require(ok, message):
    if not ok:
        cli.error(message)


def dependencies_met(row):
    return all(graph[n]["status"] == "accepted" for n in row["needs"])


if action == "ready":
    print(*(n for n, row in graph.items() if row["status"] == "waiting" and dependencies_met(row)))
    raise SystemExit

require(node in graph, "unknown node")
row = graph[node]
status = row["status"]
rounds = row["review_rounds"]
require(args and all(arg.strip() for arg in args), "missing evidence or argument")
require(action == "accept" or len(args) == 1 or (action == "reopen" and len(args) == 2), "expected one argument")
if action == "block":
    require(status != "blocked", "already blocked")
    if status == "accepted":
        require(not any(node in r["needs"] and r["status"] in ("building", "review", "accepted")
                        for r in graph.values()), "resolve active dependents first")
    row.update(status="blocked", open_problems=args)
elif action == "review":
    require(status == "building", "not building")
    sha = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options",
                                   args[0] + "^{commit}"], text=True).strip()
    row.update(status="review", commit=sha, review_rounds=rounds+1)
else:
    if status == "review":
        record = Path(f"docs/reviews/{node}-{rounds}.json")
        require(record.is_file(), f"missing {record}")
        review = json.loads(record.read_text())
        require(review.get("node") == node and review.get("commit") == row["commit"]
                and review.get("reviewer", "").strip() not in ("", row["builder"]),
                "need an independent review of this node and commit")
        row["review"] = str(record)
    if action in ("start", "reopen"):
        if action == "reopen":
            require(status == "accepted" or (status == "review" and review["verdict"] == "accepted" and len(args) == 2), "need previous approval and a reason for partial review")
            for child in graph.values():
                if node in child["needs"] and child["status"] == "accepted":
                    child.update(status="review", open_problems=[f"Recheck after {node} correction"])
            row.update(open_problems=args[1:] or ["Independent acceptance requires correction"])
        else:
            require(status == "waiting" or
                    (status == "review" and review["verdict"] == "rejected"),
                    "not ready to build")
            if status == "review" and rounds >= 3:
                # A later owner correction keeps the review numbers. Count
                # only consecutive rejections since the last acceptance.
                require(any(json.loads(record.with_name(f"{node}-{i}.json").read_text())["verdict"]
                            == "accepted" for i in (rounds-1, rounds-2)), "three rejections")
        require(dependencies_met(row), "dependencies pending")
        require(sum(r["status"] == "building" for r in graph.values()) < 3, "three builders busy")
        if status == "review" and action != "reopen":
            row["open_problems"] = [f"Resolve findings in {record}"]
        row.update(status="building", builder=args[0])
    else:
        require(dependencies_met(row) and status == "review" and review["verdict"] == "accepted"
                and isinstance(review.get("cases"), list) and len({str(c).strip() for c in review["cases"] if c}) >= 3,
                "need acceptance with three independent cases")
        subprocess.run(["git", "merge-base", "--is-ancestor", row["commit"], "HEAD"], check=True)
        for command in args:
            result = subprocess.run(shlex.split(command), stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, text=True)
            print(result.stdout, end="")
            require(result.returncode == 0 and result.stdout.strip() and not re.search(
                r"skipped[ =]+[1-9]|# SKIP|Ran 0 tests|^ℹ tests 0$", result.stdout, re.M),
                "check failed, empty or skipped")
        row.update(status="accepted", commands=args, open_problems=[])

require(path.read_bytes() == original, "state changed during checks")
tmp = path.with_suffix(".tmp")
tmp.write_text(json.dumps(graph, indent=2) + "\n")
tmp.replace(path)
