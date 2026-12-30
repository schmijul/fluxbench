"""Cross-component tests for the virtual RF scheduler and public SDK."""
from pathlib import Path
import sys
import tempfile
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
import fluxbench as fb


class WorldTests(unittest.TestCase):
    def setUp(self):
        self.w = fb.World(seed=2026)
        self.tx = self.w.add_radio(name="tx")
        self.rx = self.w.add_radio(name="rx")

    def test_schedule_interference_and_late_reader(self):
        second = self.w.add_radio(name="second")
        late = self.w.add_radio(name="monitor")
        self.w.connect(self.tx, self.rx)
        self.w.connect(second, self.rx)
        self.w.connect(second, late)
        self.tx.send([1, 2, 3], at=1e-6)
        second.send([5j, 6j], at=2e-6)
        np.testing.assert_array_equal(self.rx.receive(5), [0, 1, 2+5j, 3+6j, 0])
        with self.assertRaises(ValueError):
            second.send([0], at=0)
        second.send([7])
        np.testing.assert_array_equal(late.receive(6), [0, 0, 5j, 6j, 0, 7])
        np.testing.assert_array_equal(self.rx.receive(1), [7])
        self.assertAlmostEqual(self.w.time, 6e-6)
        self.assertFalse(second._bursts)

    def test_channel_tail_stream_and_state_fork(self):
        self.w.connect(self.tx, self.rx, fb.channels.MeasuredImpulse([1, 2, 3]))
        self.tx.send([1, 2])
        first = self.rx.receive(1)
        fork = self.w.fork()
        self.tx.send([4])
        np.testing.assert_array_equal(fork["rx"].receive(4), [4, 7, 6, 0])
        parts = [block["rx"] for block in self.w.stream(2, blocks=2)]
        np.testing.assert_array_equal(np.concatenate([first] + parts), [1, 4, 11, 14, 12])

    def test_mix_and_tuning_rejection(self):
        self.tx.configure(frequency=self.rx.frequency + 250000)
        outside = self.w.add_radio(frequency=self.rx.frequency + 2e6)
        self.w.connect(self.tx, self.rx)
        self.w.connect(outside, self.rx)
        self.tx.send(np.ones(4))
        outside.send(np.ones(4))
        np.testing.assert_allclose(self.w.run()["rx"], [1, 1j, -1, -1j], atol=1e-14)

    def test_rate_conversion_across_bursts(self):
        self.w.resampling = "linear"  # legacy exact ramp interpolation
        self.rx.configure(sample_rate=2e6)
        self.w.connect(self.tx, self.rx)
        self.tx.send([0, 1])
        self.tx.send([2, 3])
        iq = np.concatenate((self.rx.receive(3), self.rx.receive(5)))
        np.testing.assert_allclose(iq, [0, .5, 1, 1.5, 2, 2.5, 3, 1.5])

    def test_clock_error(self):
        self.w.resampling = "linear"  # legacy exact ramp interpolation
        self.rx.configure(clock_ppm=100, carrier_ppm=0)
        self.w.connect(self.tx, self.rx)
        self.tx.send(np.arange(10001))
        self.assertAlmostEqual(self.rx.receive(10002)[-1].real, 10000, places=6)

    def test_half_duplex_and_rx_only(self):
        radio = self.w.add_radio("hackrf", adc_bits=None, noise_figure_db=None,
                                 clock_ppm=0, rx_full_scale_dbm=0)
        rtl = self.w.add_radio("rtl-sdr")
        with self.assertRaises(ValueError):
            self.w.connect(rtl, radio)
        with self.assertRaises(ValueError):
            rtl.send([1])
        self.w.connect(self.tx, radio)
        self.tx.send([1, 1, 1, 1])
        radio.send([1, 1], at=1e-6)
        np.testing.assert_array_equal(radio.receive(4), [1, 0, 0, 1])

    def test_seed_reset_scenario_and_gui(self):
        tx = self.w.add_radio("usrp_b210", name="source", clock_ppm=0)
        self.rx.configure(gain=10)
        self.w.connect(tx, self.rx, fb.channels.Rician(doppler_hz=14, snr_db=10))
        self.w.connect(self.tx, self.rx, fb.MovingLink(
            fb.Trajectory([0], [[0, 0, 0]]), fb.Trajectory([0], [[1, 0, 0]]), 915e6))
        data = np.linspace(-.9, .9, 128)
        tx.send(data)
        expected = self.rx.capture(len(data))
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            other = fb.World.load(self.w.save(root / "model.json"))
            file = self.w.launch_gui(root / "plots.html", open_browser=False)
            self.assertIn("source", file.read_text(encoding="utf-8"))
        self.w.reset()
        for w in (self.w, other):
            w["source"].send(data)
            np.testing.assert_array_equal(expected.samples, w["rx"].receive(len(data)))
        self.assertEqual(expected.rate, self.rx.sample_rate)

    def test_mimo_and_bounded_traces(self):
        self.w.trace_samples = 3
        tx = [self.tx, self.w.add_radio()]
        rx = [self.rx, self.w.add_radio()]
        h = [[1, 1j], [1j, 1]]
        self.w.connect_mimo(tx, rx, h)
        for i, t in enumerate(tx):
            t.send(np.arange(5) * (i + 1))
        output = self.w.run()
        np.testing.assert_array_equal(output["rx"], np.arange(5) * (1 + 2j))
        np.testing.assert_array_equal(output[rx[1].name], np.arange(5) * (2 + 1j))
        for trace in self.w.inspect()["traces"]:
            self.assertEqual(trace["iq"].shape, (3,))
            self.assertAlmostEqual(trace["start"], 2e-6)

    def test_validation(self):
        with self.assertRaises(ValueError):
            self.w.connect(self.tx, fb.World().add_radio())
        with self.assertRaises(ValueError):
            self.w.add_radio(name="tx")
        for bad in ([], [np.nan], [[1]], [np.inf]):
            with self.assertRaises(ValueError):
                self.tx.send(bad)
        self.w.connect(self.tx, self.rx)
        self.tx.send([0, 1])
        with self.assertRaises(RuntimeError):
            self.tx.configure(gain=1)
        with self.assertRaises(ValueError):
            self.tx.send([2], at=1e-6)
        for count in (True, 1.1, -1, 0):
            with self.assertRaises(ValueError):
                self.rx.receive(count)
        self.w.reset()
        self.tx.configure(gain=0)

    def test_custom_streaming_channel(self):
        class ExternalSimulator(fb.Channel):
            def process(self, iq, *, time, sample_rate, rng):
                return iq * time * sample_rate
        self.w.connect(self.tx, self.rx, ExternalSimulator())
        self.tx.send(np.ones(4))
        np.testing.assert_array_equal(self.rx.receive(2), [0, 0])
        np.testing.assert_array_equal(self.rx.receive(2), [2, 2])

    def test_subsample_run_deadlines_do_not_drift(self):
        self.w.connect(self.tx, self.rx)
        self.tx.send(np.arange(16))
        parts = [self.w.run(duration=0.25e-6)["rx"] for _ in range(40)]
        np.testing.assert_array_equal(np.concatenate(parts), np.arange(10))
        self.assertAlmostEqual(self.w.time, 10e-6)
