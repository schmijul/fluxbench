"""Driver contract tests with synthetic sample streams. No radio required."""
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace as NS
import importlib.util

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import acquire_soapy, acquire_uhd, read_meter, run_ofdm


class InstrumentTest(unittest.TestCase):
    def test_scpi(self):
        meter = Mock()
        meter.query.side_effect = ["Vendor,Meter", "2.344", "Meter", "9.99E37"]
        self.assertEqual(read_meter(meter)["reading"], 2.344)
        with self.assertRaises(ValueError):
            read_meter(meter)
        with self.assertRaises(ValueError):
            read_meter(meter, "unsupported")

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
    def test_soapy_frame_and_overflow(self):
        import numpy
        config = dict(channel="ideal", fft=128, cp=16, symbols=4)
        frame = run_ofdm(config, traces=True)["tx"]
        device = Mock()
        device.getSampleRate.return_value = 20e6
        device.activateStream.return_value = 0
        pos = 0

        def read(stream, channels, n, timeoutUs):
            nonlocal pos
            received = min(n, 41)
            channels[0][:received] = frame[pos:pos+received]
            pos += received
            return NS(ret=received)

        device.readStream.side_effect = read
        with patch.dict(sys.modules, SoapySDR=NS(SOAPY_SDR_RX=1, SOAPY_SDR_CF32="CF32")):
            capture = acquire_soapy(device, len(frame))
            self.assertEqual(capture.evaluate(config)["measured"]["ber"], 0)
            with self.assertRaises(ValueError):
                capture.evaluate(dict(config, sampleRate=2e6))
            device.readStream.side_effect = None
            device.readStream.return_value = NS(ret=-4)
            with self.assertRaises(OSError):
                acquire_soapy(device, 100)
            self.assertEqual(device.closeStream.call_count, 2)
            self.assertEqual(device.deactivateStream.call_count, 2)

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
    def test_uhd_metadata(self):
        import numpy
        driver = Mock()
        device = Mock()
        streamer = device.get_rx_stream.return_value
        driver.types.RXMetadataErrorCode.none = 0
        driver.types.RXMetadata.return_value.error_code = 0

        def receive(block, meta, remaining):
            block.fill(1j)
            return block.size

        streamer.recv.side_effect = receive
        with patch.dict(sys.modules, uhd=driver):
            capture = acquire_uhd(device, 16390, channel=1)
            self.assertEqual(capture.samples[-1], 1j)
            self.assertEqual(driver.usrp.StreamArgs.return_value.channels, [1])
            self.assertEqual(driver.types.StreamCMD.return_value.num_samps, 16390)
            driver.types.RXMetadata.return_value.error_code = 1
            driver.types.RXMetadata.return_value.strerror.return_value = "overflow"
            with self.assertRaises(OSError):
                acquire_uhd(device, 10)
