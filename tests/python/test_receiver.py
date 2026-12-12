import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import run_ofdm, evaluate_equalizer, export_onnx


@unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy optional")
class TestReceiver(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        js = """
        import {experiment} from './dist/studio/receiver-core.mjs';
        const {config,model,testSeed,corrected}=experiment();
        console.log(JSON.stringify({config:{...config,seed:testSeed},model,corrected}));
        """
        obj = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js], cwd=ROOT))
        cls.model = obj["model"]
        cls.expected = obj["corrected"]
        cls.frame = run_ofdm(obj["config"], traces=True)

    def verify(self, model):
        result = evaluate_equalizer(self.frame, model)
        self.assertAlmostEqual(result["evm"], self.expected["evm"], places=4)
        self.assertEqual(result["errors"], self.expected["errors"])

    def test_equalizer(self):
        self.verify(self.model)
        identity = evaluate_equalizer(self.frame, lambda pairs: pairs[:, :2])
        self.assertEqual(identity["errors"], self.frame["metrics"]["errors"])
        with self.assertRaises(ValueError):
            evaluate_equalizer(self.frame, lambda pairs: pairs[:, 0])
        with self.assertRaises(ValueError):
            evaluate_equalizer(self.frame, dict(self.model, trainSeed=self.frame["config"]["seed"]))

    @unittest.skipUnless(importlib.util.find_spec("onnx") and importlib.util.find_spec("onnxruntime"),
                         "ONNX and ONNX Runtime optional")
    def test_onnx(self):
        from onnxruntime import InferenceSession
        self.verify(InferenceSession(export_onnx(self.model), providers=["CPUExecutionProvider"]))
