"""Portable validation and genuine libuhd RX using an offline SC16 fixture."""
from hashlib import sha256
import os
from pathlib import Path
import tempfile
import unittest

from test_virtual_usrp import RUN, cli

RECEIVER = RUN.HERE / "receive_example.cpp"
TRANSMITTER = RUN.HERE / "capture_example.cpp"


class InputSafety(unittest.TestCase):
    def test_requires_regular_aligned_bounded_sc16(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            selected = root / "input.sc16"
            snapshot = root / "snapshot.sc16"
            for data in (b"", b"x", b"a" * 8191, b"x" * 8196):
                selected.write_bytes(data)
                with self.assertRaisesRegex(RUN.Unavailable, "complete I/Q pairs"):
                    RUN.snapshot_rx_input(selected, snapshot)
            fifo = root / "fifo.sc16"
            os.mkfifo(fifo)
            with self.assertRaises(RUN.Unavailable):
                RUN.snapshot_rx_input(fifo, snapshot)
            link = root / "linked.sc16"
            link.symlink_to(selected)
            with self.assertRaises(OSError):
                RUN.snapshot_rx_input(link, snapshot)
            with self.assertRaisesRegex(RUN.Unavailable, "one .sc16"):
                RUN.snapshot_rx_input(root / "file.csv", snapshot)
            self.assertFalse(snapshot.exists())

    def test_snapshot_is_independent_of_subsequent_source_changes(self):
        with tempfile.TemporaryDirectory() as d:
            path, copy = (Path(d) / leaf for leaf in ("in.sc16", "copy.sc16"))
            payload = b"\x00\x80\xff\x7f"
            path.write_bytes(payload)
            meta = RUN.snapshot_rx_input(path, copy)
            path.write_bytes(b"replacement")
            self.assertEqual(copy.read_bytes(), payload)
            self.assertEqual(meta, {"format": "sc16le", "samples": 1, "sampleRate": 1000000,
                                    "sha256": sha256(payload).hexdigest()})


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class RealRx(unittest.TestCase):
    def setUp(self):
        self.runtime = Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve()

    def run_source(self, source, *opts):
        return cli(self.runtime, "run-source", "--source", source, *opts)

    def test_previous_real_tx_file_to_independent_uhd_rx_is_exact(self):
        with tempfile.TemporaryDirectory() as d:
            work = Path(d)
            captured, verified, client = (work / f for f in ("tx.sc16", "rx-proof.sc16", "proof.cpp"))
            status, tx = self.run_source(TRANSMITTER, "--capture-out", captured,
                                         "--capture-samples", "2048")
            self.assertEqual(status, 0, tx)
            raw = captured.read_bytes()
            # Verify the read-only capability and return exactly the samples read by recv()
            # through a *new* virtual TX stream, allowing a full external bytes comparison.
            client.write_text('#include <fcntl.h>\n#include <unistd.h>\n' +
                RECEIVER.read_text().replace('    std::uint64_t checksum',
                '''    const int fd = open("/run/rx-wire.sc16", O_WRONLY);
    if (fd >= 0) { close(fd); return 5; }
    const auto tx = radio->get_tx_stream(uhd::stream_args_t("sc16", "sc16"));
    uhd::tx_metadata_t send{};
    send.start_of_burst = send.end_of_burst = true;
    if (tx->send(received.data(), offset, send, 0.2) != offset) return 6;
    std::uint64_t checksum'''))
            status, rx = self.run_source(client, "--rx-input", captured, "--capture-out", verified,
                                         "--capture-samples", "2048")
            self.assertEqual(status, 0, rx)
            self.assertIn("2048 SC16 pairs received (finite EOB)", rx["output"])
            self.assertEqual(rx["rxInput"], tx["txCapture"])
            self.assertEqual(rx["txCapture"], tx["txCapture"])
            self.assertEqual(raw, verified.read_bytes())
            self.assertEqual(raw, captured.read_bytes())

    def test_manual_single_pair_and_partial_input(self):
        with tempfile.TemporaryDirectory() as d:
            manual = Path(d) / "manual.sc16"
            manual.write_bytes(b"\x00\x80\xff\x7f")
            status, r = self.run_source(RECEIVER, "--rx-input", manual)
            self.assertEqual(status, 0, r)
            self.assertIn("1 SC16 pairs received (finite EOB)", r["output"])
            manual.write_bytes(b"abc")
            status, r = self.run_source(RECEIVER, "--rx-input", manual)
            self.assertEqual(status, 2, r)
            self.assertIn("complete I/Q pairs", r["error"])
