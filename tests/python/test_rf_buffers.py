"""Bound transient buffers without making wall-clock speed a test condition."""
import math
import tracemalloc
import unittest

import numpy as np

from fluxbench import channels, devices


class BufferTests(unittest.TestCase):
    def assert_peak(self, operation, limit):
        tracing = tracemalloc.is_tracing()
        if not tracing:
            tracemalloc.start()
        try:
            tracemalloc.reset_peak()
            baseline = tracemalloc.get_traced_memory()[0]
            result = operation()
            peak = tracemalloc.get_traced_memory()[1] - baseline
        finally:
            if not tracing:
                tracemalloc.stop()
        self.assertLess(peak, limit)
        return result

    def test_gaussian_pairs_fit_one_complex_buffer(self):
        shape = (8192, 16)
        rng = np.random.default_rng(42)
        ref = np.random.default_rng(42)
        pairs = ref.standard_normal((*shape, 2))
        expected = (pairs[..., 0] + 1j*pairs[..., 1]) / np.sqrt(2.)
        # Allow 256 KiB for ufunc buffers and bookkeeping.
        actual = self.assert_peak(lambda: channels._complex_normal(rng, shape),
                                  expected.nbytes + 256*1024)
        self.assertEqual(actual.tobytes(), expected.tobytes())
        self.assertEqual(rng.random(), ref.random())

    def test_rotation_fits_one_real_and_one_complex_buffer(self):
        radio = devices.Device().configure(sample_rate=20e6, frequency=915e6, clock_ppm=20)
        data = np.random.default_rng(7).standard_normal(262144).view(complex)
        data.flags.writeable = False
        for direction, sign in (("rx", -1j), ("tx", 1j)):
            result = self.assert_peak(lambda: radio._oscillator(data, .125, direction, None),
                                      data.nbytes * 3 // 2 + 256*1024)
            t = .125 + np.arange(data.size) / (20e6 * (1 + 20e-6))
            angle = 2 * math.pi * (915e6 * 20 * 1e-6) * t
            self.assertEqual(result.tobytes(), (data * np.exp(sign * angle)).tobytes())

    def test_seeded_noise_is_partition_independent(self):
        for seed in (0, 7, 973):
            rng = np.random.default_rng(seed)
            parts = [channels._complex_normal(rng, (n,)) for n in (1, 100, 3000, 5091)]
            pairs = np.random.default_rng(seed).standard_normal((8192, 2))
            expected = (pairs[:, 0] + 1j*pairs[:, 1]) / np.sqrt(2.)
            self.assertEqual(np.concatenate(parts).tobytes(), expected.tobytes())

    def test_irregular_blocks_keep_the_original_phase_expression(self):
        radio = devices.Device().configure(sample_rate=20e6, frequency=915e6, clock_ppm=20)
        rate = 20e6 * (1 + 20e-6)
        for blocks in ((8192,), (1, 100, 3000, 5091)):
            cursor = 0
            for n in blocks:
                time = cursor / rate
                source = np.full(n, .5 - .125j)
                angle = 2 * math.pi * 18300 * (time + np.arange(n) / rate)
                expected = source * np.exp(-1j * angle)
                actual = radio.receive(source, time=time, rng=None)
                np.testing.assert_array_equal(actual.view(np.uint64), expected.view(np.uint64))
                cursor += n

    def test_external_rng_can_return_borrowed_samples(self):
        pairs = np.arange(20., dtype=float).reshape(10, 2)[::2]
        pairs.flags.writeable = False

        class Borrowed:
            def standard_normal(self, shape):
                return pairs

        iq = np.arange(5, dtype=complex)
        model = channels.AWGN(snr_db=20, signal_power=1.)
        actual = model.process(iq, sample_rate=1e6, time=0., rng=Borrowed())
        expected = iq + .1 * ((pairs[:, 0] + 1j*pairs[:, 1]) / np.sqrt(2.))
        np.testing.assert_array_equal(actual, expected)
