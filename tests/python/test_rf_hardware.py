"""Isolated theoretical checks for the RF World device effects."""
import math
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import World, devices


class HardwareTests(unittest.TestCase):
    def test_default_and_explicit_bypass(self):
        data = np.array([3j, 1-2j, -0.75, 0j])
        for radio in (devices.Device(), devices.Device().configure(
                phase_noise_std_rad=0, iq_gain_db=0, iq_phase_deg=0, tx_compression=0,
                tx_memory_s=0, adc_bits=None, dac_bits=None, agc_target_dbfs=None)):
            for process in (radio.transmit, radio.receive):
                np.testing.assert_array_equal(process(data, time=0, rng=None), data)
            self.assertNotIn("tx_memory_s", radio.to_dict())

    def test_phase_walk_sign_and_variance(self):
        sigma = 0.02
        radio = devices.Device().configure(phase_noise_std_rad=sigma)
        signal = np.ones(65536)
        increments = np.random.default_rng(42).standard_normal(len(signal)) * sigma
        for process, sign in ((radio.transmit, 1), (radio.receive, -1)):
            y = process(signal, time=0, rng=np.random.default_rng(42))
            steps = np.angle(y * np.conj(np.r_[1, y[:-1]]))
            np.testing.assert_allclose(steps, sign * increments, atol=1e-14)
            self.assertAlmostEqual(steps.var(), sigma**2, delta=0.02 * sigma**2)

    def test_iq_image_and_desired_tone(self):
        gain, phase = 1.25, 13
        radio = devices.Device().configure(iq_gain_db=20*math.log10(gain), iq_phase_deg=phase)
        tone = np.exp(2j*np.pi*np.arange(128)/128)
        q = gain * np.exp(1j*math.radians(phase))
        for process in (radio.transmit, radio.receive):
            spectrum = np.fft.fft(process(tone, time=0, rng=None))/128
            np.testing.assert_allclose(spectrum[[1, -1]], [(1+q)/2, (1-q)/2], atol=1e-14)

    def test_three_bit_saturation_and_ties(self):
        for direction, option in (("transmit", "dac_bits"), ("receive", "adc_bits")):
            radio = devices.Device().configure(**{option: 3})
            y = getattr(radio, direction)([-2+1j, .125-.375j, .625-.875j, .74-.76j],
                                          time=0, rng=None)
            np.testing.assert_array_equal(y, [-1+.75j, -.5j, .5-1j, .75-.75j])

    def test_agc_step_response(self):
        radio = devices.Device().configure(agc_target_dbfs=-20, sample_rate=1000,
                                           agc_time_constant_s=.005)
        # Exponential decay of excess mean square after a step from 1 to 0.25.
        signal = np.r_[1., np.full(32, .25j)]
        power = .25**2 + (1-.25**2)*np.exp(-np.arange(33)/5)
        np.testing.assert_allclose(radio.receive(signal, time=0, rng=None),
                                   .1*signal/np.sqrt(power), rtol=1e-14)

    def test_pa_exponential_power_step_and_recovery(self):
        # One-sample half-life, starting cold. Last sample follows two idle ticks.
        radio = devices.Device().configure(tx_compression=2, tx_memory_s=.001/math.log(2),
                                           sample_rate=1000)
        x = np.array([1j, 1, -1j, .5, .5])
        power = np.array([.5, .75, .875, .5625, .5625/8+.125])
        expected = x / np.sqrt(1+2*power)
        for split in (1, 2, 4):
            radio.reset()
            output = np.r_[radio.transmit(x[:split], time=0, rng=None),
                           radio.transmit(x[split:4], time=split/1000, rng=None),
                           radio.transmit(x[4:], time=.006, rng=None)]
            np.testing.assert_allclose(output, expected, rtol=1e-14)
        with self.assertRaises(ValueError):
            radio.configure(tx_memory_s=-1)

    def test_drifting_receiver_matches_original_sinc_on_gapped_bursts(self):
        world = World()
        tx = world.add_radio()
        rx = world.add_radio(clock_ppm=20, carrier_ppm=0)
        world.connect(tx, rx)
        x = np.random.default_rng(7).standard_normal(6000).view(complex)
        x[43:302] = 0
        tx.send(x[:43])
        tx.send(x[302:], at=302/tx.rate)
        positions = np.arange(len(x)) * (tx.rate/rx.rate)
        base = np.rint(positions).astype(int)
        taps = np.arange(-64, 65)
        weights = np.sinc((positions-base)[:, None]-taps)*np.kaiser(129, 8)
        weights /= weights.sum(axis=1, keepdims=True)
        samples = np.pad(x, 64)[base[:, None]+taps+64]
        expected = np.einsum("ij,ij->i", samples, weights)
        np.testing.assert_array_equal(rx.receive(len(x)), expected)

    def test_old_scenario_and_memory_roundtrip(self):
        old = dict(format="fluxbench.world.v4", seed=5,
                   radios={"tx": dict(tx_compression=2), "rx": {}},
                   links=[dict(tx="tx", rx="rx", channel={"type": "Ideal"})])
        samples = np.array([1+1j, 0, 0.1j])
        world = World.from_dict(old)
        world["tx"].send(samples)
        np.testing.assert_array_equal(world["rx"].receive(3),
                                      samples/np.hypot(1, math.sqrt(2)*abs(samples)))
        world.reset()
        world["tx"].configure(tx_memory_s=.0001)
        with tempfile.TemporaryDirectory() as folder:
            replay = World.load(world.save(Path(folder)/"scenario.json"))
        for model in (world, replay):
            model["tx"].send(samples)
        np.testing.assert_array_equal(world["rx"].receive(3), replay["rx"].receive(3))


if __name__ == "__main__":
    unittest.main()
