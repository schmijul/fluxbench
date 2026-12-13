"""Exchange single-tool changes between two isolated, local browser contexts."""
import argparse
from blink_bench import static_server
from playwright.sync_api import expect, sync_playwright


def exercise(first, second, base, file_only=False):
    errors = []
    a, b = first.new_page(), second.new_page()
    for p in (a, b):
        p.set_default_timeout(10000)
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.goto(base + "studio.html#signal")
        expect(p.locator(".sg-metrics")).to_contain_text("EVM")
    a.locator(".sg-actions select").select_option("Two paths")
    for p in (a, b):
        p.locator("#project").click()
        p.locator("#reviewOpen").click()
    with a.expect_download() as downloaded:
        a.locator("#reviewSave").click()
    b.locator("#reviewFile").set_input_files(downloaded.value.path())
    expect(b.locator("#review pre")).to_contain_text("multipath")
    expect(b.locator(".sg-actions select")).to_have_value("AWGN reference")
    b.locator("#reviewApply").click()
    expect(b.locator(".sg-actions select")).to_have_value("Two paths")
    b.locator("#undo").click()
    expect(b.locator(".sg-actions select")).to_have_value("AWGN reference")
    assert not errors, errors
    if file_only:
        return
    b.locator("#project").click()
    b.locator("#reviewOpen").click()
    a.locator("#reviewInvite").click()
    expect(a.locator("#reviewOutput")).to_be_visible(timeout=9000)
    b.locator("#reviewInput").fill(a.locator("#reviewOutput").input_value())
    b.locator("#reviewJoin").click()
    expect(b.locator("#reviewOutput")).to_be_visible(timeout=9000)
    a.locator("#reviewInput").fill(b.locator("#reviewOutput").input_value())
    a.locator("#reviewConnect").click()
    expect(b.locator("#review pre")).to_contain_text("multipath", timeout=15000)
    expect(b.locator(".sg-actions select")).to_have_value("AWGN reference")
    b.locator("#reviewApply").click()
    expect(b.locator(".sg-actions select")).to_have_value("Two paths")
    a.locator("#reviewClose").click()
    b.locator(".sg-actions select").select_option("Clean loopback")
    expect(a.locator("#reviewBadge")).to_have_text("Review changes")
    a.locator("#reviewBadge").click()
    expect(a.locator("#review pre")).to_contain_text("ideal")
    a.locator("#reviewApply").click()
    expect(a.locator(".sg-actions select")).to_have_value("Clean loopback")
    a.locator("#undo").click()
    expect(a.locator(".sg-actions select")).to_have_value("Two paths")
    expect(a.locator("#reviewBadge")).to_be_hidden()
    expect(b.locator("#reviewBadge")).to_be_hidden()
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=["chromium", "firefox"], default="chromium")
    parser.add_argument("--executable")
    parser.add_argument("--file-only", action="store_true")
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        with browser.new_context() as first, browser.new_context(viewport={"width":390, "height":850}) as second:
            exercise(first, second, base, args.file_only)
        browser.close()
        print("File review passed" if args.file_only else "Live and file review passed")
