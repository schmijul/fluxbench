import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import save_events


class Timeline(unittest.TestCase):
    def test_alignment_and_validation(self):
        frame = dict(timestampsPs=[500000], cycles=[0], gpioOut=[43])
        observation = dict(reading=0.25, quantity="voltage", instrument="Meter 1")
        with tempfile.TemporaryDirectory() as work:
            path = Path(work) / "trace.json"
            for t in (True, -1, float("inf")):
                with self.assertRaises(ValueError):
                    save_events(path, readings=[(t, observation, "V")])
            with self.assertRaises(ValueError):
                save_events(path, fpga=frame, offset_ps=-500001)
            save_events(path, fpga=frame, readings=[(0.0, observation, "V")], offset_ps=500000)
            data = json.loads(path.read_text())
            self.assertEqual(data["format"], "fluxbench.events.v1")
            self.assertEqual([x["time"] for x in data["events"]], [0, 1e-6])
            self.assertIn("0x2B", data["events"][1]["label"])
            with self.assertRaises(FileExistsError):
                save_events(path)
