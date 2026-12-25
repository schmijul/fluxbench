"""Regression coverage for the standalone RF snapshot export."""

import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench.world_view import render


def parse_snapshot(html):
    data = re.search(
        r'<script type="application/json" id="snapshot">(.*?)</script>', html
    )
    return json.loads(data.group(1))


class WorldViewTests(unittest.TestCase):
    def test_html_serializes_complex_iq_and_escapes_script_content(self):
        name = '</script><img src=x onerror="alert(1)"> & Ω'
        snapshot = {
            "seed": np.int64(11),
            "time": 0.125,
            "radios": [
                {
                    "name": name,
                    "model": "virtual",
                    "frequency": 915e6,
                    "sample_rate": 1e6,
                    "gain": 4,
                    "stats": {"optional": np.float32(np.nan)},
                }
            ],
            "links": [],
            "traces": [
                {
                    "name": name,
                    "start": 0.1,
                    "sample_rate": 1e6,
                    "iq": np.array([3 + 4j, -1.5j], dtype=np.complex64),
                    "unit": "V",
                }
            ],
        }
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "snapshot.html"
            self.assertEqual(render(snapshot, str(path)), path)
            html = path.read_text(encoding="utf-8")
        self.assertNotIn(name, html)
        self.assertNotIn("<img", html)
        self.assertNotIn("<script src=", html)
        data = parse_snapshot(html)
        self.assertEqual(data["seed"], 11)
        self.assertEqual(data["radios"][0]["name"], name)
        self.assertIsNone(data["radios"][0]["stats"]["optional"])
        self.assertEqual(data["traces"][0]["i"], [3.0, 0.0])
        self.assertEqual(data["traces"][0]["q"], [4.0, -1.5])
        self.assertEqual(data["traces"][0]["offset"], 0)

    def test_timeline_label_preserves_case_sensitive_units(self):
        with tempfile.TemporaryDirectory() as root:
            html = render({"seed": 0, "time": 0.00005, "radios": [], "links": [], "traces": []}, Path(root) / "units.html").read_text()
        # A CSS text transform on label also transforms its child #windowTime.
        for selectors, style in re.findall(r'([^{}]+)\{([^{}]*)\}', html.split('</style>', 1)[0]):
            if 'label' in [item.strip() for item in selectors.split(',')]:
                self.assertNotRegex(style, r'text-transform\s*:\s*uppercase')

    def test_large_capture_keeps_a_contiguous_tail(self):
        iq = np.arange(17000)
        snapshot = {
            "seed": 0,
            "time": 1,
            "radios": [],
            "links": [],
            "traces": [
                {
                    "name": "RX",
                    "start": 0,
                    "sample_rate": 17000,
                    "iq": iq,
                    "unit": "V",
                }
            ],
        }
        with tempfile.TemporaryDirectory() as root:
            path = render(snapshot, Path(root) / "world.html")
            trace = parse_snapshot(path.read_text(encoding="utf-8"))["traces"][0]
        self.assertEqual(trace["sample_count"], len(iq))
        self.assertEqual(len(trace["i"]), 16384)
        self.assertEqual(trace["i"], iq[trace["offset"]:].tolist())
        self.assertEqual(trace["start"], 0)

    def test_live_frames(self):
        from http.client import HTTPConnection
        from urllib.parse import urlsplit
        from fluxbench import World

        world = World()
        tx, rx = world.add_radio(), world.add_radio()
        world.connect(tx, rx)
        try:
            self._check_live_frames(world, tx, rx, HTTPConnection, urlsplit)
        except PermissionError as exc:
            if os.getenv("CI"):
                raise
            self.skipTest(f"Loopback sockets disabled: {exc}")

    def _check_live_frames(self, world, tx, rx, HTTPConnection, urlsplit):
        with world.live_gui() as display:
            parsed = urlsplit(display.url)
            connection = HTTPConnection(parsed.netloc, timeout=3)
            self.addCleanup(connection.close)
            connection.request("GET", "/capture")
            self.assertEqual(connection.getresponse().status, 404)
            connection.request("GET", parsed.path)
            self.assertEqual(parse_snapshot(connection.getresponse().read().decode())["time"], 0)
            tx.send([1j, .1])
            rx.receive(2)
            display.update()
            connection.request("GET", parsed.path + "capture")
            response = connection.getresponse()
            frame = json.loads(response.read())
            self.assertEqual(frame["traces"][-1]["q"], [1, 0])
            connection.request("GET", parsed.path + "capture",
                               headers={"If-None-Match": response.getheader("ETag")})
            self.assertEqual(connection.getresponse().status, 304)
