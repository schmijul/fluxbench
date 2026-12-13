"""Verify a standalone Fluxbench HTML build on desktop and mobile with networking disabled."""
import argparse
from pathlib import Path
import re
from urllib.parse import urldefrag

from playwright.sync_api import expect, sync_playwright

from blink_bench import VIEWPORTS
from studio import exercise


# HTTPS provides Web Crypto for capture hashes. A non-loopback origin avoids
# discovery of optional native services. No server or DNS entry is required.
URL = "https://fluxbench.invalid/Fluxbench.html"


def check_build(browser, html, viewport, screenshots, url):
    # Firefox rejects an intercepted HTTPS navigation before the offline
    # handler runs. Load the real local file there. Both paths block HTTP(S).

    unexpected = []
    errors = []

    def offline_route(route):
        request = route.request
        # Switching between the workbench and Studio reloads the same document.
        if (request.method == "GET" and request.resource_type == "document"
                and url == URL and urldefrag(request.url).url == URL):
            route.fulfill(body=html, content_type="text/html; charset=utf-8")
        else:
            unexpected.append(f"{request.method} {request.url}")
            route.abort()

    with browser.new_context(viewport=viewport, locale="de-DE", offline=True, service_workers="block") as context:
        context.route(re.compile(r"^https?://"), offline_route)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.set_default_timeout(10000)
        try:
            page.goto(url)
            expect(page.locator(".sg-metrics")).to_contain_text("EVM")
            expect(page.locator("#status")).to_have_text("Ready")
            page.locator('nav a[href="index.html"]').click()
            expect(page.locator("#projectMenu")).to_be_visible()
            exercise(page, url + "#lab", viewport, screenshots)
        finally:
            if unexpected:
                raise AssertionError(f"Unexpected requests in offline build: {unexpected}")
        assert not errors, errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path, help="Single HTML file produced by scripts/build-offline.mjs")
    parser.add_argument("--browser", choices=["chromium", "firefox"], default="chromium")
    parser.add_argument("--executable")
    parser.add_argument("--screenshots")
    args = parser.parse_args()
    html = args.html.read_bytes()
    url = args.html.resolve().as_uri() if args.browser == "firefox" else URL
    with sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                check_build(browser, html, viewport, args.screenshots, url)
                print("Passed offline", args.browser, viewport, flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
