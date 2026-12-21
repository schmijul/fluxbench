import http.server
import os
from pathlib import Path
import threading
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2] / "dist"


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root), **kwargs)


with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN"))
        for width in (1200, 390):
            page = browser.new_page(viewport={"width": width, "height": 800}, accept_downloads=True)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(f"http://127.0.0.1:{server.server_port}/robotics/")
            assert "5.82 V" in page.locator("#readout").inner_text()
            page.locator("#fault").select_option("weak-battery")
            assert "3.69 V" in page.locator("#readout").inner_text()
            page.locator("#play").click()
            page.wait_for_function("Number(document.querySelector('#seek').value) > 10")
            page.locator("#play").click()
            with page.expect_download() as download:
                page.locator("#download").click()
            import json
            report = json.loads(download.value.path().read_text())
            assert report["fault"] == "weak-battery" and len(report["frames"]) == 300
            if replay := os.environ.get("UNO_ROBOT_REPLAY"):
                page.locator("#replay").set_input_files(replay)
                page.wait_for_function('"Compiled Uno replay" === document.querySelector("#replayStatus").innerText.split(" · ")[0]')
                assert page.locator("#fault").is_disabled()
                assert "Uno ADC A0 / A1:" in page.locator("#readout").inner_text()
                assert int(page.locator("#seek").get_attribute("max")) == len(json.loads(Path(replay).read_text())["frames"]) - 1
                page.locator("#resetReplay").click()
                assert not page.locator("#fault").is_disabled()
            assert not errors, errors
            assert page.evaluate("document.documentElement.scrollWidth") == width
            page.close()
        browser.close()
