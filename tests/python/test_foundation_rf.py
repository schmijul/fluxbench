"""Simulated RF acceptance examples with analytic references (F-08)."""
import json
import math
from pathlib import Path
import subprocess
import sys
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import Experiment, World, channels


def delayed_profile(*, snr_db, doppler_hz):
    return channels.TDLProfile("TDL-C", delay_spread=2.3e-6, doppler_hz=doppler_hz)


def encode(bits):
    # Alternate I and Q per sample to detect accidental packet start shifts.
    return (.5 - bits) * (1j ** (np.arange(bits.size) % 4))


def decode(iq):
    return (iq * ((-1j) ** (np.arange(iq.size) % 4))).real < 0


class FoundationRFTests(unittest.TestCase):
    def test_clock_and_fractional_tap_together(self):
        # The channel operates on the RX grid. The TX clock changes the tone
        # frequency, while the tap's physical delay is specified in seconds.
        rate, n = 1_000_000, 1536
        tone = np.exp(2j * np.pi * .4 * np.arange(n + 128))
        max_evm = 0
        for ppm in range(51):
            delay = 2 + ppm / 50
            w = World(seed=38, trace_samples=0)
            tx = w.add_radio(sample_rate=rate, clock_ppm=ppm, carrier_ppm=0)
            rx = w.add_radio(sample_rate=rate)
            w.connect(tx, rx, channels.TappedDelayLine([delay / rate], [1]))
            tx.send(tone)
            split = w.fork()
            full = rx.receive(n)
            other = split[rx.name]
            chunks = np.concatenate([other.receive(i) for i in [3, 10, 112, 256, n - 381]])
            np.testing.assert_allclose(full, chunks, rtol=0, atol=1e-12)
            phase = .4 * (1 + ppm * 1e-6) * (np.arange(n) - 64 - delay)
            error = (full - np.exp(2j * np.pi * phase))[220:-80]
            evm = np.sqrt(np.mean(abs(error)**2))
            self.assertLess(evm, .001, (ppm, delay))
            max_evm = max(max_evm, evm)
        print(f"Simulated combined clock/tap maximum RMS EVM {100*max_evm:.6f}%")

    def test_common_reference_carrier_and_drift_have_the_same_sign(self):
        # Two tones separate the common LO error (intercept) from sample
        # clock scaling (slope), independently of the radio rate property.
        fs = 1_000_000
        def freq(fraction):
            w = World(seed=41, trace_samples=0)
            tx = w.add_radio(frequency=2.4e9, sample_rate=fs, clock_ppm=20)
            rx = w.add_radio(frequency=2.4e9, sample_rate=fs)
            w.connect(tx, rx)
            tx.send(np.exp(2j * np.pi * fraction * np.arange(5300)))
            data = np.concatenate([rx.receive(k) for k in [901, 829, 3270]])[128:-128]
            return np.angle(np.vdot(data[:-1], data[1:])) * fs / (2 * np.pi)

        negative, positive = freq(-.25), freq(.25)
        offset = (negative + positive) / 2
        drift = ((positive - negative) / .5 - fs) / fs * 1e6
        self.assertAlmostEqual(offset, 48000, delta=5)
        self.assertAlmostEqual(drift, 20, delta=.01)
        print(f"Simulated two-tone offset {offset:.3f} Hz, drift {drift:.4f} ppm")

    def test_offset_modem_parallel_and_replay(self):
        exp = Experiment(transmitter=encode, receiver=decode, packet_bits=53,
                         sample_rate=250000, seed=613)
        exp.sweep(channel=[channels.Nakagami(m=3), delayed_profile],
                  snr_db=[3, 16], doppler_hz=14, carrier_offset_hz=[-75, 125],
                  random_start_s=.0004, trials=3)
        sequential = exp.run(processes=1)
        self.assertEqual(len(sequential.trials), 24)
        self.assertEqual(sequential.to_json(), exp.run(processes=4).to_json())
        for trial in sequential.trials:
            self.assertIsNone(trial.error)
            self.assertEqual(trial.bit_count, 53)
            self.assertEqual(exp.replay(trial), trial)

    def test_studio_awgn_and_receiver_penalty(self):
        # Exercise the actual Studio sweep and CSV calculation. The Gaussian
        # tail below uses libm independently of Studio's JS approximation.
        js = """
          import {sweep, defaults} from './dist/studio/ofdm.mjs';
          import {sweepRows} from './dist/studio/ber-theory.mjs';
          const result = {};
          for (const estimator of ['preamble', 'coherent']) {
            const config = {...defaults, estimator, channel:'awgn', modulation:4,
              symbols:700, correctCfo:false, seed:99};
            const rows = sweep(config, Array.from({length:11}, (_,i)=>i));
            result[estimator] = sweepRows({config, path:{kind:'baseband'}, sweep:rows});
          }
          console.log(JSON.stringify(result));
        """
        run = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT,
                             capture_output=True, check=True, text=True, timeout=60)
        rows = json.loads(run.stdout)
        def reference(db):
            return .5 * math.erfc(math.sqrt(10**(db/10) / 2))

        self.assertEqual(len(rows["coherent"]), 11)
        self.assertEqual(len(rows["preamble"]), 11)
        for db, (ideal, normal) in enumerate(zip(rows["coherent"], rows["preamble"])):
            self.assertEqual(ideal["snr"], db)
            self.assertEqual(normal["snr"], db)
            p = reference(db)
            sigma = math.sqrt(p * (1-p) / ideal["bits"])
            self.assertAlmostEqual(ideal["ber"], p, delta=5*sigma)
            self.assertAlmostEqual(ideal["theory"], p, delta=1e-7)
            self.assertIsNone(ideal["loss"])
            self.assertGreater(normal["loss"], 0)
            self.assertAlmostEqual(normal["ber"], reference(db - normal["loss"]), delta=1e-7)
        print("Simulated QPSK 10 dB", rows["coherent"][-1]["ber"], "theory", reference(10),
              "preamble receiver penalty (dB)", rows["preamble"][-1]["loss"])


if __name__ == "__main__":
    unittest.main()
