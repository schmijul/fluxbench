import json
from pathlib import Path
import shutil
import unittest

from fluxbench import FluxBenchError, run_wired_circuit


REPO = Path(__file__).resolve().parents[2]
DIVIDER = REPO / "dist/examples/wired-divider.fluxbench.json"


@unittest.skipUnless(shutil.which("node"), "requires Node")
class WiredCircuitTest(unittest.TestCase):
    def test_same_project_and_disconnected_wire(self):
        midpoint = '["lower","P1"]'
        result = run_wired_circuit(DIVIDER, repo_root=REPO)
        self.assertAlmostEqual(result["terminalVolts"][midpoint], 2.5)
        self.assertAlmostEqual(result["branchAmps"]["lower"], 0.00025)
        fault = json.loads(DIVIDER.read_text())
        fault["wires"].pop()
        self.assertAlmostEqual(run_wired_circuit(fault, repo_root=REPO)["terminalVolts"][midpoint], 5.0)

    def test_unsupported_project_explicitly_fails(self):
        with self.assertRaisesRegex(FluxBenchError, "Add a resistor"):
            run_wired_circuit({"format": "fluxbench", "version": 1, "parts": [], "wires": []}, repo_root=REPO)
