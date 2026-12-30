"""Exercise the browser and the real loopback Verilator backend."""

import argparse
from contextlib import contextmanager
import csv
import hashlib
import json
from io import StringIO
from pathlib import Path
import re
import selectors
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

from playwright.sync_api import expect, sync_playwright


REPO = Path(__file__).resolve().parents[2]
DESKTOP = {"width": 1440, "height": 1000}
MOBILE = {"width": 390, "height": 850}
FIR_PASS = "matched 256 samples across 262 cycles"
SIM_TIMEOUT_MS = 65_000


@contextmanager
def workbench_server():
    # Keep a log file instead of an unread subprocess pipe that can block.
    with TemporaryDirectory(prefix="fluxbench-browser-") as directory:
        log_path = Path(directory) / "server.log"
        with log_path.open("w+", encoding="utf-8") as log:
            server = subprocess.Popen(
                ["node", "scripts/serve-fpga.mjs", "--port", "0"],
                cwd=REPO,
                stdout=subprocess.PIPE,
                stderr=log,
            )
            try:
                # The CLI prints its banner and loopback URL in one write.
                # Reading raw bytes avoids TextIO buffering with selectors.
                assert server.stdout is not None
                with selectors.DefaultSelector() as selector:
                    selector.register(server.stdout, selectors.EVENT_READ)
                    if not selector.select(timeout=15):
                        raise RuntimeError("The local workbench did not start")
                    output = server.stdout.read1(4096).decode("utf-8")
                match = re.search(r"http://127\.0\.0\.1:\d+", output)
                if not match:
                    log.seek(0)
                    raise RuntimeError(f"No loopback URL in server output: {output}{log.read()}")
                yield match[0]
            finally:
                server.terminate()
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


def exact_button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def open_and_run_fir(page, url):
    page.goto(url)
    expect(page.locator("#projectTitle")).to_have_text("Untitled bench")
    page.locator("#projectMenu").click()
    page.locator("#loadRfExample").click()
    expect(page.locator("#projectTitle")).to_have_text("RF Control")
    page.locator("#run").click()
    expect(page.locator("#status")).to_contain_text("Running")
    page.locator("#run").click()
    exact_button(page, "FPGA Studio").click()
    exact_button(page, "Load FIR demo").click()
    expect(page.locator("#projectTitle")).to_have_text("FPGA FIR Filter")
    expect(page.locator(".fpga-wiring")).to_contain_text("256 samples")
    run_good_fir(page)


def run_good_fir(page):
    exact_button(page, "Run HDL").click()
    expect(page.locator(".fpga-comparison")).to_contain_text(FIR_PASS, timeout=SIM_TIMEOUT_MS)
    expect(page.locator(".fpga-plots figure")).to_have_count(4)
    expect(page.get_by_text("Output spectrum", exact=True)).to_be_visible(timeout=5000)


def apply_gpio_cycle(page):
    exact_button(page, "Apply cycle to workbench").click()
    page.locator("#viewBench").click()
    expect(page.locator("#canvas")).to_be_visible()
    page.locator("#consoleDrawer summary").click()
    exact_button(page, "Signal Monitor").click()
    expect(page.locator("#panel")).to_contain_text("GPIO_OUT0")
    page.locator("#viewFpga").click()


def download_from_project_menu(page, action):
    with page.expect_download() as downloaded:
        page.locator(action).click()
    return downloaded.value


