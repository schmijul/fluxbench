"""Independent sample-clock fixtures. Driver input is entirely synthetic."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.streaming import Receiver, RxBlock, align_independent

RATE = 3.84e6
ORIGIN = 1700000000000000001


def packets(samples, clock, step=5341, *, rate=RATE, slip=0):
    channels = (5, 0)[:len(samples)]
    rx = Receiver("synthetic", clock, "internal", None, rate, channels,
                  (915e6,) * len(channels), (3.,) * len(channels))
    for pos in range(0, samples.shape[1], step):
        time_ns = ORIGIN + (10**12 if clock == "b" else 0) + round(pos * 1e9 / rate)
        yield RxBlock(rx, pos, time_ns + (slip if pos else 0), samples[:, pos:pos+step])


@unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
class ClockTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import numpy as np
        cls.np = np
        # Independently generated continuous test source. Interpolate a
        # 64x oversampled random multitone, independent of the RX sinc filter.
        rng = np.random.default_rng(952)
        n = 8192
        spec = np.zeros(64 * n, complex)
        active = np.r_[1:3000, -3000:0]
        spec[active] = np.exp(2j * np.pi * rng.random(len(active)))
        cls.source = np.fft.ifft(spec) * (len(spec) / np.sqrt(len(active)))

    def waveform(self, indexes):
        phase = indexes * 64
        index = self.np.floor(phase).astype(int)
        delta = phase - index
        return (self.source[index % len(self.source)] * (1 - delta)
                + self.source[(index + 1) % len(self.source)] * delta)

    def test_one_million_samples_at_25_db(self):
        np = self.np
        rng = np.random.default_rng(703)
        n = 1_000_000
        axis = np.arange(n)
        pilot = self.waveform(axis)
        def noise():
            return 10**(-25/20) * (rng.normal(size=n) + 1j * rng.normal(size=n)) / np.sqrt(2)
        for ppm in (-50, -10, -1, 1, 10, 50):
            with self.subTest(ppm=ppm):
                initial = -83.49 if ppm < 0 else 109.325
                positions = (axis - initial) / (1 + ppm * 1e-6)
                received = self.waveform(positions)
                a = packets((pilot + noise())[None], 'a')
                b = packets(np.array([received, 1j * (received + noise())]), 'b', 3907)
                end = None
                count = 0
                squared = 0
                for block in align_independent(a, b, pilot_channels=(5, 0)):
                    start = block.reference.offset
                    if end is not None:
                        self.assertEqual(start, end)
                    self.assertEqual(block.receiver.clock_id, 'b')
                    self.assertEqual(block.reference.receiver.clock_id, 'a')
                    self.assertEqual(block.source_origin_ns, ORIGIN + 10**12)
                    self.assertEqual(block.reference.time_ns, ORIGIN + round(start * 1e9 / RATE))
                    self.assertAlmostEqual(block.drift_ppm, ppm, delta=.1)
                    self.assertLess(block.residual_rms, .1)
                    self.assertGreater(block.min_correlation, .97)
                    self.assertEqual(block.samples.shape, (2, block.reference.samples.shape[1]))
                    end = start + block.samples.shape[1]
                    error = (block.lag_samples + np.arange(end-start)*block.drift_ppm*1e-6
                             - (initial + ppm * 1e-6 * axis[start:end]))
                    squared += np.sum(error**2)
                    count += len(error)
                    # Validate actual resampling against the noise-free signal,
                    # independently of the estimator's reported drift.
                    rms = np.sqrt(np.mean(abs(block.samples[0] - pilot[start:end])**2))
                    self.assertLess(rms, .03)
                self.assertGreater(count, n - 250)
                self.assertLess(np.sqrt(squared / count), .1)

    def test_lock_loss_and_invalid_streams(self):
        np = self.np
        pilot = self.waveform(np.arange(100000))[None]
        def try_bad(data, **options):
            return list(align_independent(packets(pilot, 'a'), packets(data, 'b', **options)))
        for data in (np.zeros_like(pilot), np.ones_like(pilot), np.roll(pilot, 1800)):
            with self.assertRaisesRegex(OSError, "lock"):
                try_bad(data)
        bad = pilot.copy()
        bad[:, 80000:] = 0
        with self.assertRaisesRegex(OSError, "lock"):
            try_bad(bad)
        with self.assertRaisesRegex(OSError, "discontinuity"):
            try_bad(pilot, slip=500)
        with self.assertRaisesRegex(ValueError, "nominal"):
            try_bad(pilot, rate=1e6)
        with self.assertRaisesRegex(OSError, "ended"):
            try_bad(pilot[:, :50000])
        with self.assertRaisesRegex(ValueError, "pilot"):
            list(align_independent([], [], pilot_channels=(0,)))
        with self.assertRaisesRegex(ValueError, "window"):
            list(align_independent([], [], window=1))

    def test_periodic_peak_and_excess_drift(self):
        np = self.np
        axis = np.arange(60000)
        periodic = np.exp(2j * np.pi * axis / 12)[None]
        with self.assertRaisesRegex(OSError, 'Ambiguous'):
            list(align_independent(packets(periodic, 'a'), packets(periodic, 'b')))
        with self.assertRaisesRegex(OSError, 'drift'):
            list(align_independent(packets(self.waveform(axis)[None], 'a'),
                                   packets(self.waveform(axis / 1.00005)[None], 'b'), max_ppm=10))

    def test_bounded_lookahead_and_filter_edges(self):
        np = self.np
        wave = self.waveform(np.arange(90000))[None]
        def continuous(clock):
            for packet in packets(wave, clock):
                if packet.offset > 81920:
                    self.fail("Iterator consumed beyond the first window and guard")
                yield packet
        b = next(align_independent(continuous('a'), continuous('b')))
        self.assertEqual(b.reference.offset, 16)
        self.assertEqual(b.drift_ppm, 0)
        np.testing.assert_array_equal(b.reference.samples, b.samples)


if __name__ == '__main__':
    unittest.main()
