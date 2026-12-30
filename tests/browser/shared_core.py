"""Compare each Studio shared project action to the public Python API."""

import argparse
import os
import sys

from playwright.sync_api import sync_playwright
from smoke import REPO, workbench_server

sys.path.insert(0, str(REPO / "python"))
from fluxbench import shared

parser = argparse.ArgumentParser()
parser.add_argument("--browser", choices=["chromium", "firefox"], default="chromium")
args = parser.parse_args()
os.environ["FLUXBENCH_PYTHON"] = sys.executable
example = REPO / "examples/fluxbot-one.json"
with workbench_server() as url, sync_playwright() as runtime:
    browser = getattr(runtime, args.browser).launch()
    page = browser.new_page()
    page.goto(url + "/studio.html#signal")
    page.locator("#project").click()
    page.locator("#files summary").filter(has_text="Shared project").click()
    page.locator("#sharedFile").set_input_files(example)
    assert set(
        page.locator("#sharedAction option").evaluate_all("options => options.map(o=>o.value)")
    ) == set(shared.ACTIONS)
    for action in shared.ACTIONS:
        page.select_option("#sharedAction", action)
        with page.expect_download(timeout=20000) as event:
            page.locator("#sharedExecute").click()
        expected = shared.execute(action, example)
        if action == "run":
            assert {r["status"] for r in expected["results"]} == {"failed", "passed", "unsupported"}
        assert event.value.path().read_text() == shared.encode(expected)
        print(args.browser, action, "matches Python")
    browser.close()
