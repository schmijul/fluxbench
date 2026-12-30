import json
from pathlib import Path
import sys
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import channels


class ChannelTests(unittest.TestCase):
    def test_ideal_copies_and_validates_input(self):
        iq = np.arange(8, dtype=np.complex128)
        model = channels.Ideal()
        output = model.process(iq, sample_rate=10, time=0, rng=None)
        np.testing.assert_array_equal(output, iq)
        self.assertFalse(np.shares_memory(output, iq))
        with self.assertRaises(ValueError):
            model.process(iq, sample_rate=0, time=0, rng=None)
        with self.assertRaises(ValueError):
            model.process(iq[None, :], sample_rate=10, time=0, rng=None)

    def test_awgn_power_and_circularity(self):
        model = channels.AWGN(20)
        iq = np.ones(100_000, dtype=complex)
        noise = model.process(iq, sample_rate=1e6, time=0, rng=np.random.default_rng(42)) - iq
        self.assertAlmostEqual(np.mean(abs(noise) ** 2), 0.01, delta=0.0002)
        self.assertAlmostEqual(np.var(noise.real), np.var(noise.imag), delta=0.0001)
        self.assertAlmostEqual(abs(np.mean(noise)), 0, delta=0.001)

    def test_fractional_delay_and_gap(self):
        model = channels.TappedDelayLine([0.15], [2j], interpolation="linear")
        np.testing.assert_array_equal(
            model.process([1, 0], sample_rate=10, time=0, rng=None), [0, 1j]
        )
        np.testing.assert_array_equal(
            model.process([0], sample_rate=10, time=0.2, rng=None), [1j]
        )
        model.process([1], sample_rate=10, time=0.3, rng=None)
        np.testing.assert_array_equal(
            model.process([0, 0], sample_rate=10, time=0.5, rng=None), [1j, 0]
        )

    def test_model_round_trip_and_streaming(self):
        rate = 1000
        iq = np.random.default_rng(24).standard_normal(513) + 1j
        models = [
            channels.Ideal(),
            channels.AWGN(snr_db=12, signal_power=2),
            channels.Rayleigh(doppler_hz=47, delay_spread=0.003),
            channels.Rician(k_factor_db=6, doppler_hz=25, delay_spread=0.033, path_loss_db=85),
            channels.Nakagami(m=2, doppler_hz=7),
            channels.TappedDelayLine([0, 0.0034], [1 + 1j, 2j]),
            channels.MeasuredImpulse([1, 2j, -0.5], sample_rate=rate),
            channels.FreeSpace.from_positions((0, 0, 0), (0, 0, 400_000), 1e9),
            *(channels.TDLProfile(profile, delay_spread=0.001, doppler_hz=20)
              for profile in "ABCDE"),
            channels.MIMO([[1, channels.Rayleigh(doppler_hz=10)], [0.25j, 2]]),
        ]
        for model in models:
            config = json.loads(json.dumps(model.to_dict()))
            clone = channels.from_dict(config)
            self.assertEqual(clone.to_dict(), config)
            x = np.stack((iq, iq.conj())) if isinstance(model, channels.MIMO) else iq
            full = model.process(x, sample_rate=rate, time=0.1, rng=np.random.default_rng(7))
            rng = np.random.default_rng(7)
            pieces = [
                clone.process(x[..., start:stop], sample_rate=rate, time=0.1 + start / rate, rng=rng)
                for start, stop in ((0, 7), (7, 42), (42, 513))
            ]
            with self.subTest(model=type(model).__name__):
                np.testing.assert_allclose(np.concatenate(pieces, axis=-1), full, atol=1e-12)

    def test_free_space_friis_and_delay(self):
        distance = 299_792_458 / 1000
        frequency = 1_000_250
        model = channels.FreeSpace(distance, frequency, tx_gain_db=6, rx_gain_db=4, interpolation="linear")
        output = model.process([1, 0, 0], sample_rate=1000, time=0, rng=None)
        expected = 10 ** 0.5 * (299_792_458 / frequency) / (4 * np.pi * distance)
        np.testing.assert_allclose(output, [0, -1j * expected, 0], atol=1e-16)

    def test_normalized_tdl_power_and_delay_spread(self):
        spread = 100e-9
        for profile in "ABCDE":
            model = channels.TDLProfile(profile, delay_spread=spread)
            power = abs(model.gains) ** 2
            mean = np.dot(power, model.delays)
            rms = np.sqrt(np.dot(power, (model.delays - mean) ** 2))
            self.assertAlmostEqual(power.sum(), 1)
            # The rounded TDL-D table has a normalized RMS of 0.99372.
            reference = .99372 if profile == "D" else 1.0
            self.assertAlmostEqual(rms / spread, reference, delta=0.0003)

    def test_channel_estimate_and_mimo_mapping(self):
        tx = np.array([1, 2j, 3, 5j, 8, 13j])
        taps = np.array([1, 0.2 + 0.1j, -1j])
        rx = np.convolve(tx, taps)[:len(tx)]
        np.testing.assert_allclose(channels.estimate_impulse_response(tx, rx, len(taps)), taps)
        with self.assertRaises(ValueError):
            channels.estimate_impulse_response(np.zeros(4), np.zeros(4), 2)
        matrix = np.array([[1, 2j], [3j, 4], [0, 1]])
        model = channels.MIMO(matrix)
        inputs = np.stack((tx, rx))
        np.testing.assert_allclose(
            model.process(inputs, sample_rate=1e6, time=0, rng=np.random.default_rng(7)),
            matrix @ inputs,
        )


if __name__ == "__main__":
    unittest.main()
