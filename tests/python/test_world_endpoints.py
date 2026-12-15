"""Radio endpoint tests using fake driver handles and a local RF project."""
import importlib.util
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, call, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench.endpoints import WorkbenchChannel, open_radio


class VirtualEndpointTest(unittest.TestCase):
    def test_virtual_factory_uses_only_world(self):
        world = Mock()
        with patch("fluxbench.endpoints.importlib.import_module") as driver_import:
            radio = open_radio("virtual://usrp/b210", world=world, name="sender")
        world.add_radio.assert_called_once_with("b210", name="sender")
        self.assertIs(radio, world.add_radio.return_value)
        driver_import.assert_not_called()
        for uri in ("bad://radio", "virtual://b210", "virtual://usrp/b210/extra"):
            with self.subTest(uri=uri), self.assertRaises(ValueError):
                open_radio(uri, world=world)

    def test_libresdr_virtual_model_paths(self):
        world = Mock()
        for model in ("b210-mini", "b210-mini-extended", "b220-mini"):
            with self.subTest(model=model):
                with patch("fluxbench.endpoints.importlib.import_module") as driver_import:
                    radio = open_radio(f"virtual://libresdr/{model}", world=world, name="sender")
                world.add_radio.assert_called_with(f"libresdr-{model}", name="sender")
                self.assertIs(radio, world.add_radio.return_value)
                driver_import.assert_not_called()
        for uri in ("virtual://libresdr/b210", "virtual://libresdr/b210-mini/1"):
            with self.subTest(uri=uri), self.assertRaises(ValueError):
                open_radio(uri, world=world)
        with self.assertRaisesRegex(ValueError, "channel 0"):
            open_radio("virtual://libresdr/b210-mini", world=world, channel=1)

    @unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
    def test_libresdr_two_stream_world(self):
        import numpy as np
        from fluxbench import World

        world = World()
        settings = dict(tx_full_scale_dbm=0, rx_full_scale_dbm=0,
                        noise_figure_db=None, clock_ppm=0)
        tx = [open_radio("virtual://libresdr/b210-mini", world=world).configure(**settings)
              for _ in range(2)]
        rx = [open_radio("virtual://libresdr/b220-mini", world=world).configure(**settings)
              for _ in range(2)]
        world.connect_mimo(tx, rx, [[1, 1j], [1j, 1]])
        iq = np.arange(5) / 32
        tx[0].send(iq)
        tx[1].send(2 * iq)
        output = world.run()
        np.testing.assert_array_equal(output[rx[0].name], iq * (1 + 2j))
        np.testing.assert_array_equal(output[rx[1].name], iq * (2 + 1j))

    def test_missing_optional_driver(self):
        with patch.dict(sys.modules, SoapySDR=None):
            with self.assertRaisesRegex(ImportError, "SoapySDR Python bindings"):
                open_radio("soapy://")


@unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
class HardwareEndpointTest(unittest.TestCase):
    def test_uhd_configure_receive_and_tx_guard(self):
        import numpy as np

        driver = Mock()
        device = Mock()
        driver.types.RXMetadata.return_value.error_code = driver.types.RXMetadataErrorCode.none

        def recv(block, metadata, timeout):
            block.fill(1j)
            return block.size

        device.get_rx_stream.return_value.recv.side_effect = recv
        with patch.dict(sys.modules, uhd=driver):
            radio = open_radio("uhd://serial=virtual-test", device=device, channel=1)
            radio.configure(frequency=915e6, sample_rate=2e6, gain=10)
            np.testing.assert_array_equal(radio.receive(10), np.full(10, 1j))
            with self.assertRaises(PermissionError):
                radio.send(np.ones(4))
        driver.usrp.MultiUSRP.assert_not_called()
        driver.types.TuneRequest.assert_called_once_with(915e6)
        device.set_rx_freq.assert_called_once_with(driver.types.TuneRequest.return_value, 1)
        device.set_rx_rate.assert_called_once_with(2e6, 1)
        device.set_rx_gain.assert_called_once_with(10, 1)
        device.set_tx_freq.assert_not_called()
        device.get_tx_stream.assert_not_called()
        self.assertEqual(driver.types.StreamCMD.return_value.num_samps, 10)

    def test_uhd_send_partial_writes(self):
        import numpy as np

        driver, device = Mock(), Mock()
        driver.usrp.MultiUSRP.return_value = device
        stream = device.get_tx_stream.return_value
        stream.get_max_num_samps.return_value = 3
        sent = []
        markers = []

        def send(block, metadata, timeout):
            sent.extend(block[0, :1])
            markers.append((metadata.start_of_burst, metadata.end_of_burst))
            return 1

        stream.send.side_effect = send
        with patch.dict(sys.modules, uhd=driver):
            radio = open_radio("uhd://serial=virtual-test", allow_tx=True, channel=2)
            radio.configure(gain=7)
            self.assertEqual(radio.send(np.arange(5) + 1j), 5)
        driver.usrp.MultiUSRP.assert_called_once_with("serial=virtual-test")
        device.set_tx_gain.assert_called_once_with(7, 2)
        self.assertEqual(driver.usrp.StreamArgs.return_value.channels, [2])
        np.testing.assert_array_equal(sent, np.arange(5) + 1j)
        self.assertEqual(markers, [(True, False)] + [(False, False)] * 3 + [(False, True)])

    def test_soapy_stream_lifecycle(self):
        import numpy as np

        driver = SimpleNamespace(SOAPY_SDR_RX=1, SOAPY_SDR_TX=0,
                                 SOAPY_SDR_CF32="CF32", SOAPY_SDR_END_BURST=2, Device=Mock())
        device = driver.Device.return_value
        device.activateStream.return_value = 0
        device.getStreamMTU.return_value = 4
        sent = []

        def read(stream, channels, count, timeoutUs):
            channels[0][:min(2, count)] = -1j
            return SimpleNamespace(ret=min(2, count))

        def write(stream, channels, count, *, flags, timeoutUs):
            size = min(count, 2)
            sent.extend(channels[0][:size])
            return SimpleNamespace(ret=size)

        device.readStream.side_effect = read
        device.writeStream.side_effect = write
        with patch.dict(sys.modules, SoapySDR=driver):
            radio = open_radio("soapy://driver=test", channel=1, allow_tx=True)
            radio.configure(sample_rate=1e6)
            np.testing.assert_array_equal(radio.receive(5), np.full(5, -1j))
            self.assertEqual(radio.send(np.arange(6)), 6)
            device.writeStream.side_effect = None
            device.writeStream.return_value = SimpleNamespace(ret=-4)
            with self.assertRaises(OSError):
                radio.send(np.ones(2))
        driver.Device.assert_called_once_with("driver=test")
        self.assertEqual(device.setSampleRate.call_args_list, [call(1, 1, 1e6), call(0, 1, 1e6)])
        self.assertEqual(device.setupStream.call_args_list, [
            call(1, "CF32", [1]), call(0, "CF32", [1]), call(0, "CF32", [1]),
        ])
        self.assertEqual(device.deactivateStream.call_count, 3)
        self.assertEqual(device.closeStream.call_count, 3)
        self.assertEqual([entry.kwargs["flags"] for entry in device.writeStream.call_args_list],
                         [0, 0, 0, 2, 0])
        np.testing.assert_array_equal(sent, np.arange(6))


@unittest.skipUnless(importlib.util.find_spec("numpy"), "NumPy")
class WorkbenchChannelTest(unittest.TestCase):
    def test_virtual_endpoints_stream_through_workbench(self):
        import numpy as np
        from fluxbench import World

        world = World(seed=42)
        tx = open_radio("virtual://usrp/b210", world=world, name="tx")
        rx = open_radio("virtual://usrp/b210", world=world, name="rx")
        for radio in tx, rx:
            radio.configure(frequency=915e6, sample_rate=2e6, gain=0)
        project = ROOT / "dist/examples/free-space-link.fluxbench.json"
        world.connect(tx, rx, channel=WorkbenchChannel(
            project, tx_id="tx", rx_id="rx", noise=False, repo_root=ROOT,
        ))
        iq = np.full(1024, 0.01, dtype=np.complex64)
        self.assertEqual(tx.send(iq), iq.size)
        received = rx.receive(iq.size)
        self.assertEqual(received.shape, iq.shape)
        self.assertTrue(np.isfinite(received).all())
        self.assertGreater(np.mean(np.abs(received)), 0)
        self.assertLess(np.mean(np.abs(received)), np.mean(np.abs(iq)))

    def test_workbench_against_existing_bridge(self):
        import numpy as np
        from fluxbench.rfiq import run_rf_iq_project

        project = ROOT / "dist/examples/free-space-link.fluxbench.json"
        channel = WorkbenchChannel(project, tx_id="tx", rx_id="rx", repo_root=ROOT)
        iq = np.arange(128) + 1j
        rng = np.random.default_rng(42)
        samples = channel.process(iq, sample_rate=2e6, time=0, rng=rng)
        seed = int(np.random.default_rng(42).integers(0, 2**32))
        expected = run_rf_iq_project(project, iq, sample_rate=2e6, tx_id="tx", rx_id="rx",
                                     seed=seed, unit_power_dbm=0.0, repo_root=ROOT)["samples"]
        np.testing.assert_array_equal(samples, expected)
        zeros = channel.process(np.zeros(25), sample_rate=2e6, time=1, rng=rng)
        self.assertEqual(zeros.shape, (25,))
        self.assertTrue(np.isfinite(zeros).all())


if __name__ == "__main__":
    unittest.main()
