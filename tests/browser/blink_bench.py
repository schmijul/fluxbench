"""Exercise the Arduino Blink virtual bench using only the static browser server.

Example: python tests/browser/blink_bench.py --browser chromium --executable /usr/bin/chromium
Install the existing tests/browser/requirements.txt if Playwright is not available.
"""

import argparse
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

REPO = Path(__file__).resolve().parents[2]
VIEWPORTS = ({"width": 1440, "height": 1000}, {"width": 390, "height": 850})


@contextmanager
def static_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(REPO / "dist")))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        thread.join()
        server.server_close()


def project_action(page, selector, label):
    page.locator("#projectMenu").click()
    action = page.locator(selector)
    expect(action).to_have_text(label)
    action.click()


def exercise(page, url):
    page.goto(url)
    expect(page.locator("#projectTitle")).to_have_text("Untitled bench")
    project_action(page, "#loadBlinkExample", "Load Arduino Blink")
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    ground = page.locator("#connectBlinkGround")
    expect(ground).to_have_text("Connect GND to LED K")
    expect(ground).to_be_enabled()
    ground.click()
    expect(ground).to_be_disabled()
    # Inspect the portable representation, not merely the button state.
    page.locator("#projectMenu").click()
    with page.expect_download() as downloaded:
        page.locator("#exportProject").click()
    project = json.loads(downloaded.value.path().read_text())
    assert any({tuple(w["from"]), tuple(w["to"])} == {("blink-uno", "GND"), ("blink-led", "K")} for w in project["wires"])
    page.keyboard.press("Escape")
    probe = page.locator("#probeBlinkPin")
    expect(probe).to_have_text("Probe D13")
    probe.click()
    page.locator("#run").click()
    value = page.locator("#blinkProbeValue")
    expect(value).to_have_text("HIGH", timeout=5000)
    expect(value).to_have_text("LOW", timeout=5000)
    page.locator("#run").click()
    page.locator("#viewCode").click()
    editor = page.locator("#code")
    code = editor.input_value()
    assert code.count("delay(1000)") == 2
    editor.fill(code.replace("delay(1000)", "delay(250)"))
    # Declining replacement must leave the edited Blink project intact.
    page.once("dialog", lambda dialog: dialog.dismiss())
    project_action(page, "#loadRfExample", "Load RF Control")
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    assert editor.input_value().count("delay(250)") == 2
    page.keyboard.press("Escape")
    page.locator("#save").click()
    expect(page.locator("#footstatus")).to_contain_text("saved")
    page.reload()
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    page.locator("#viewCode").click()
    assert editor.input_value().count("delay(250)") == 2
    page.locator("#projectMenu").click()
    with page.expect_download() as downloaded:
        page.locator("#exportProject").click()
    portable = downloaded.value.path().read_bytes()
    page.keyboard.press("Escape")
    project_action(page, "#loadRfExample", "Load RF Control")
    expect(page.locator("#projectTitle")).to_have_text("RF Control")
    page.locator("#projectMenu").click()
    page.locator("#projectFile").set_input_files({
        "name": "blink.fluxbench.json", "mimeType": "application/json", "buffer": portable,
    })
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    expect(page.locator("#connectBlinkGround")).to_be_disabled()
    page.locator("#viewCode").click()
    assert editor.input_value().count("delay(250)") == 2
    project_action(page, "#newBlankProject", "New blank bench")
    expect(page.locator("#projectTitle")).to_have_text("Untitled bench")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox"), required=True)
    parser.add_argument("--executable")
    args = parser.parse_args()
    with static_server() as url, sync_playwright() as playwright:
        browser = getattr(playwright, args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, accept_downloads=True) as context:
                    page = context.new_page()
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    exercise(page, url)
                    assert page.evaluate("document.documentElement.scrollWidth") <= viewport["width"]
                    assert not errors, f"JavaScript errors: {errors}"
                    print(f"{args.browser} {viewport['width']}×{viewport['height']}: passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
