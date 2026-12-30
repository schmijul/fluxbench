"""Linux pilot checks using CMake and Icarus on trusted local fixtures only."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from xml.etree import ElementTree

import numpy as np

from fluxbench import World, studio, validation, world_pipe
from fluxbench.instruments import Recording

ROOT = Path(__file__).resolve().parents[2]


class PilotTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)

    def test_action_example(self):
        workflow = (ROOT / "examples/verification/modem-ci.yml").read_text()
        self.assertLess(len(workflow.splitlines()), 15)
        self.assertIn("uses: ./.github/actions/verify-modem", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertNotIn("secrets.", workflow)

    def test_sigmf_alignment(self):
        rate, length = 2e6, 8192
        delay, offset = 3.125, -3178.25
        # The Fourier shift theorem defines the simulated target. Preserve
        # capture frequency, gain, annotations and extension fields.
        rng = np.random.default_rng(411)
        bins = np.fft.fftfreq(length)
        spectrum = rng.choice([1, 1j, -1, -1j], size=length)
        spectrum[abs(bins) > .3] = 0
        reference = np.fft.ifft(spectrum) * 10
        shifted = np.fft.ifft(spectrum * np.exp(-2j*np.pi*bins*delay)) * 10
        target = shifted * .83 * np.exp(1j*(.52 + 2*np.pi*offset*np.arange(length)/rate))
        metadata = {
            "global": {"core:datatype": "cf32_le", "core:version": "1.0.0",
                       "core:sample_rate": rate, "core:description": "Simulated alignment test"},
            "captures": [{"core:sample_start": 0, "core:frequency": 433e6,
                          "fluxbench:rx_gain_db": 6}],
            "annotations": [{"core:sample_start": 9, "core:sample_count": 872,
                             "custom:note": "QPSK μ"},
                            {"core:sample_start": 4120, "core:sample_count": 100}]
        }
        src = self.directory / "actual.sigmf-data"
        src.write_bytes(target.astype("<c8").tobytes())
        src.with_suffix(".sigmf-meta").write_text(json.dumps(metadata))
        samples, info = studio.read_sigmf(src)
        copy = self.directory / "copy.sigmf-data"
        studio.write_iq(copy, samples, sigmf_metadata=info)
        self.assertEqual(copy.read_bytes(), src.read_bytes())
        self.assertEqual(json.loads(copy.with_suffix(".sigmf-meta").read_text()), metadata)
        report = validation.align_recordings(
            Recording(samples, rate, 433e6, 6, "synthetic"),
            Recording(reference, rate, 433e6, 6, "synthetic"),
            max_delay_samples=8, max_cfo_hz=10000, corrections=("delay","cfo","phase","gain"))
        estimated = report["estimated"]
        sample_error = abs(estimated["delay_samples"] - delay)
        hz_error = abs(estimated["cfo_hz"] - offset)
        self.assertLess(sample_error, .02)
        self.assertLess(hz_error, 5)
        self.assertIsNone(report["passed"])
        print(f"Simulated alignment error: {sample_error:.8g} samples, {hz_error:.8g} Hz")

    def test_cmake_modem(self):
        build = self.directory / "build"
        subprocess.run(["cmake", "-S", ROOT/"tests/world", "-B", build], check=True, timeout=60)
        subprocess.run(["cmake", "--build", build], check=True, timeout=60)
        n = 1_000_000
        # Every QPSK value is exactly representable. Independent vectorized
        # expression for the C++ symbol stream, in wire order.
        index = np.arange(n)
        expected = np.where(index % 7 < 3, .25, -.25) + 1j*np.where(index % 11 < 6, .25, -.25)
        expected_bytes = expected.astype("<c8").tobytes()
        for iteration in range(2):
            world = World(seed=333, trace_samples=0)
            tx = world.add_radio(sample_rate=2e6)
            rx = world.add_radio(sample_rate=2e6)
            world.connect(tx, rx)
            capture = self.directory / f"received-{iteration}.cf32"
            with subprocess.Popen([build/"pilot_modem", capture], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE) as client:
                timer = threading.Timer(30, client.kill)
                timer.start()
                try:
                    stats = world_pipe.serve(world, tx, rx, client.stdout, client.stdin)
                    self.assertEqual(client.wait(timeout=5), 0)
                finally:
                    timer.cancel()
                    if client.poll() is None:
                        client.kill()
            self.assertEqual(stats, {"sent": n, "received": n, "simulated_time": .5})
            actual = capture.read_bytes()
            self.assertTrue(actual == expected_bytes, "Simulator changed the transmitted symbol stream")
            print("Simulated CMake modem RX SHA256", hashlib.sha256(actual).hexdigest())

    def test_ready_mutation(self):
        fixture = ROOT / "examples/cocotb/rf_world_iq"
        vectors = self.directory / "vectors"
        seed = 109
        subprocess.run([sys.executable, fixture/"generate.py", vectors, "--seed", str(seed)],
                       check=True, timeout=30)
        for name in ("control", "ready_stuck_high"):
            work = self.directory / name
            work.mkdir()
            for filename in ("Makefile", "test_iq_half.py", "iq_half.sv"):
                shutil.copyfile(fixture / filename, work / filename)
            rtl = work / "iq_half.sv"
            if name != "control":
                source = rtl.read_text()
                self.assertEqual(source.count("!m_valid || m_ready"), 1)
                rtl.write_text(source.replace("!m_valid || m_ready", "1'b1"))
            proc = subprocess.run(["make", "SIM=icarus", f"VECTOR_DIR={vectors}"], cwd=work,
                                  env={**os.environ, "COCOTB_RANDOM_SEED": str(seed)},
                                  capture_output=True, text=True, timeout=60)
            log = proc.stdout + proc.stderr
            self.assertTrue((work/"results.xml").exists(), log)
            results = ElementTree.parse(work/"results.xml")
            self.assertEqual(len(results.findall(".//testcase")), 1)
            self.assertIsNone(results.find(".//skipped"))
            self.assertEqual(results.find(".//property[@name='random_seed']").get("value"), str(seed))
            failure = results.find(".//failure")
            if name == "control":
                self.assertEqual(proc.returncode, 0, log)
                self.assertIsNone(failure)
                self.assertIn(f"Compared 1000 samples with seed {seed}", log)
            else:
                self.assertNotEqual(proc.returncode, 0, log)
                self.assertIsNotNone(failure, log)
                message = failure.get("error_msg")
                self.assertRegex(message, rf"unstable while stalled at cycle \d+, seed {seed}")
                print("Simulated ready mutation rejected:", message)


if __name__ == "__main__":
    unittest.main()
