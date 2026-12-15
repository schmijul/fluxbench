from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

from fluxbench.tunnel import LIGHT_SPEED, Tunnel, simulate_approach


class TunnelTest(unittest.TestCase):
    def test_reflection_lengths_and_line_of_sight(self):
        straight = Tunnel().paths(10, 2.45e9)
        self.assertEqual(straight[0].kind, "direct")
        self.assertAlmostEqual(straight[0].delay_s, 10 / LIGHT_SPEED)
        self.assertAlmostEqual(straight[1].length_m, np.hypot(10, 6))

        bend = Tunnel(bend_radius_m=55)
        self.assertEqual(bend.paths(110, 2.45e9)[0].kind, "bend")
        self.assertEqual(bend.paths(30, 2.45e9)[0].kind, "direct")
        with self.assertRaises(ValueError):
            bend.paths(200, 2.45e9)

    def test_noiseless_packet_rtt_recovers_straight_range(self):
        measurements = simulate_approach(Tunnel(wall_reflection=0), start_m=23,
                                         end_m=7, speed_m_s=8, snapshots=3,
                                         model="ideal", sample_rate=250e6, snr_db=None)
        self.assertEqual([row.time_s for row in measurements], [0, 1, 2])
        for row in measurements:
            self.assertTrue(row.line_of_sight)
            self.assertLess(abs(row.range_bias_m), 0.3)
            self.assertAlmostEqual(row.measured_rtt_s,
                                   row.outbound_s + row.inbound_s + 20e-6)

    def test_radio_limits_apply_to_both_legs(self):
        for model in ("b210", "libresdr-b220-mini"):
            with self.assertRaisesRegex(ValueError, "sample_rate"):
                simulate_approach(Tunnel(), model=model, sample_rate=100e6)
            rows = simulate_approach(Tunnel(), model=model, sample_rate=50e6)
            self.assertLess(abs(rows[-1].range_bias_m), 5)

    def test_bend_bias_transitions_to_los(self):
        bend = Tunnel(bend_radius_m=55)
        rows = simulate_approach(bend)
        self.assertEqual(rows, simulate_approach(bend))
        self.assertFalse(rows[0].line_of_sight)
        self.assertTrue(rows[-1].line_of_sight)
        self.assertGreater(rows[0].range_bias_m, 15)
        self.assertLess(abs(rows[-1].range_bias_m), 3)
        self.assertLess(rows[-1].measured_rtt_s, rows[0].measured_rtt_s)

    @unittest.skipUnless(sys.platform.startswith("linux") or sys.platform == "darwin",
                         "The launcher uses a POSIX shell")
    def test_launcher_writes_a_new_report_offline(self):
        import os
        import shutil
        import subprocess
        import tempfile

        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            for name in ("examples", "python"):
                (folder / name).symlink_to(root / name, target_is_directory=True)
            shutil.copy(root / "tunnel", folder)
            (folder / "python3").write_text('#!/bin/sh\nexec "$TEST_PYTHON" "$@"\n')
            (folder / "python3").chmod(0o755)
            (folder / "open").write_text("#!/bin/sh\nexit 0\n")
            (folder / "open").chmod(0o755)
            env = dict(os.environ, PATH=work + os.pathsep + os.environ["PATH"],
                       TEST_PYTHON=sys.executable,
                       DISPLAY="", WAYLAND_DISPLAY="", PIP_NO_INDEX="1")
            subprocess.run(["./tunnel", "--snapshots", "3"], cwd=folder, env=env,
                           stdout=subprocess.PIPE, check=True)
            output, = (folder / ".fluxbench").glob("tunnel-*/report.html")
            self.assertNotIn("__TUNNEL_DATA__", output.read_text(encoding="utf-8"))
            self.assertEqual(len(output.with_name("measurements.csv").read_text().splitlines()), 7)
