"""Test the transparent 5G rehearsal and evidence review without an OAI installation."""
import argparse
import json
from contextlib import nullcontext
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS, static_server


def exercise(page, url, offline):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.locator("#rd-mode").select_option("nr")
    expect(page.locator(".rd-verdict")).to_contain_text("CRC passed")
    page.locator("#rd-mode").select_option("sa")
    page.locator(".sa-start").click()
    expect(page.locator(".sa-state")).to_have_text("Rehearsal complete")
    expect(page.locator(".sa-evidence")).to_contain_text("Synthetic")
    expect(page.locator(".sa-period")).to_have_count(8)
    expect(page.locator("[data-retry]")).to_have_text("1")
    page.locator("[data-details] summary").click()
    expect(page.locator("[data-events]")).to_contain_text("registration-rejected")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    with page.expect_download() as downloaded:
        page.locator(".sa-export").click()
    raw = downloaded.value.path().read_bytes()
    trace = json.loads(raw)
    assert trace["source"] == "fixture"
    upload = page.locator(".sa-session input")
    upload.set_input_files(dict(name="session.json", mimeType="application/json", buffer=raw))
    expect(page.locator(".sa-state")).to_have_text("Replay consistent")
    trace["payloads"][0]["txBytes"] += 1
    upload.set_input_files(dict(name="invalid.json", mimeType="application/json",
                                buffer=json.dumps(trace).encode()))
    expect(page.locator(".sa-alert")).to_contain_text("Endpoint")
    expect(page.locator(".sa-export")).to_be_disabled()
    page.locator(".sa-source").select_option("oai")
    page.reload()
    expect(page.locator(".sa-source")).to_have_value("oai")
    expect(page.locator(".sa-state")).to_have_text("Ready")
    if offline:
        page.locator(".sa-start").click()
        expect(page.locator(".sa-alert")).to_contain_text("Fluxbench Local")
        expect(page.locator(".sa-export")).to_be_disabled()
    page.get_by_role("button", name="Back to frames").click()
    expect(page.locator("#rd-mode")).to_have_value("nr")
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", choices=("chromium", "firefox"), default="chromium")
    parser.add_argument("--executable")
    parser.add_argument("--offline", type=Path)
    parser.add_argument("--in-memory", action="store_true", help="Diagnostic mode for managed Chromium")
    args = parser.parse_args()
    site = nullcontext(args.offline.resolve().as_uri()) if args.offline else static_server()
    if args.in_memory:
        if not args.offline:
            parser.error("--in-memory needs --offline")
        site = nullcontext("https://fluxbench.invalid/Fluxbench.html")
    with site as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in VIEWPORTS:
            with browser.new_context(viewport=viewport, offline=bool(args.offline), service_workers="block") as context:
                if args.in_memory:
                    context.route(base, lambda route: route.fulfill(path=args.offline, content_type="text/html; charset=utf-8"))
                exercise(context.new_page(), base + ("#radio" if args.offline else "studio.html#radio"), bool(args.offline))
                print("Passed 5G session review", args.browser, viewport["width"], flush=True)
        browser.close()
