"""Simulated RF acceptance checks for F-04 and F-05 against analytic references."""
import json
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import Experiment, World, channels


RATE = 1_000_000


def payload_snr(first):
    world = World(seed=17, trace_samples=0)
    tx, rx = world.add_radio(), world.add_radio()
    world.connect(tx, rx, channels.AWGN(10))
    tx.send(first.astype(complex))
    rx.receive(len(first))
    payload = np.ones(200_000, dtype=complex)
    tx.send(payload)
    noise = rx.receive(payload.size) - payload
    return -10 * np.log10(np.mean(abs(noise)**2))


def tone_gain(world):
    tone = np.exp(2j * np.pi * .4 * np.arange(4096))
    world["tx"].send(tone)
    interior = world["rx"].receive(len(tone))[256:-256]
    return 10 * np.log10(np.mean(abs(interior)**2))


def make_world(model):
    world = World(seed=5, trace_samples=0)
    tx = world.add_radio(name="tx", sample_rate=RATE)
    rx = world.add_radio(name="rx", sample_rate=RATE)
    world.connect(tx, rx, model)
    return world


def tone_world():
    return make_world(channels.TappedDelayLine([.5 / RATE], [1]))


class RFDefaultsTests(unittest.TestCase):
    def test_payload_snr_independent_of_first_burst(self):
        control = payload_snr(np.ones(1000))
        self.assertAlmostEqual(control, 10, delta=.1)
        for label, first in [("-20 dB", np.full(1000, .1)),
                             ("90% silence", np.r_[np.ones(100), np.zeros(900)])]:
            with self.subTest(first=label):
                observed = payload_snr(first)
                self.assertAlmostEqual(observed, 10, delta=.1)
                self.assertAlmostEqual(observed, control, delta=.1)

    def test_new_and_legacy_tone_gain(self):
        world = tone_world()
        self.assertAlmostEqual(tone_gain(world), 0, delta=.01)
        with tempfile.TemporaryDirectory() as directory:
            path = world.save(Path(directory) / "channel.json")
            data = json.loads(path.read_text())
            self.assertEqual(data["format"], "fluxbench.world.v4")
            self.assertAlmostEqual(tone_gain(World.load(path)), 0, delta=.01)
            # v1 and v2 omitted interpolation for linear tap delay. The
            # half-sample two-point interpolator has |H(f)| = |cos(pi*f)|.
            linear_gain = 20 * np.log10(abs(np.cos(.4 * np.pi)))
            del data["links"][0]["channel"]["interpolation"]
            path.write_text(json.dumps(data))
            self.assertAlmostEqual(tone_gain(World.load(path)), 0, delta=.01)
            for version in (2, 1):
                if version == 1:
                    data.pop("resampling")
                    for radio in data["radios"].values():
                        radio.pop("carrier_ppm")
                data["format"] = f"fluxbench.world.v{version}"
                path.write_text(json.dumps(data))
                loaded = World.load(path)
                self.assertAlmostEqual(tone_gain(loaded), linear_gain, delta=1e-10)
                loaded.save(path)
                self.assertEqual(json.loads(path.read_text())["links"][0]["channel"]["interpolation"],
                                 "linear")
                self.assertAlmostEqual(tone_gain(World.load(path)), linear_gain, delta=1e-10)

    def test_old_awgn_modes_survive_migration(self):
        with tempfile.TemporaryDirectory() as directory:
            path = make_world(channels.AWGN(10)).save(Path(directory) / "noise.json")
            data = json.loads(path.read_text())
            self.assertEqual(data["links"][0]["channel"].pop("snr_mode"), "active")
            # Missing noise modes must be interpreted using the file version.
            for version, mode, expected in [(1, "instantaneous", 10), (2, "average", 30), (3, "fixed", 10)]:
                data["format"] = f"fluxbench.world.v{version}"
                path.write_text(json.dumps(data))
                World.load(path).save(path)
                self.assertEqual(json.loads(path.read_text())["links"][0]["channel"]["snr_mode"], mode)
                world = World.load(path)
                tx, rx = world["tx"], world["rx"]
                tx.send(np.full(1000, .1, dtype=complex))
                rx.receive(1000)
                tx.send(np.ones(200_000, dtype=complex))
                noise = rx.receive(200_000) - 1
                self.assertAlmostEqual(-10 * np.log10(np.mean(abs(noise)**2)), expected, delta=.1)

    def test_sweep_removes_filter_latency_for_short_packets(self):
        # A limiting pure LOS has unit gain and zero physical delay. The
        # secondary diffuse tap still selects the causal fractional filter.
        los = channels.Rician(k_factor_db=400, delay_spread=.25 / RATE)
        # With zero excess delay and no Doppler, TDL reduces to an unknown
        # constant complex gain. Gain-corrected EVM must approach zero.
        flat = channels.TDLProfile("TDL-C", delay_spread=0, interpolation="bandlimited")
        result = Experiment(seed=42, packet_bits=32, sample_rate=RATE).sweep(
            channel=[los, flat], random_start_s=.0001, snr_db=300, trials=2).run()
        self.assertEqual(result.rows[0].bit_errors, 0)
        for trial in result.trials:
            self.assertIsNone(trial.error)
            self.assertEqual(trial.rx_samples, 32)
            self.assertIsNotNone(trial.evm)
            self.assertLess(trial.evm, 1e-10)
        self.assertTrue(all(t.filter_latency_samples == 64 for t in result.trials))

    def test_sweep_keeps_physical_delay(self):
        # Two discrete impulse arrivals at 0 and 1 sample. Tap gains are random,
        # but their support is deterministic for this static two-path model.
        packets = []

        def send(bits):
            return np.r_[.5, np.zeros(len(bits) - 1)]

        def receive(iq):
            packets.append(iq)
            return np.zeros(len(iq), dtype=int)

        two_path = channels.Rayleigh(delay_spread=.5 / RATE)
        results = Experiment(transmitter=send, receiver=receive, seed=7, packet_bits=16, sample_rate=RATE).sweep(
            channel=two_path, snr_db=300, trials=1).run()
        self.assertIsNone(results.trials[0].error)
        np.testing.assert_array_equal(np.flatnonzero(abs(packets[0]) > 1e-10), [0, 1])


if __name__ == "__main__":
    print("Simulated payload SNR (quiet first burst, 90% silence), half-sample tone gain:")
    print("%.6f dB, %.6f dB, %.6f dB" % (payload_snr(np.full(1000, .1)),
          payload_snr(np.r_[np.ones(100), np.zeros(900)]), tone_gain(tone_world())))
    unittest.main()
