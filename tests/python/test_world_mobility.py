from pathlib import Path
import json
import unittest
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")
from fluxbench.mobility import MovingLink, Trajectory


class MobilityTest(unittest.TestCase):
    def test_roundtrip_and_blocks(self):
        tx = Trajectory([0, 1], [[0, 0, 1], [1, 0, 1]])
        rx = Trajectory([0], [[10, 0, 1]])
        link = MovingLink(tx, rx, 1e9, ground_bounce=True)
        other = MovingLink.from_dict(json.loads(json.dumps(link.to_dict())))
        x = np.ones(20, complex)
        whole = link.process(x, sample_rate=1e6, time=0, rng=None)
        blocks = np.concatenate([other.process(x[:7], sample_rate=1e6, time=0, rng=None),
                                 other.process(x[7:], sample_rate=1e6, time=7e-6, rng=None)])
        np.testing.assert_allclose(whole, blocks)
        self.assertEqual(whole.shape, x.shape)
        self.assertTrue(np.all(np.isfinite(whole)))

    def test_free_space_and_delay(self):
        link = MovingLink(Trajectory([0], [[0, 0, 0]]), Trajectory([0], [[10, 0, 0]]), 1e9)
        result = link.process(np.ones(4), sample_rate=1e6, time=0, rng=None)
        self.assertAlmostEqual(abs(result[-1]), 299792458 / 1e9 / (4 * np.pi * 10))
        self.assertLess(abs(result[0]), abs(result[-1]))

    def test_doppler_phase(self):
        c = 299792458.0
        frequency = 1e9
        tx = Trajectory([0], [[0, 0, 0]])
        rx = Trajectory([0, 1], [[100, 0, 0], [110, 0, 0]])
        link = MovingLink(tx, rx, frequency)
        y = link.process(np.ones(100), sample_rate=1000, time=0, rng=None)
        expected = np.exp(-2j * np.pi * 10 / 1000 * frequency / c)
        np.testing.assert_allclose(y[2:] / abs(y[2:]) / (y[1:-1] / abs(y[1:-1])), expected, atol=1e-11)

    def test_ground_reference(self):
        c = 299792458.0
        frequency = 1e9
        tx = Trajectory([0], [[0, 0, 2]])
        rx = Trajectory([0], [[10, 0, 3]])
        link = MovingLink(tx, rx, frequency, ground_bounce=True, reflection_coefficient=-0.5)
        y = link.process(np.ones(10), sample_rate=1e6, time=0, rng=None)
        wavelength = c / frequency
        def path(d):
            return wavelength / (4 * np.pi * d) * np.exp(-2j * np.pi * d / wavelength)
        np.testing.assert_allclose(y[-1], path(np.sqrt(101)) - 0.5 * path(np.sqrt(125)))

    def test_long_stream_and_invalid(self):
        tx = Trajectory([0], [[0, 0, 0]])
        rx = Trajectory([0], [[100, 0, 0]])
        link = MovingLink(tx, rx, 1e9)
        for i in range(100):
            link.process(np.ones(1000), sample_rate=1e6, time=i / 1000, rng=None)
        self.assertLessEqual(len(link._history), 3)
        with self.assertRaises(ValueError):
            link.process([np.nan], sample_rate=1e6, time=0.1, rng=None)
        with self.assertRaises(ValueError):
            MovingLink(tx, tx, 1e9).process([1], sample_rate=1e6, time=0, rng=None)
