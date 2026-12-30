"""Exercise the actual graph CLI in an isolated checkout."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class GraphGuard(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "docs/reviews").mkdir(parents=True)
        (self.root / "scripts").mkdir()
        shutil.copy(ROOT / "scripts/graph.py", self.root / "scripts")
        self.state = self.root / "docs/graph-state.json"
        graph = json.loads((ROOT / "docs/graph-state.json").read_text())
        self.state.write_text(json.dumps({k: dict(status="waiting", needs=v["needs"],
            review_rounds=0, branch=v["branch"]) for k,v in graph.items()}))
        self.record = self.root / "docs/reviews/G0-1.json"
        self.cmd("git", "init", "-q")
        self.cmd("git", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                 "commit", "-qm", "base", "--allow-empty")
        self.sha = self.cmd("git", "rev-parse", "HEAD")
        (self.root / "check.py").write_text("print('checked')")

    def cmd(self, *args, ok=True):
        before = self.state.read_bytes()
        p = subprocess.run(args, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(p.returncode == 0, ok, p.stdout + p.stderr)
        if not ok:
            self.assertEqual(before, self.state.read_bytes())
        return p.stdout.strip()

    def guard(self, *args, **kw):
        return self.cmd(sys.executable, "scripts/graph.py", *args, **kw)

    def test_dependencies_and_builder_limit(self):
        self.assertEqual(self.guard("ready"), "G0")
        self.guard("start", "A1", "builder", ok=False)
        self.guard("start", "G0", "builder")
        self.guard("start", "B1", "builder", ok=False)
        graph = json.loads(self.state.read_text())
        for node in ("G0", "A1"):
            graph[node]["status"] = "accepted"
        self.state.write_text(json.dumps(graph))
        self.assertEqual(self.guard("ready").split(), ["A2", "B1", "C1", "D1"])
        for node in ("A2", "B1", "C1"):
            self.guard("start", node, "builder")
        self.guard("start", "D1", "builder", ok=False)
        self.guard("review", "A2", self.sha)
        self.guard("start", "D1", "builder")
        self.guard("block", "B1", "Missing hardware")
        self.guard("start", "B2", "builder", ok=False)

    def test_review_and_checks(self):
        self.guard("start", "G0", "builder")
        self.guard("accept", "G0", "python3 check.py", ok=False)
        self.guard("review", "G0", self.sha)
        self.guard("accept", "G0", "python3 check.py", ok=False)
        record = dict(node="G0", commit=self.sha, reviewer="independent", verdict="accepted",
                      cases=["reference A", "reference B", "reference C"])
        for change in (dict(reviewer="builder"), dict(commit="stale"), dict(node="A1"),
                       dict(verdict="rejected"), dict(cases=[])):
            self.record.write_text(json.dumps(record | change))
            self.guard("accept", "G0", "python3 check.py", ok=False)
        self.record.write_text(json.dumps(record))
        self.guard("accept", "G0", ok=False)
        self.guard("accept", "G0", "python3 check.py", "python3 missing.py", ok=False)
        (self.root / "skips.py").write_text("print('OK (skipped=1)')")
        self.guard("accept", "G0", "python3 skips.py", ok=False)
        self.guard("accept", "G0", "python3 check.py")
        self.assertEqual(self.guard("ready").split(), ["A1", "B1", "C1"])
        row = json.loads(self.state.read_text())["G0"]
        self.assertEqual(row["commands"], ["python3 check.py"])
        self.assertEqual(row["review_rounds"], 1)

    def test_external_block_keeps_reviewed_leaf_evidence(self):
        graph = json.loads(self.state.read_text())
        graph["A2"].update(status="accepted", commands=["python3 check.py"], review="A2-1.json")
        graph["A1"].update(status="accepted")
        self.state.write_text(json.dumps(graph))
        self.guard("block", "A1", "Has an active dependent", ok=False)
        self.guard("block", "A2", "Awaiting bench readings")
        row = json.loads(self.state.read_text())["A2"]
        self.assertEqual(row["status"], "blocked")
        self.assertEqual(row["commands"], ["python3 check.py"])
        self.assertEqual(row["review"], "A2-1.json")
        self.assertEqual(row["open_problems"], ["Awaiting bench readings"])

    def test_three_rejections_end_builds(self):
        self.guard("start", "G0", "builder")
        for i in range(1, 4):
            self.guard("review", "G0", self.sha)
            record = dict(node="G0", commit=self.sha, reviewer=f"reviewer-{i}", verdict="rejected")
            (self.root / f"docs/reviews/G0-{i}.json").write_text(json.dumps(record))
            self.guard("start", "G0", "builder", ok=i < 3)
            if i < 3:
                self.assertIn(f"G0-{i}.json", json.loads(self.state.read_text())["G0"]["open_problems"][0])
        self.guard("block", "G0", "Three rejected rounds")
        self.assertEqual(self.guard("ready"), "")

    def test_reopen_requires_dependency_recheck(self):
        graph = json.loads(self.state.read_text())
        for node in ("G0", "A1"):
            graph[node].update(status="accepted", builder="first")
        self.state.write_text(json.dumps(graph))
        self.guard("reopen", "G0", "second")
        self.guard("accept", "A1", "python3 check.py", ok=False)
        graph = json.loads(self.state.read_text())
        self.assertEqual(graph["G0"]["status"], "building")
        self.assertEqual(graph["A1"]["status"], "review")

    def test_reopened_review_has_its_own_rounds(self):
        graph = json.loads(self.state.read_text())
        graph["G0"].update(status="accepted",review_rounds=3,commit=self.sha)
        self.state.write_text(json.dumps(graph))
        self.record.with_name("G0-3.json").write_text(json.dumps(dict(verdict="accepted")))
        self.guard("reopen","G0","new")
        self.guard("review","G0",self.sha)
        self.record.with_name("G0-4.json").write_text(json.dumps(dict(
            node="G0",commit=self.sha,reviewer="fresh",verdict="rejected")))
        self.guard("start","G0","new")

    def test_partial_review_can_return_to_progress(self):
        self.guard("start","G0","worker")
        self.guard("review","G0",self.sha)
        self.record.write_text(json.dumps(dict(node="G0",commit=self.sha,reviewer="other",
            verdict="accepted", cases=["a","b","c"])))
        self.guard("reopen","G0","worker","Unresolved condition in the full run")
        row=json.loads(self.state.read_text())["G0"]
        self.assertEqual(row["status"],"building")
        self.assertEqual(row["open_problems"],["Unresolved condition in the full run"])
