"""Verify a standalone Fluxbench HTML build on desktop and mobile with networking disabled."""
import argparse
from pathlib import Path
import re
from urllib.parse import urldefrag

from playwright.sync_api import expect, sync_playwright

from blink_bench import VIEWPORTS
from studio import exercise


def check_build(browser, viewport, screenshots, url, locale, document):
    # Load the exact local file, with every HTTP request forbidden.
    unexpected = []
    errors = []

    def offline_route(route):
        request = route.request
        # Managed Chromium can prohibit all file: URLs. For local diagnostics
        # only, fulfill the top-level document in memory without DNS or HTTP.
        if (document is not None and request.method == "GET" and request.resource_type == "document"
                and urldefrag(request.url).url == url):
            route.fulfill(body=document, content_type="text/html; charset=utf-8")
            return
        unexpected.append(f"{request.method} {request.url}")
        route.abort()

    with browser.new_context(viewport=viewport, locale=locale, offline=True, service_workers="block") as context:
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
    parser.add_argument("--in-memory", action="store_true", help="Diagnostic mode for managed Chromium")
    args = parser.parse_args()
    url = args.html.resolve().as_uri()
    document = None
    if args.in_memory:
        url = "https://fluxbench.invalid/Fluxbench.html"
        document = args.html.read_bytes()
    with sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        try:
            for locale in ("en-US", "de-DE"):
                for viewport in VIEWPORTS:
                    check_build(browser, viewport, args.screenshots, url, locale, document)
                    print("Passed offline", "memory" if document else "file", args.browser, locale, viewport, flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
