"""Route genuine UHD TX through Workbench and receive its filtered capture in UHD."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from playwright.sync_api import expect, sync_playwright
from blink_bench import REPO, VIEWPORTS, static_server
from workbench_iq_probe import pick, RF_SENT, RF_FILTERED


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox"), required=True)
    parser.add_argument("--executable")
    args = parser.parse_args()
    runtime = os.environ.get("FLUXBENCH_USRP_RUNTIME")
    if not runtime:
        parser.error("Set FLUXBENCH_USRP_RUNTIME to your prepared runtime.")
    with tempfile.TemporaryDirectory() as work:
        capture = Path(work) / "my-transmitter.sc16"
        r = subprocess.run([sys.executable, REPO / "native/usrp/run.py", "--runtime", runtime,
                            "run-source", "--source", REPO / "native/usrp/capture_example.cpp",
                            "--capture-out", capture, "--capture-samples", "2048"],
                           capture_output=True, check=True, timeout=30)
        result = json.loads(r.stdout)
        assert capture.stat().st_size == 8192
        assert result["txCapture"]["sha256"] == sha256(capture.read_bytes()).hexdigest()
        with static_server() as url, sync_playwright() as pw:
            flags = (["--disable-dev-shm-usage", "--use-gl=angle", "--use-angle=swiftshader"]
                     if args.browser == "chromium" else [])
            with getattr(pw, args.browser).launch(executable_path=args.executable, args=flags) as browser:
                for viewport in VIEWPORTS:
                    touch = viewport["width"] < 500
                    with browser.new_context(viewport=viewport, has_touch=touch) as ctx:
                        p = ctx.new_page()
                        errors = []
                        p.on("pageerror", lambda e: errors.append(str(e)))
                        p.goto(url)
                        p.locator("#projectMenu").click()
                        p.locator("#loadIqProbeExample").click()
                        p.locator("#iqSourceSettings summary").click()
                        p.locator("#iqSourceFile").set_input_files(capture)
                        expect(p.locator("#iqStatus")).to_contain_text(capture.name)
                        p.locator("#iqSourceSettings summary").click()
                        pick(p, RF_SENT, touch, "Signal source")
                        p.locator("#iqStart").click()
                        chart = p.locator("#iqChart")
                        expect(chart).to_be_visible()
                        # Complete the short tape; both probes view the same sample window.
                        expect(chart).to_have_attribute("data-end-exclusive", "2048", timeout=7000)
                        p.locator("#iqSpectrum").click()
                        expect(chart).to_have_attribute("data-mode", "spectrum")
                        before = p.locator("#iqTraceA").get_attribute("d")
                        pick(p, RF_FILTERED, touch, "Bandpass filter")
                        expect(chart).to_have_attribute("data-end-exclusive", "2048")
                        assert before != p.locator("#iqTraceA").get_attribute("d")
                        assert not errors, errors
                        p.get_by_text('Export capture', exact=True).click()
                        with p.expect_download() as downloaded:
                            p.locator('#iqExportSc16').click()
                        assert downloaded.value.suggested_filename == 'fluxbench-iq-1000000sps-1792-2047.sc16'
                        filtered = Path(work) / 'filtered.sc16'
                        downloaded.value.save_as(filtered)
                        samples = filtered.read_bytes()
                        assert len(samples) == 1024 and samples != capture.read_bytes()[-1024:]
                        # Verify the exact exported bytes that genuine libuhd receives, not just file metadata.
                        fnv = 14695981039346656037
                        for byte in samples:
                            fnv = ((fnv ^ byte) * 1099511628211) & ((1 << 64)-1)
                        reply = subprocess.run(
                            [sys.executable, REPO / 'native/usrp/run.py', '--runtime', runtime,
                             'run-source', '--source', REPO / 'native/usrp/receive_example.cpp',
                             '--rx-input', filtered], capture_output=True, check=True, timeout=30)
                        rx = json.loads(reply.stdout)
                        assert rx['rxInput']['sha256'] == sha256(samples).hexdigest()
                        assert f'256 SC16 pairs received (finite EOB), FNV-1a 64: {fnv:x}' in rx['output']
                        assert p.evaluate("document.documentElement.scrollWidth") <= viewport["width"]
                        print(f'PASS {viewport}: own UHD TX → Workbench filter and probe export → independent UHD RX')


if __name__ == "__main__":
    main()