def portable_round_trip(page, browser, url):
    page.locator("#projectMenu").click()
    project = download_from_project_menu(page, "#exportProject")
    project_text = project.path().read_bytes()
    wiring = download_from_project_menu(page, "#exportWiringSvg")
    diagram = ElementTree.parse(wiring.path())
    assert diagram.getroot().tag.endswith("svg"), "Expected a valid SVG wiring diagram"
    assert b"IQ_OUT" in wiring.path().read_bytes(), "Expected an IQ_OUT pin in the diagram"
    cables = download_from_project_menu(page, "#exportCableCsv")
    rows = list(csv.reader(StringIO(cables.path().read_text(encoding="utf-8-sig"))))
    assert len(rows) == 7, f"Expected header and all six circuit wires, got {len(rows)} rows"
    assert any("IQ_OUT" in ",".join(row) and "IQ_IN" in ",".join(row) for row in rows[1:])
    page.keyboard.press("Escape")

    with browser.new_context(viewport=DESKTOP, accept_downloads=True) as reopened:
        imported = reopened.new_page()
        imported.goto(url)
        expect(imported.locator("#projectTitle")).to_have_text("Untitled bench")
        imported.locator("#projectMenu").click()
        imported.locator("#projectFile").set_input_files({
            "name": project.suggested_filename,
            "mimeType": "application/json",
            "buffer": project_text,
        })
        expect(imported.locator("#projectTitle")).to_have_text("FPGA FIR Filter")
        imported.locator("#projectMenu").click()
        repeated = download_from_project_menu(imported, "#exportProject")
        assert repeated.path().read_bytes() == project_text, "Re-export changed the portable project"
        imported.locator("#projectFile").set_input_files({
            "name": "invalid.fluxbench.json",
            "mimeType": "application/json",
            "buffer": b"{",
        })
        expect(imported.locator("#projectFileStatus")).to_contain_text("Could not open project")
        expect(imported.locator("#projectTitle")).to_have_text("FPGA FIR Filter")
        imported.keyboard.press("Escape")
        imported.locator("#viewFpga").click()
        run_good_fir(imported)
        # A second import can reuse the same part ID with different settings.
        edited = json.loads(project_text)
        board = next(part for part in edited["parts"] if part["type"] == "fpga")
        board["props"]["clockHz"] = 2000000
        imported.locator("#projectMenu").click()
        imported.locator("#projectFile").set_input_files({
            "name": "same-part.fluxbench.json",
            "mimeType": "application/json",
            "buffer": json.dumps(edited).encode(),
        })
        imported.locator("#viewFpga").click()
        expect(imported.locator(".fpga-clock")).to_have_value("2000000")


def detects_bad_coefficient(page):
    editor = page.get_by_role("textbox", name="FPGA HDL source")
    source = editor.input_value()
    fixed = "out_i <= sum_i[19:4];"
    changed = "out_i <= sum_i[18:3];"
    assert source.count(fixed) == 1, "The FIR fixture changed. Update the intentional defect."
    edited = source.replace(fixed, changed)
    editor.fill(edited)
    prompts = []

    def authorize(dialog):
        prompts.append(dialog.message)
        dialog.accept()

    page.once("dialog", authorize)
    exact_button(page, "Run HDL").click()
    expect(page.locator(".fpga-run-state")).to_have_text("Simulation complete", timeout=SIM_TIMEOUT_MS)
    assert len(prompts) == 1 and hashlib.sha256(edited.encode()).hexdigest() in prompts[0]
    expect(page.locator(".fpga-comparison.pending")).to_contain_text("not checked")
    # Editing detaches the old golden model. Supply it explicitly for the
    # negative control, using the same reviewed source and stimulus.
    fixture = json.loads((REPO / "dist/examples/fir.fluxbench.json").read_text())
    board = next(part for part in fixture["parts"] if part["type"] == "fpga")
    assert board["reference"] == "fir5"
    board["source"] = edited
    page.locator("#projectMenu").click()
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#projectFile").set_input_files({
        "name": "bad-coefficient.fluxbench.json", "mimeType": "application/json",
        "buffer": json.dumps(fixture).encode(),
    })
    expect(page.locator("#projectDialog")).to_be_hidden()
    page.locator("#viewFpga").click()
    expect(editor).to_have_value(edited)
    exact_button(page, "Run HDL").click()
    check = page.locator(".fpga-comparison")
    expect(check).to_contain_text("FIR reference mismatch", timeout=SIM_TIMEOUT_MS)
    expect(check).to_contain_text("Expected")
    expect(check).to_contain_text("observed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox"), required=True)
    parser.add_argument("--executable", help="Path to a compatible local browser executable")
    options = parser.parse_args()
    with workbench_server() as url, sync_playwright() as playwright:
        print(f"Launching {options.browser}", flush=True)
        engine = getattr(playwright, options.browser)
        browser = engine.launch(executable_path=options.executable, timeout=20_000)
        try:
            for viewport in (DESKTOP, MOBILE):
                name = f"{viewport['width']}×{viewport['height']}"
                print(f"{options.browser}: running RF and FIR at {name}", flush=True)
                with browser.new_context(viewport=viewport, accept_downloads=True) as context:
                    page = context.new_page()
                    page_errors = []
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    open_and_run_fir(page, url)
                    assert page.evaluate("document.documentElement.scrollWidth") <= viewport["width"]
                    apply_gpio_cycle(page)
                    if viewport == DESKTOP:
                        portable_round_trip(page, browser, url)
                    detects_bad_coefficient(page)
                    assert not page_errors, f"Browser JavaScript errors: {page_errors}"
                print(f"{options.browser}: {name} passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
