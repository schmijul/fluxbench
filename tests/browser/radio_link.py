"""Exercise both NR payload directions and the frame/session switch."""
import argparse
from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS, static_server


def exercise(page, base, viewport):
    loc = page.locator
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(base + "studio.html#radio")
    expect(loc(".rd-verdict")).to_have_text("FCS passed")
    loc("#rd-mode").select_option("nr-pdsch")
    expect(loc(".rd-verdict")).to_have_text("CRC passed", timeout=15000)
    expect(loc(".rd-message")).to_contain_text("LDPC BG2")
    loc('select[name="bandwidth"]').select_option("20")
    loc('[name="data"]').fill("Fluxbench")
    loc(".rd form button.primary").click()
    expect(loc(".rd-verdict")).to_have_text("CRC passed", timeout=15000)
    expect(loc(".rd-message")).to_contain_text("LDPC BG1")
    loc("#rd-mode").select_option("nr-pusch")
    expect(loc(".rd-verdict")).to_have_text("CRC passed", timeout=15000)
    with page.expect_download() as downloaded:
        loc(".rd-bytes").click()
    assert downloaded.value.path().read_bytes().startswith(b"Fluxbench")
    assert page.evaluate("document.documentElement.scrollWidth") <= viewport["width"]
    loc("#rd-mode").select_option("sa")
    expect(loc(".sa-start")).to_be_visible()
    page.get_by_role("button", name="Back to frames").click()
    expect(loc("#rd-mode")).to_have_value("nr-pusch")
    expect(loc(".rd-verdict")).to_have_text("CRC passed", timeout=15000)
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox"), default="chromium")
    parser.add_argument("--executable")
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in VIEWPORTS:
            with browser.new_context(viewport=viewport) as context:
                exercise(context.new_page(), base, viewport)
                print("Passed", args.browser, viewport)
        browser.close()
