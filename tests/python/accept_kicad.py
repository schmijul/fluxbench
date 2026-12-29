"""Mandatory D1 corpus check. See docs/kicad.md for the pinned external inputs."""

import hashlib
import json
import os
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

from fluxbench.kicad import load_project


def digest(rows):
    return hashlib.sha256(json.dumps(sorted(rows), ensure_ascii=False).encode()).hexdigest()


def snapshot(root):
    return {f: hashlib.sha256(f.read_bytes()).digest() for f in root.rglob("*") if f.is_file()}


class OpenProjects(unittest.TestCase):
    def test_twenty_projects(self):
        root = Path(os.environ["FLUXBENCH_KICAD_DEMOS"]).resolve(strict=True)
        corpus = json.loads(Path(__file__).with_name("kicad_projects.json").read_text())
        self.assertEqual(len(corpus), 20)
        before = snapshot(root)
        for project, expected in corpus.items():
            with self.subTest(project=project):
                self.assertIn(expected["license"], ["GPL-2.0-or-later", "Apache-2.0"])
                result = load_project(root / project)
                components, nets = result["components"], result["nets"]
                self.assertFalse(result["diagnostics"])
                self.assertEqual(len(components), expected["components"])
                self.assertEqual(len(nets), expected["nets"])
                self.assertEqual(sum(map(len, nets.values())), expected["pins"])
                rows = [(ref, c["value"]) for ref, c in components.items()]
                rows += [(name, p["ref"], p["pin"]) for name, pins in nets.items() for p in pins]
                self.assertEqual(digest(rows), expected["sha256"])
                self.assertCountEqual(sum(result["mapping"].values(), []), list(components))
                self.assertFalse(result["mapping"]["found"])
                self.assertTrue(all("terminals" not in c for c in components.values()))
                print(project, len(components), len(nets), expected["pins"], flush=True)
        self.assertEqual(snapshot(root), before)


if __name__ == "__main__":
    unittest.main()
