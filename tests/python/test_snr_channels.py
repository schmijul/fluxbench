"""Simulated channel SNR checks using a constant-envelope input and variance."""
from pathlib import Path
import json
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import World, channels


N = 100_000
RATE = 1_000_000


def noise_db(samples):
    # With a static, flat fade, a constant input gives a constant received
    # phasor plus noise. Removing the sample mean eliminates the unknown fade.
    # Complex variance estimates total additive I+Q noise power in mW.
    return 10 * np.log10(np.var(samples, ddof=1))


def radios(model):
    world = World(seed=77, trace_samples=0)
    tx, rx = world.add_radio(sample_rate=RATE), world.add_radio(sample_rate=RATE)
    world.connect(tx, rx, model)
    return tx, rx


class ActivePowerTests(unittest.TestCase):
    def test_fading_reference_is_independent_of_previous_bursts(self):
        for kind in (channels.Rayleigh, channels.Rician):
            for label, first in (("unit", np.ones(1000)),
                                 ("quiet", np.full(1000, .1)),
                                 ("90% silence", np.r_[np.ones(100), np.zeros(900)])):
                with self.subTest(model=kind.__name__, first=label):
                    tx, rx = radios(kind(snr_db=10))
                    tx.send(first)
                    rx.receive(len(first))
                    tx.send(np.ones(N), at=(len(first) + 127) / RATE)
                    payload = rx.receive(127 + N)[127:]
                    measured = noise_db(payload)
                    print(f"Simulated {kind.__name__}, {label} first, noise {measured:.6f} dBm")
                    # Unit mean power before fading, 0 dB path loss.
                    self.assertAlmostEqual(measured, -10, delta=.1)

    def test_v3_implicit_and_explicit_references_survive_resaving(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            mode = "fixed" if kind is channels.AWGN else "average"
            for explicit in (True, False):
                with self.subTest(model=kind.__name__, explicit=explicit), tempfile.TemporaryDirectory() as d:
                    tx, rx = radios(kind(snr_db=10))
                    path = tx.world.save(Path(d) / "scenario.json")
                    doc = json.loads(path.read_text())
                    doc["format"] = "fluxbench.world.v3"
                    channel = doc["links"][0]["channel"]
                    if explicit:
                        channel["snr_mode"] = mode
                    else:
                        channel.pop("snr_mode")
                    path.write_text(json.dumps(doc, indent=2) + "\n")
                    original = path.read_bytes()
                    with self.assertWarnsRegex(UserWarning, "signal_power"):
                        World.load(path).save(path)
                        restored = World.load(path)
                    if explicit:
                        # Old HDL replay hashes the exact scenario bytes.
                        self.assertEqual(path.read_bytes(), original)
                    restored[tx.name].send(np.full(100, .1))
                    restored[rx.name].receive(100)
                    restored[tx.name].send(np.ones(N))
                    expected = -10 if mode == "fixed" else -30
                    self.assertAlmostEqual(noise_db(restored[rx.name].receive(N)), expected, delta=.1)

    def test_explicit_received_power_keeps_one_noise_floor(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            options = {} if kind is channels.AWGN else {"path_loss_db": 7}
            tx, rx = radios(kind(snr_db=10, signal_power=.01, **options))
            for level in (.1, 1, 0):
                tx.send(np.full(N, level))
                self.assertAlmostEqual(noise_db(rx.receive(N)), -30, delta=.1)

    def test_non_unit_awgn_payload(self):
        tx, rx = radios(channels.AWGN(10))
        payload = np.full(N, .1j)
        tx.send(payload)
        noise = rx.receive(N) - payload
        snr = 10 * np.log10(.01 / np.mean(np.abs(noise)**2))
        print(f"Simulated AWGN at amplitude 0.1, payload SNR {snr:.6f} dB")
        self.assertAlmostEqual(snr, 10, delta=.1)

    def test_direct_call_excludes_idle_and_accounts_for_path_loss_once(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            with self.subTest(model=kind.__name__):
                loss = 0 if kind is channels.AWGN else 7
                model = kind(snr_db=10) if not loss else kind(snr_db=10, path_loss_db=loss)
                rng = np.random.default_rng(411)
                model.process(np.ones(100), sample_rate=RATE, time=0, rng=rng)
                packet = np.r_[np.zeros(N), np.full(N, .1j), np.zeros(2 * N)]
                active = model.process(packet, sample_rate=RATE, time=100 / RATE, rng=rng)[N:2*N]
                # -20 dBm active power minus path loss minus 10 dB SNR.
                self.assertAlmostEqual(noise_db(active), -20 - loss - 10, delta=.1)

    def test_single_read_spanning_two_different_power_bursts(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            with self.subTest(model=kind.__name__):
                tx, rx = radios(kind(snr_db=10))
                tx.send(np.full(N, .1))
                tx.send(np.ones(N), at=(N + 23) / RATE)
                capture = rx.receive(2 * N + 23)
                self.assertAlmostEqual(noise_db(capture[:N]), -30, delta=.1)
                self.assertAlmostEqual(noise_db(capture[-N:]), -10, delta=.1)

    def test_variable_envelope_reference_does_not_follow_read_boundaries(self):
        # One burst with two levels and idle intervals. Mean active power is
        # (0.1^2 + 0.3^2)/2 = 0.05, not the instantaneous sample power.
        packet = np.r_[np.zeros(N), np.full(N, .1j), np.zeros(N), np.full(N, .3)]
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            with self.subTest(model=kind.__name__):
                tx, rx = radios(kind(snr_db=10))
                tx.send(packet)
                whole = rx.world.fork()[rx.name].receive(4 * N)
                split = np.concatenate([rx.receive(n) for n in (N, N, N + 5, N - 5)])
                for active in (slice(N, 2*N), slice(3*N, 4*N)):
                    np.testing.assert_array_equal(whole[active], split[active])
                    self.assertAlmostEqual(noise_db(split[active]), 10*np.log10(.005), delta=.1)


if __name__ == "__main__":
    unittest.main()
