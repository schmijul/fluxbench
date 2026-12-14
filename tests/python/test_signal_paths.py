"""Cross-check project replay and CLI runs against the wired browser fixture."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import FluxBenchError, run_ofdm, sweep_ofdm

FILTER = ROOT / "dist/examples/filter.fluxbench-studio.json"


class SignalPaths(unittest.TestCase):
    def setUp(self):
        self.project = json.loads(FILTER.read_text(encoding="utf-8"))
        self.experiment = self.project["experiment"]
        self.config = self.project["modules"]["signal"]

    def test_wired_fixture_and_terminal(self):
        rows = sweep_ofdm(FILTER, grid={"sampleRate": [5e5, 1e6]})
        for row, evm, errors in zip(rows, (1.427, 14.25), (0, 2)):
            self.assertEqual(row["path"], {"kind": "lab", "probe": "rx/RX"})
            m = row["metrics"]
            self.assertAlmostEqual(m["evm"], evm, delta=.01)
            self.assertEqual((m["errors"], m["bits"]), (errors, 2688))
            self.config["sampleRate"] = row["config"]["sampleRate"]
            self.assertEqual(m, run_ofdm(self.project)["metrics"])
        output = subprocess.check_output(
            [sys.executable, "-m", "fluxbench", "ofdm", str(FILTER), "--probe", "rx/RX"],
            cwd=ROOT / "python",
        )
        self.assertEqual(json.loads(output)["metrics"], rows[0]["metrics"])
        with self.assertRaisesRegex(FluxBenchError, "Lab probe"):
            run_ofdm(self.project, path={"kind": "lab", "probe": "removed/RX"})

    def test_network_and_pinned_run(self):
        baseline = run_ofdm(self.project)
        self.experiment["pinned"] = {
            **self.experiment,
            "config": self.config.copy(),
            "lab": {key: self.project["lab"][key] for key in ("parts", "wires")},
        }
        self.project["lab"]["wires"] = []
        self.config["channel"] = "awgn"
        self.experiment.update(path={"kind": "network"}, snrs=[20, self.config["snr"]])
        self.assertEqual(run_ofdm(self.project, path="pinned"), baseline)
        self.assertEqual(sweep_ofdm(self.project)[1]["metrics"], run_ofdm(self.project)["metrics"])
        self.assertNotEqual(run_ofdm(self.project)["metrics"], run_ofdm(self.project, path="baseband")["metrics"])
        del self.project["modules"]["network"]
        with self.assertRaisesRegex(ValueError, "Missing RF network"):
            sweep_ofdm(self.project)

    def test_capture_is_mandatory_and_verified(self):
        rx = run_ofdm(self.project, traces=True)["rx"]
        result = run_ofdm(self.project, capture=rx)
        self.assertEqual(result["path"]["sha256"], result["cf32Sha256"])
        self.experiment["path"] = result["path"]
        with self.assertRaisesRegex(ValueError, "Reattach"):
            run_ofdm(self.project)
        with self.assertRaisesRegex(ValueError, "Reattach"):
            sweep_ofdm(self.project, grid={"snr": [5]})
        self.assertEqual(run_ofdm(self.project, capture=rx), result)
        rx[0] += .2j
        with self.assertRaisesRegex(FluxBenchError, "SHA-256"):
            run_ofdm(self.project, capture=rx)

    def test_v1_baseband_and_unknown_engine(self):
        self.experiment["engine"] = "future"
        with self.assertRaisesRegex(FluxBenchError, "engine version"):
            run_ofdm(self.project)
        self.project["version"] = 1
        self.assertEqual(run_ofdm(self.project), run_ofdm(self.config))
