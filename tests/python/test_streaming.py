"""Receive-only synthetic driver tests. No radios or external drivers required."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import sys
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.streaming import stream_soapy, stream_uhd, synchronized

EPOCH = 1_701_234_567_987_654_300
RATE = 20e6
CLOCK = "Synthetic PPS #1"
SOAPY = NS(SOAPY_SDR_RX=1, SOAPY_SDR_CF32="CF32", SOAPY_SDR_HAS_TIME=4, SOAPY_SDR_TIMEOUT=-1,
           SOAPY_SDR_END_BURST=2, SOAPY_SDR_END_ABRUPT=8)


def soapy_driver(step=3, *, start=EPOCH, slip=0, flags=4):
    device = Mock()
    device.getSampleRate.return_value = RATE
    device.getFrequency.side_effect = lambda direction, c: 915e6 + c
    device.getGain.side_effect = lambda direction, c: 10 + c
    device.getClockSource.return_value = "external"
    device.getTimeSource.return_value = "pps"
    device.activateStream.return_value = 0
    position = 0

    def read(handle, arrays, size, timeoutUs):
        nonlocal position
        n = min(size, step)
        timestamp = start + position * 50 + (slip if position else 0)
        for i, row in enumerate(arrays):
            row[:n] = [j + i*1j for j in range(position, position+n)]
        position += n
        return NS(ret=n, timeNs=timestamp, flags=flags)

    device.readStream.side_effect = read
    return device


class TimeSpec:
    def __init__(self, sec, frac):
        self.sec = sec
        self.frac = frac

    def get_full_secs(self):
        return self.sec

    def get_frac_secs(self):
        return self.frac


def uhd_driver(step=4):
    driver = Mock()
    driver.types.TimeSpec = TimeSpec
    driver.types.StreamMode = NS(start_cont="start", num_done="finite", stop_cont="stop")
    driver.types.StreamCMD.side_effect = lambda action: NS(action=action)
    driver.types.RXMetadataErrorCode = NS(timeout=1, none=0)
    driver.types.RXMetadata.return_value = NS(error_code=0, has_time_spec=True, out_of_sequence=False,
                                              end_of_burst=False, strerror=lambda: "test")
    device = Mock()
    device.get_rx_rate.return_value = RATE
    device.get_rx_freq.return_value = 915e6
    device.get_rx_gain.return_value = 10
    device.get_clock_source.return_value = "external"
    device.get_time_source.return_value = "pps"
    stream = device.get_rx_stream.return_value
    position = 0

    def read(samples, meta, timeout):
        nonlocal position
        n = min(samples.shape[1], step)
        sec, ns = divmod(EPOCH + position * 50, 1_000_000_000)
        meta.time_spec = TimeSpec(sec, ns / 1e9)
        for i, row in enumerate(samples):
            row[:n] = [j + i*1j for j in range(position, position+n)]
        position += n
        return n

    stream.recv.side_effect = read
    return driver, device, stream


class StreamConfigurationTest(unittest.TestCase):
    def test_validate_before_driver_access(self):
        for factory in (stream_uhd, stream_soapy):
            for bad in [dict(clock_id=""), dict(channels=[]), dict(channels=[1, 1]), dict(count=0),
                        dict(block_size=2_100_001, channels=(0, 1)), dict(start_ns=-1), dict(timeout=0)]:
                with self.assertRaises(ValueError), factory(None, **{**dict(clock_id=CLOCK), **bad}):
                    self.fail("Invalid configuration accepted")

    def test_rate_mismatch(self):
        with patch.dict(sys.modules, SoapySDR=SOAPY):
            device = soapy_driver()
            device.getSampleRate.side_effect = [20e6, 25e6]
            with self.assertRaisesRegex(ValueError, "same sample rate"), stream_soapy(
                    device, clock_id=CLOCK, channels=[0, 1]):
                self.fail("Different sample rates accepted")
            device.setupStream.assert_not_called()


@unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
class StreamingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Keep NumPy loaded when patch.dict restores the driver registry.
        import numpy

    def test_failed_activation(self):
        with patch.dict(sys.modules, SoapySDR=SOAPY):
            device = soapy_driver()
            device.activateStream.return_value = -2
            with self.assertRaisesRegex(OSError, "activate"), stream_soapy(device, clock_id=CLOCK):
                self.fail("Failed activation accepted")
            device.closeStream.assert_called_once()
            device.deactivateStream.assert_not_called()

    def test_timed_soapy_burst_and_channel_metadata(self):
        device = soapy_driver()
        with patch.dict(sys.modules, SoapySDR=SOAPY), stream_soapy(
                device, clock_id=CLOCK, start_ns=EPOCH, channels=(2, 1), count=7, block_size=5) as stream:
            blocks = list(stream)
        device.activateStream.assert_called_once_with(device.setupStream.return_value, 4, EPOCH, 7)
        device.closeStream.assert_called_once()
        device.deactivateStream.assert_called_once()
        self.assertEqual([x.offset for x in blocks], [0, 3, 6])
        self.assertEqual([x.time_ns for x in blocks], [EPOCH, EPOCH+150, EPOCH+300])
        self.assertEqual(blocks[0].receiver.clock_source, "external")
        self.assertEqual(blocks[0].samples.shape, (2, 3))
        self.assertEqual(list(blocks[0].recording(1).samples), [1j, 1+1j, 2+1j])
        self.assertEqual(blocks[0].recording(2).frequency, 915e6+2)
        self.assertEqual(blocks[-1].recording(1).gain, 11)
        self.assertEqual(blocks[-1].samples.shape, (2, 1))

    def test_continuous_stop_and_timestamp_failures(self):
        with patch.dict(sys.modules, SoapySDR=SOAPY):
            for opts, expected in [(dict(slip=50), "discontinuity"), (dict(slip=-50), "discontinuity"),
                                   (dict(start=EPOCH+50), "discontinuity"), (dict(flags=0), "timestamp"),
                                   (dict(flags=12), "abruptly"), (dict(flags=6), "end of RX burst")]:
                device = soapy_driver(**opts)
                with self.assertRaisesRegex(OSError, expected), stream_soapy(
                        device, clock_id=CLOCK, start_ns=EPOCH) as stream:
                    next(stream)
                    next(stream)
                device.closeStream.assert_called_once()
                device.deactivateStream.assert_called_once()
            device = soapy_driver()
            with stream_soapy(device, clock_id=CLOCK) as stream:
                next(stream)
            with self.assertRaises(StopIteration):
                next(stream)
            device.closeStream.assert_called_once()

    def test_missing_channel_write_and_timeout(self):
        def partial(stream, arrays, size, timeoutUs):
            arrays[0].fill(0)
            return NS(ret=size, flags=4, timeNs=EPOCH)

        for read, error in ((partial, ValueError), (lambda *a, **k: NS(ret=-1), TimeoutError)):
            device = soapy_driver()
            device.readStream.side_effect = read
            with self.assertRaises(error), patch.dict(sys.modules, SoapySDR=SOAPY), stream_soapy(
                    device, clock_id=CLOCK, channels=[0, 1]) as blocks:
                next(blocks)
            device.deactivateStream.assert_called_once()
            device.closeStream.assert_called_once()

    def test_fractional_clock_and_missing_samples(self):
        with patch.dict(sys.modules, SoapySDR=SOAPY):
            for missing in (0, 1):
                device = soapy_driver()
                device.getSampleRate.return_value = 30.72e6
                def packet(stream, arrays, size, timeoutUs):
                    offset = (device.readStream.call_count - 1) * size
                    for a in arrays:
                        a.fill(0j)
                    index = offset + (missing if offset else 0)
                    return NS(ret=size, flags=4, timeNs=EPOCH + round(index * 1e9 / 30.72e6))
                device.readStream.side_effect = packet
                with stream_soapy(device, clock_id=CLOCK, count=112, block_size=7) as stream:
                    if missing:
                        with self.assertRaisesRegex(OSError, "discontinuity"):
                            list(stream)
                    else:
                        self.assertEqual(len(list(stream)), 16)

    def test_uhd_continuous_and_timeout(self):
        driver, device, handle = uhd_driver()
        with patch.dict(sys.modules, uhd=driver), stream_uhd(device, clock_id=CLOCK, channels=(1, 3)) as stream:
            self.assertEqual(next(stream).samples.shape, (2,4))
            self.assertEqual(next(stream).time_ns, EPOCH+200)
            self.assertEqual(driver.usrp.StreamArgs.return_value.channels, [1, 3])
        self.assertEqual([c.args[0].action for c in handle.issue_stream_cmd.call_args_list], ["start", "stop"])
        for attr, value, error in (("error_code", 1, TimeoutError), ("out_of_sequence", True, OSError),
                                   ("has_time_spec", False, OSError)):
            driver, device, handle = uhd_driver()
            setattr(driver.types.RXMetadata.return_value, attr, value)
            with self.assertRaises(error), patch.dict(sys.modules, uhd=driver), stream_uhd(
                    device, clock_id=CLOCK, count=4) as stream:
                next(stream)
            self.assertEqual(handle.issue_stream_cmd.call_args.args[0].action, "stop")

    def test_cross_driver_alignment_without_resampling(self):
        driver, uhd, handle = uhd_driver()
        soapy = soapy_driver()
        opts = dict(count=9, clock_id=CLOCK, start_ns=EPOCH)
        with patch.dict(sys.modules, SoapySDR=SOAPY, uhd=driver), stream_soapy(
                soapy, **opts) as a, stream_uhd(uhd, **opts) as b:
            cmd = handle.issue_stream_cmd.call_args.args[0]
            self.assertEqual(cmd.action, "finite")
            self.assertFalse(cmd.stream_now)
            self.assertEqual(cmd.num_samps, 9)
            self.assertEqual(cmd.time_spec.sec, EPOCH // 1_000_000_000)
            self.assertAlmostEqual(cmd.time_spec.frac, (EPOCH % 1_000_000_000) / 1e9)
            pairs = list(synchronized(a, b))
        self.assertEqual([x.offset for x, _ in pairs], [0,3,4,6,8])
        for x,y in pairs:
            self.assertEqual(x.time_ns, y.time_ns)
            self.assertEqual(x.samples.tolist(), y.samples.tolist())
        self.assertEqual([z for x,_ in pairs for z in x.samples[0]], list(range(9)))

    def test_clock_mismatch_skew_and_short_source(self):
        with patch.dict(sys.modules, SoapySDR=SOAPY):
            for clock, start, count, error in [("Other", EPOCH, 8, ValueError),
                                               (CLOCK, EPOCH+50, 8, OSError),
                                               (CLOCK, EPOCH, 7, OSError)]:
                with self.assertRaises(error), stream_soapy(
                        soapy_driver(), clock_id=CLOCK, count=8) as a, stream_soapy(
                        soapy_driver(start=start), clock_id=clock, count=count) as b:
                    list(synchronized(a,b))
