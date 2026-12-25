"""F-07 independent software simulations. No hardware measurements."""
import math
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import sys
import threading
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import World, channels, world_pipe
from fluxbench.modem_verification import exit_code, verify_modem_suite


class QuadratureEchoClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        compiler = shutil.which("g++") or shutil.which("c++")
        if not compiler:
            raise RuntimeError("F-07 requires a C++17 compiler")
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.binary = Path(tmp.name) / "quadrature_echo"
        subprocess.run([compiler, "-std=c++17", "-Wall", "-Wextra", "-Werror",
                        "-I", ROOT/"native/world", ROOT/"tests/world/quadrature_echo.cpp",
                        "-o", cls.binary], check=True, timeout=60)

    def test_inconsistent_peer_must_not_fabricate_or_discard_samples(self):
        def ok(count, tick=0):
            return struct.pack("<4sIIQ", b"FBW1", 0, count, tick)

        for mode, data in [
            ("unsolicited", ok(1, 1) + struct.pack("<ff", .25, -.5)),
            ("stop-pending", ok(1) + ok(0)),
            ("overflow", ok(5) + ok(1)),
        ]:
            with self.subTest(mode=mode):
                proc = subprocess.run([self.binary, mode], input=ok(5) + data,
                                      capture_output=True, timeout=5)
                self.assertEqual(proc.returncode, 0, "client accepted inconsistent sample counts")

    def test_complex_echo_across_frames(self):
        rate = 125000
        world = World(seed=17, trace_samples=0)
        tx, rx = (world.add_radio(sample_rate=rate) for _ in range(2))
        # Synthetic taps, checked by direct arithmetic in C++, no recorded data.
        world.connect(tx, rx, channels.MeasuredImpulse([.5, 0, .25j], sample_rate=rate))
        with subprocess.Popen([self.binary], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as peer:
            timer = threading.Timer(10, peer.kill)
            timer.start()
            try:
                stats = world_pipe.serve(world, tx, rx, peer.stdout, peer.stdin, capacity=5)
                self.assertEqual(peer.wait(timeout=5), 0)
            finally:
                timer.cancel()
                if peer.poll() is None:
                    peer.kill()
        self.assertEqual(stats["received"], 9)
        self.assertEqual(stats["sent"], 9)
        self.assertAlmostEqual(stats["simulated_time"], 9/rate, places=14)


def two_tone(bits):
    # Two orthogonal bins over a two-sample symbol. Power is 1/16.
    first = np.full(bits.size, .25j)
    return np.column_stack((first, first * (1.0 - 2*bits))).ravel()


def energy_detector(iq):
    a, b = iq[::2], iq[1::2]
    return np.abs(a-b) > np.abs(a+b)


class TwoToneVerificationTests(unittest.TestCase):
    def test_noncoherent_orthogonal_bfsk(self):
        def case(db):
            return dict(id=f"bfsk-{db}db", channel="awgn", snrDb=db, metric="ber",
                        threshold=.125, trials=1024, minTrials=1024, packetBits=256, seed=47)

        suite = dict(format="fluxbench-modem-verification", version=1, name="Two bins",
                     cases=[case(2), case(1)])
        report = verify_modem_suite(suite, transmitter=two_tone, receiver=energy_detector)
        self.assertEqual(exit_code(report), 1)
        self.assertEqual([x["status"] for x in report["cases"]], ["passed", "failed"])
        for entry in report["cases"]:
            # Orthogonal noncoherent BFSK, Eb/N0 = 2 * signal-to-noise power ratio.
            snr = 10 ** (entry["config"]["snrDb"] / 10)
            expected = .5 * math.exp(-snr)
            count = 1024 * 256
            self.assertEqual(entry["comparedBits"], count)
            self.assertEqual(entry["trialErrors"], 0)
            self.assertEqual(entry["boundMethod"], "independent-packet-empirical-bernstein")
            self.assertAlmostEqual(entry["observed"], expected,
                                   delta=5 * math.sqrt(expected * (1-expected) / count))
            self.assertLessEqual(expected, entry["upper95"])
            print(entry["id"], "simulated BER", entry["observed"], "theory", expected,
                  "upper95", entry["upper95"])


class ModemReportTests(unittest.TestCase):
    def test_short_tdl_burst_records_alignment_and_insufficient_evidence(self):
        # Eight bits are shorter than the causal interpolator's group delay.
        cases = [dict(id=channel.lower(), channel=channel, metric="ber", packetBits=8,
                      seed=32, minTrials=8, trials=8, snrDb=80, threshold=.01)
                 for channel in ("awgn", "TDL-E")]
        report = verify_modem_suite(dict(format="fluxbench-modem-verification",
                                         version=1, name="Short burst", cases=cases))
        self.assertEqual(report["version"], 3)
        self.assertEqual([x["filterLatencySamples"] for x in report["cases"]], [0, 64])
        self.assertEqual(exit_code(report), 2)
        for entry in report["cases"]:
            self.assertEqual(entry["comparedBits"], 64)
            self.assertEqual(entry["status"], "not checked")
            self.assertGreater(entry["upper95"], .01)
