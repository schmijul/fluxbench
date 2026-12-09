import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from fluxbench import FluxBenchError, run_rf_link


class RfLinkApiTest(unittest.TestCase):
    def test_nominal_and_faults_use_real_shared_model(self):
        nominal = run_rf_link()
        self.assertEqual(nominal['schemaVersion'], 1)
        self.assertTrue(nominal['forward']['decoded'])
        self.assertEqual(nominal['forward']['payload'], 'Hello FluxBench')
        self.assertTrue(nominal['reverse']['decoded'])
        self.assertTrue(nominal['ackReceived'])
        weak = run_rf_link({'attenuationDb': 100})
        offset = run_rf_link({'frequencyOffsetHz': 2500})
        for fault in (weak, offset):
            self.assertFalse(fault['forward']['decoded'])
            self.assertFalse(fault['ackReceived'])
            self.assertIsNone(fault['reverse'])
        self.assertLess(weak['forward']['snrDb'], nominal['forward']['snrDb'])
        self.assertAlmostEqual(offset['forward']['rxPowerDbm'], nominal['forward']['rxPowerDbm'], delta=0.1)
        lost_ack = run_rf_link({'returnAttenuationDb': 65})
        self.assertTrue(lost_ack['forward']['decoded'])
        self.assertFalse(lost_ack['reverse']['decoded'])
        self.assertFalse(lost_ack['ackReceived'])

    def test_same_as_direct_cli_and_repeated_seed(self):
        opts = {'payload': 'Hello RF', 'seed': 73, 'attenuationDb': 42, 'ampGainDb': 13}
        result = run_rf_link(opts)
        self.assertEqual(result, run_rf_link(opts))
        proc = subprocess.run(['node', str(ROOT / 'cli/rf-link-json.mjs')],
                              input=json.dumps({'schemaVersion': 1, 'options': opts}),
                              capture_output=True, text=True, check=True)
        self.assertEqual(result, json.loads(proc.stdout))
        self.assertIsInstance(result['forward']['rxPowerDbm'], (int, float))
        self.assertIsInstance(result['forward']['snrDb'], (int, float))

    def test_external_working_directory(self):
        env = dict(os.environ, PYTHONPATH=str(ROOT / 'python'))
        with tempfile.TemporaryDirectory() as work:
            proc = subprocess.run([sys.executable, '-c',
                'from fluxbench import run_rf_link; assert run_rf_link()["ackReceived"]'],
                env=env, cwd=work, capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_bad_options_limits_and_errors(self):
        for options in ({'frequencyOffsetHz': 999999}, {'unknown': 1},
                        {'seed': False}, {'payload': 'x' * 65}):
            with self.subTest(options=options), self.assertRaises(FluxBenchError):
                run_rf_link(options)
        for options in ([], {'seed': float('nan')}, {'payload': 'x' * 65536}):
            with self.subTest(options=options), self.assertRaises(ValueError):
                run_rf_link(options)
        with self.assertRaises(ValueError): run_rf_link(timeout=0)
        with self.assertRaises(FluxBenchError): run_rf_link(repo_root='/missing/fluxbench')
        with self.assertRaises(FluxBenchError): run_rf_link(node='node-does-not-exist')
        with mock.patch('fluxbench.subprocess.run', side_effect=subprocess.TimeoutExpired('node', 1)):
            with self.assertRaises(FluxBenchError): run_rf_link(timeout=1)

    def test_bridge_rejects_bad_request(self):
        for text in ('{oops', '{"schemaVersion":1,"options":{},"extra":true}'):
            proc = subprocess.run(['node', str(ROOT / 'cli/rf-link-json.mjs')],
                                  input=text, capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn('error', json.loads(proc.stderr))


if __name__ == '__main__':
    unittest.main()
