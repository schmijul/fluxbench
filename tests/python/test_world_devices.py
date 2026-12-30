"""SDR model behavior independent of the RF world scheduler."""
import json
from pathlib import Path
import sys
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import devices


class DeviceTests(unittest.TestCase):
    def test_ideal_identity(self):
        radio = devices.Device()
        iq = np.array([0j, 1 + 1j, 4 - 7j])
        np.testing.assert_array_equal(radio.transmit(iq, time=1.5, rng=None), iq)
        np.testing.assert_array_equal(radio.receive(iq, time=1.5, rng=None), iq)
        self.assertEqual(radio.stats, dict(tx_samples=3, rx_samples=3, tx_clipped=0, rx_clipped=0))

    def test_profiles_and_roundtrip(self):
        for model in devices.models():
            with self.subTest(model=model):
                radio = devices.Device(model).configure(gain=2.5, lo_offset_hz=250)
                config = json.loads(json.dumps(radio.to_dict(), allow_nan=False))
                self.assertEqual(devices.from_dict(config).to_dict(), config)
        self.assertTrue(devices.Device("HackRF One").half_duplex)
        self.assertFalse(devices.Device("USRP B205mini").half_duplex)
        self.assertFalse(devices.Device("RTL-SDR V4").can_tx)
        with self.assertRaisesRegex(ValueError, "receive-only"):
            devices.Device("RTL-SDR").transmit([], time=0, rng=None)
        with self.assertRaisesRegex(ValueError, "frequency"):
            devices.Device("Pluto").configure(frequency=50e6)
        radio = devices.Device("HackRF One")
        with self.assertRaisesRegex(ValueError, "sample_rate"):
            radio.configure(frequency=433e6, sample_rate=21e6)
        self.assertEqual(radio.frequency, 915e6)

    def test_libresdr_tuning_and_sample_rate_limits(self):
        nominal = devices.Device("LibreSDR B210 Mini")
        self.assertEqual(nominal.model, "libresdr-b210-mini")
        for freq in (70e6, 6e9):
            with self.assertRaisesRegex(ValueError, "frequency"):
                nominal.configure(frequency=freq)
        nominal.configure(frequency=325e6)
        nominal.configure(frequency=3.8e9)

        for model in ("LibreSDR B210 Mini Extended", "LibreSDR B220 Mini"):
            with self.subTest(model=model):
                radio = devices.Device(model)
                radio.configure(frequency=70e6, sample_rate=61.44e6)
                radio.configure(frequency=6e9)
                self.assertEqual((radio.profile.adc_bits, radio.profile.dac_bits), (12, 12))
                self.assertFalse(radio.half_duplex)
                with self.assertRaisesRegex(ValueError, "frequency"):
                    radio.configure(frequency=6e9 + 1)
                with self.assertRaisesRegex(ValueError, "sample_rate"):
                    radio.configure(sample_rate=61.44e6 + 1)

    def test_power_and_converter_scaling(self):
        radio = devices.Device().configure(gain=10, tx_full_scale_dbm=10, rx_full_scale_dbm=10,
                                           adc_bits=8, dac_bits=8)
        out = radio.transmit([0.5j, 2 - 2j], time=0, rng=None)
        np.testing.assert_allclose(out, [5j, 10 * (127 / 128 - 1j)])
        out = radio.receive([0.126j, -2 + 2j], time=0, rng=None)
        np.testing.assert_allclose(out, [0.125j, -1 + 127j / 128])
        self.assertEqual(radio.stats["tx_clipped"], 1)
        self.assertEqual(radio.stats["rx_clipped"], 1)

    def test_frequency_offset_and_sampling_clock(self):
        radio = devices.Device().configure(sample_rate=1e3, lo_offset_hz=250, clock_ppm=100, carrier_ppm=0)
        effective_rate = 1e3 * (1 + 100e-6)
        time = 2e-3
        iq = np.ones(8, dtype=complex)
        tx = radio.transmit(iq, time=time, rng=None)
        expected = np.exp(2j * np.pi * 250 * (time + np.arange(len(iq)) / effective_rate))
        np.testing.assert_allclose(tx, expected)
        np.testing.assert_allclose(radio.receive(tx, time=time, rng=None), iq)

    def test_agc_limits_gain_and_tracks_signal_level(self):
        radio = devices.Device().configure(agc_target_dbfs=-20, agc_max_gain_db=20)
        np.testing.assert_allclose(radio.receive([0.02] * 5, time=0, rng=None), 0.1)
        radio.reset()
        np.testing.assert_allclose(radio.receive([0.001] * 5, time=0, rng=None), 0.01)

    def test_filter_noise_and_oscillator_are_block_stable(self):
        cfg = devices.Device().configure(sample_rate=128e3, bandwidth_hz=5e3, noise_figure_db=12,
                                        phase_noise_std_rad=0.005, lo_offset_hz=50).to_dict()
        iq = np.full(120, 0.1 + 0.2j)
        for method in ("transmit", "receive"):
            with self.subTest(method=method):
                rng = np.random.default_rng(42)
                expected = getattr(devices.from_dict(cfg), method)(iq, time=0, rng=rng)
                rng = np.random.default_rng(42)
                process = getattr(devices.from_dict(cfg), method)
                actual = np.concatenate((process(iq[:37], time=0, rng=rng),
                                         process(iq[37:], time=37 / cfg["sample_rate"], rng=rng)))
                np.testing.assert_allclose(actual, expected, atol=1e-13)
                self.assertLess(abs(actual[0]), abs(iq[0]))


if __name__ == "__main__":
    unittest.main()
