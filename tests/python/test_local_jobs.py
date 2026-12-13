from pathlib import Path
import os
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from fluxbench import capabilities, run_job, run_network


class LocalJobs(unittest.TestCase):
    def test_require_loopback(self):
        for url in ('https://remote.invalid', 'http://user@localhost', 'http://127.0.0.1/path'):
            with self.assertRaises(ValueError):
                capabilities(url=url)

    @unittest.skipUnless(os.getenv('FLUXBENCH_TEST_NATIVE'), 'requires loopback')
    def test_http_client(self):
        with subprocess.Popen(['node', 'scripts/serve-fpga.mjs', '--port', '0'],
                              cwd=ROOT, stdout=subprocess.PIPE, text=True) as server:
            try:
                server.stdout.readline()
                url = server.stdout.readline().strip()
                self.assertTrue(capabilities(url=url)['engines']['network']['available'])
                progress = []
                result = run_job('network', {}, url=url, on_progress=lambda s: progress.append(s['status']))
                self.assertEqual(result, run_network())
                self.assertEqual(progress[-1], 'succeeded')
            finally:
                server.terminate()
