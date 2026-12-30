import json
import os
from pathlib import Path
import tempfile
import unittest

from test_breadboard_api import ROOT
from fluxbench import FluxBenchError, run_project, verify_suite


class ProjectApiTest(unittest.TestCase):
    def test_bad_project_produces_structured_real_error_report_without_native_tools(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "broken.fluxbench.json").write_text("{invalid")
            result = run_project("broken.fluxbench.json", workspace=root, output_dir=root / "report")
            self.assertEqual(result["schemaVersion"], 1)
            self.assertEqual(result["exitCode"], 2)
            self.assertEqual(result["status"], "error")
            self.assertEqual(result["report"]["backend"], "fpga")
            self.assertTrue(result["report"]["diagnostics"])
            self.assertTrue(Path(result["reportPath"]).is_file())

    def test_invalid_inputs_and_unsafe_backend(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            source = root / "example.fluxbench.json"
            source.write_text("{}")
            (root / "notempty").mkdir()
            (root / "notempty" / "data").write_text("leave intact")
            with self.assertRaises(ValueError): run_project(source, workspace=root, backend="lab", output_dir=root / "out")
            with self.assertRaises(ValueError): run_project(source, workspace=root, backend="unknown", output_dir=root / "out")
            with self.assertRaises(ValueError): run_project(source, workspace=root, output_dir=root / "notempty")
            with self.assertRaises(ValueError): run_project(source, workspace=root, output_dir=root / "out", timeout=0)
            with self.assertRaises(ValueError): run_project("/etc/passwd", workspace=root, output_dir=root / "out")
            with self.assertRaises(ValueError): verify_suite("missing", workspace=root, output_dir=root / "out")
            with self.assertRaises(FluxBenchError): run_project(source, workspace=root, output_dir=root / "out", node="no-such-node")
            self.assertEqual((root / "notempty" / "data").read_text(), "leave intact")

    def test_missing_case_suite_writes_structured_report(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            suite = {"format":"fluxbench-verification", "version":1, "name":"API test",
                     "cases":[{"id":"missing", "name":"Missing project", "backend":"fpga",
                               "project":"missing.fluxbench.json", "expect":{"status":"passed"}}]}
            (root / "suite.json").write_text(json.dumps(suite))
            result = verify_suite("suite.json", workspace=root, output_dir=root / "out")
            self.assertEqual(result["exitCode"], 2)
            self.assertEqual(result["status"], "error")
            self.assertEqual(len(result["report"]["cases"]), 1)

    @unittest.skipUnless(os.getenv("CI") or os.environ.get("FLUXBENCH_TEST_NATIVE") == "1", "requires Verilator, GNU Make and C++")
    def test_real_native_fir_project(self):
        with tempfile.TemporaryDirectory() as temp:
            result = run_project("dist/examples/fir.fluxbench.json", output_dir=Path(temp) / "out")
            self.assertEqual(result["exitCode"], 0, result["report"])
            self.assertIn(result["status"], ("passed", "completed"))
            self.assertTrue(Path(result["reportPath"]).is_file())


if __name__ == "__main__":
    unittest.main()
