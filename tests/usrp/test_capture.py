"""Strict export and genuine libuhd capture acceptance."""
import hashlib
import os
from pathlib import Path
import struct
import tempfile
import unittest

from test_virtual_usrp import RUN, cli

EXAMPLE = RUN.HERE / "capture_example.cpp"


class ExportSafety(unittest.TestCase):
    def test_existing_name_cannot_be_replaced_at_publish_time(self):
        with tempfile.TemporaryDirectory() as d:
            output = RUN.capture_destination(Path(d) / "new.sc16")
            output.write_bytes(b"existing")
            with self.assertRaises(FileExistsError):
                RUN.publish_capture(output, b"new")
            self.assertEqual(output.read_bytes(), b"existing")
            self.assertEqual(list(output.parent.iterdir()), [output])

    def test_dangling_symlink_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            missing = Path(d) / "missing"
            output = Path(d) / "capture.sc16"
            output.symlink_to(missing)
            with self.assertRaisesRegex(RUN.Unavailable, "no overwrites"):
                RUN.capture_destination(output)
            self.assertFalse(missing.exists())


@unittest.skipUnless(os.environ.get("FLUXBENCH_UHD_RUNTIME"), "no local pinned UHD runtime")
class RealCapture(unittest.TestCase):
    def export(self, source, output, samples):
        return cli(Path(os.environ["FLUXBENCH_UHD_RUNTIME"]).resolve(), "run-source",
                   "--source", source, "--capture-out", output, "--capture-samples", str(samples))

    def test_actual_little_endian_sc16_samples_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "capture.sc16"
            status, result = self.export(EXAMPLE, path, 2048)
            self.assertEqual(status, 0, result)
            raw = path.read_bytes()
            pairs = list(struct.iter_unpack("<hh", raw))
            self.assertEqual(len(pairs), 2048)
            self.assertEqual(pairs[:2], [(18000, 0), (13030, 7398)])
            self.assertEqual(result["txCapture"], {
                "format": "sc16le", "samples": 2048, "sampleRate": 1000000,
                "sha256": hashlib.sha256(raw).hexdigest(),
            })
            status, result = self.export(EXAMPLE, path, 2048)
            self.assertEqual(status, 2, result)
            self.assertEqual(path.read_bytes(), raw)

    def test_short_misaligned_redirected_and_nonzero_client_do_not_export(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)
            source, out = p / "test.cpp", p / "new.sc16"
            fixtures = [
                ('#include <cstdio>\nint main(){ FILE* f=fopen("tx-wire.sc16","wb"); '
                 'fputc(42,f); return fclose(f); }', 1, "expected complete SC16"),
                ('#include <unistd.h>\nint main(){return symlink("/dev/zero","tx-wire.sc16");}',
                 1, "No regular virtual TX capture"),
                ('int main(){return 9;}', 1, "exited 9"),
                ('#include <cstdio>\nint main(){FILE* f=fopen("tx-wire.sc16","wb"); '
                 'for(int i=0;i<5;i++) fputc(42,f); return fclose(f);}', 1, "more than"),
            ]
            for code, count, reason in fixtures:
                source.write_text(code)
                status, result = self.export(source, out, count)
                self.assertEqual(status, 2, result)
                self.assertIn(reason, result["error"])
                self.assertFalse(out.exists())
