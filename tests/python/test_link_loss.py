"""Simulated FluxBot One outages. No hardware measurements."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.link_loss import Receiver, simulate


class LinkLoss(unittest.TestCase):
    def test_epoch_and_order(self):
        rx = Receiver()
        self.assertTrue(rx.accept(0, 5))
        self.assertFalse(rx.accept(0, 5))
        self.assertFalse(rx.accept(0, 4))
        rx.reconnect()
        self.assertFalse(rx.accept(0, 999))
        self.assertFalse(rx.accept(2, 1))
        self.assertTrue(rx.accept(1, 0))
        self.assertFalse(rx.accept(0, 1000))

    def test_limits_and_replay(self):
        first = simulate(482)
        # Frame at 230 ms has 8 ms latency across the 234 ms cut.
        self.assertEqual((first.cut_ms, first.resume_ms, first.lost), (234, 490, 6))
        self.assertEqual(first.accepted_ms[-1], 218)
        self.assertEqual(first.rejected_stale, 2)
        self.assertEqual(first.stop_ms, 140)
        self.assertAlmostEqual(first.travel_m, .06178380623835533, places=10)
        self.assertEqual(first, simulate(482))
        self.assertNotEqual(first, simulate(483))
        self.assertFalse(simulate(482, max_ms=1).passed)
        self.assertFalse(simulate(482, max_m=.001).passed)
        for kwargs in (dict(seed=-1), dict(seed=True), dict(seed=0, max_m=float("inf")),
                       dict(seed=0, max_ms=-1)):
            with self.assertRaises(ValueError):
                simulate(**kwargs)

    def test_thousand_outages(self):
        cuts, lengths, delays = set(), set(), set()
        losses = 0
        for seed in range(1000):
            r = simulate(seed, max_ms=165, max_m=.085)
            self.assertTrue(r.simulated and r.passed, r)
            self.assertGreater(r.initial_m_s, .3)
            self.assertLessEqual(r.stop_ms, 165)
            self.assertGreater(r.stop_ms, 0)
            self.assertLessEqual(r.travel_m, .085)
            self.assertGreater(r.travel_m, 0)
            self.assertEqual(r.trip_ms, r.accepted_ms[-1] + 45)
            self.assertTrue(r.cut_ms < r.trip_ms < r.cut_ms + r.stop_ms < r.resume_ms)
            self.assertTrue(all(t < r.cut_ms for t in r.accepted_ms))
            self.assertGreaterEqual(r.rejected_stale, 1)
            self.assertEqual(r.stale_duty, 0)
            self.assertGreater(r.fresh_duty, 0)
            cuts.add(r.cut_ms)
            lengths.add(r.resume_ms - r.cut_ms)
            delays.update(r.delays_ms)
            losses += r.lost
        self.assertGreater(len(cuts), 100)
        self.assertGreater(len(lengths), 50)
        self.assertGreater(len(delays), 4)
        self.assertGreater(losses, 100)
