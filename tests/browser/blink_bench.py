"""Exercise the Arduino Blink virtual bench using only the static browser server.

Example: python tests/browser/blink_bench.py --browser chromium --executable /usr/bin/chromium
Install the existing tests/browser/requirements.txt if Playwright is not available.
"""

import argparse
from contextlib import contextmanager, nullcontext
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

REPO = Path(__file__).resolve().parents[2]
VIEWPORTS = ({"width": 1440, "height": 1000}, {"width": 390, "height": 850})


@contextmanager
def static_server():
    with TemporaryDirectory(prefix="fluxbench-static-") as directory:
        # Match the GitHub Pages project path and expose only the built files.
        copytree(REPO / "dist", Path(directory, "fluxbench"))
        handler = partial(SimpleHTTPRequestHandler, directory=directory)
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/fluxbench/"
        finally:
            server.shutdown()
            thread.join()
            server.server_close()


def project_action(page, selector, label):
    page.locator("#projectMenu").click()
    action = page.locator(selector)
    expect(action).to_have_text(label)
    action.click()


def expect_blink_cycle(page, *, grounded):
    # Read the values together so a tick between separate assertions cannot
    # pair D13 HIGH with the next tick's LED state.
    for level in ("HIGH", "LOW"):
        page.wait_for_function(
            """({level, led}) =>
                document.querySelector('#blinkProbeValue').textContent === level
                && document.querySelector('#blinkLedValue').textContent === led
                && Array.from(document.querySelectorAll('#panel tbody tr')).some(row =>
                    row.cells[0].textContent.endsWith(' · D13')
                    && row.cells[1].textContent === level)""",
            arg={"level": level, "led": "on" if grounded and level == "HIGH" else "off"},
            timeout=5000,
        )


def exercise(page, url):
    page.goto(url)
    expect(page.locator("#projectTitle")).to_have_text("Untitled bench")
    project_action(page, "#loadBlinkExample", "Load Arduino Blink")
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    ground = page.locator("#connectBlinkGround")
    probe = page.locator("#probeBlinkPin")
    value = page.locator("#blinkProbeValue")
    led = page.locator("#blinkLedValue")
    run = page.locator("#run")
    expect(ground).to_have_text("Connect GND to LED K")
    expect(ground).to_be_enabled()
    expect(probe).to_have_text("Probe D13")
    run.click()
    expect(value).to_have_text("not probed")
    probe.click()
    expect_blink_cycle(page, grounded=False)

    ground.click()
    expect(ground).to_be_disabled()
    expect(value).to_have_text("not running")
    expect(led).to_have_text("—")
    run.click()
    expect_blink_cycle(page, grounded=True)

    if page.locator("#consoleDrawer").get_attribute("open") is None:
        page.locator("#consoleDrawer summary").click()
    page.locator('[data-panel="links"]').click()
    ground_row = page.get_by_role("row").filter(has_text="Ground")
    ground_row.get_by_role("button", name="Remove connection").click()
    expect(ground_row).to_have_count(0)
    expect(ground).to_be_enabled()
    expect(value).to_have_text("not running")
    expect(led).to_have_text("—")
    run.click()
    expect_blink_cycle(page, grounded=False)

    ground.click()
    expect(ground).to_be_disabled()
    expect(value).to_have_text("not running")
    expect(led).to_have_text("—")
    run.click()
    expect_blink_cycle(page, grounded=True)
    run.click()

    # Inspect the portable representation, not merely the button state.
    page.locator("#projectMenu").click()
    with page.expect_download() as downloaded:
        page.locator("#exportProject").click()
    project = json.loads(downloaded.value.path().read_text())
    assert any({tuple(w["from"]), tuple(w["to"])} == {("blink-uno", "GND"), ("blink-led", "K")} for w in project["wires"])
    page.keyboard.press("Escape")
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
    parser.add_argument("--url", help="Test a deployed Fluxbench URL instead of serving local dist")
    args = parser.parse_args()
    target = nullcontext(args.url) if args.url else static_server()
    with target as url, sync_playwright() as playwright:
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
