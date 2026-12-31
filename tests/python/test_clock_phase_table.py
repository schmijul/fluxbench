"""Accuracy gates for the experimental clock benchmark, outside the World default."""
import unittest
from pathlib import Path
from runpy import run_path

import numpy as np

from fluxbench import World


class ClockPhaseTable(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = Path(__file__).resolve().parents[2] / "examples/python/benchmark_clocked_awgn.py"
        cls.phase_table = staticmethod(run_path(str(script))["phase_table"])

    def test_fractional_impulse_response(self):
        phases = np.linspace(-.5, .5, 401)[:, None]
        taps = np.arange(-64, 65)
        # Direct 129-tap Kaiser-windowed Shannon interpolation, including both ties.
        window = np.i0(8 * np.sqrt(1 - (taps / 64)**2)) / np.i0(8)
        exact = np.sinc(phases - taps) * window
        exact /= exact.sum(axis=1, keepdims=True)
        weights = self.phase_table()(np, phases[:, 0], 64)
        np.testing.assert_allclose(weights.sum(axis=1), 1, atol=1e-14, rtol=0)
        self.assertLess(np.max(abs(weights - exact)), .0001)

    def test_partition_and_tone(self):
        from unittest.mock import patch
        from fluxbench import streaming
        original = streaming._fractional_weights

        def capture(parts):
            world = World(seed=13)
            tx = world.add_radio(sample_rate=1e6)
            rx = world.add_radio(sample_rate=1e6, clock_ppm=50, carrier_ppm=0)
            world.connect(tx, rx)
            x = np.exp(2j*np.pi*.4*np.arange(25128))
            tx.send(x[:12000])
            tx.send(x[12000:])
            return np.concatenate([rx.receive(n) for n in parts])

        with patch.object(streaming, "_fractional_weights", self.phase_table()):
            full = capture([25000])
            split = capture([3, 2047, 10001, 1, 12948])
        self.assertIs(streaming._fractional_weights, original)
        np.testing.assert_array_equal(full, split)
        ideal = np.exp(2j*np.pi*.4*np.arange(25000)/1.00005)
        self.assertLess(np.sqrt(np.mean(abs(full[128:] - ideal[128:])**2)), .001)
