"""Test the integrated breadboard from the actual FluxBench entry point.

Automated flow only; it is not evidence of human usability.
"""
import argparse
from contextlib import nullcontext
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server
from click_measure import open_fixture, rf_fixture

VIEWPORTS = ({"width": 1440, "height": 1000}, {"width": 390, "height": 850})


def exercise(page, viewport):
    """Existing project stays intact while the independent board runs."""
    mobile = viewport["width"] < 500
    page.goto(page.test_url)
    expect(page.locator("#projectTitle")).to_have_text("Untitled bench")
    page.locator("#projectMenu").click()
    page.locator("#loadBlinkExample").click()
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")

    # Workbench switching must neither discard nor replace the user's project.
    page.locator("#viewBreadboard").click()
    panel = page.locator("#breadboardPanel")
    expect(panel).to_be_visible()
    button = page.locator("#pressButton")
    handle = page.locator("#groundHandle")
    d13, led = page.locator("#statusD13"), page.locator("#statusLED")
    ground = page.locator("#statusGround")
    expect(button).to_be_visible()
    expect(handle).to_be_hidden()
    expect(d13).to_have_text("LOW")
    expect(led).to_have_text("OFF")
    expect(ground).to_have_text("Connected")
    (button.tap if mobile else button.click)()
    expect(d13).to_have_text("HIGH")
    expect(led).to_have_text("ON")
    expect(handle).to_be_visible()
    (handle.tap if mobile else handle.click)()
    far = page.locator('[data-hole="GND10"]')
    expect(far).to_have_attribute("data-valid", "true")
    (far.tap if mobile else far.click)()
    expect(d13).to_have_text("HIGH")
    expect(led).to_have_text("OFF")
    expect(ground).to_have_text("Open")

    # Touch path out and back, followed by keyboard navigation.
    (handle.tap if mobile else handle.click)()
    near = page.locator('[data-hole="GND5"]')
    (near.tap if mobile else near.click)()
    expect(led).to_have_text("ON")
    expect(ground).to_have_text("Connected")

    handle.focus()
    page.keyboard.press("Enter")
    expect(far).to_be_focused()
    page.keyboard.press("ArrowRight")
    expect(page.locator('[data-hole="GND11"]')).to_be_focused()
    page.keyboard.press("ArrowLeft")
    expect(far).to_be_focused()
    page.keyboard.press("Enter")
    expect(led).to_have_text("OFF")
    handle.focus()
    page.keyboard.press("Space")
    expect(near).to_be_focused()
    page.keyboard.press("Escape")
    expect(led).to_have_text("OFF")
    handle.focus()
    page.keyboard.press("Space")
    page.keyboard.press("Space")
    expect(led).to_have_text("ON")
    button.focus()
    page.keyboard.press("Enter")
    expect(led).to_have_text("OFF")

    page.locator("#viewBench").click()
    expect(page.locator("#projectTitle")).to_have_text("Arduino Blink")
    expect(page.locator("#canvas")).to_be_visible()
    expect(page.locator("#viewCode")).to_be_visible()
    expect(page.locator("#viewFpga")).to_be_visible()
    page.locator("#viewBreadboard").click()
    expect(button).to_be_visible()

    # A previously mounted Arduino demo must stay out of an RF project.
    page.locator("#viewBench").click()
    project = rf_fixture()
    open_fixture(page, project)
    page.locator("#save").click()
    page.locator("#viewBreadboard").click()
    expect(page.locator("#breadboardEmpty")).to_contain_text("No breadboard in this project")
    expect(button).to_be_hidden()
    page.locator("#openBreadboardDemo").click()
    expect(button).to_be_visible()
    page.locator("#viewBench").click()
    page.reload()
    expect(page.locator("#projectTitle")).to_have_text(project["name"])
    expect(page.locator("#linkcount")).to_have_text(str(len(project["wires"])))


def exercise_retry(page, url):
    # A bad fragment causes a failure *after* attaching the shadow root.
    # Retry must still be visible and able to initialize the same host.
    page.route("**/breadboard/experiment.html",
               lambda route: route.fulfill(status=200, content_type="text/html",
                                          body="<p>Incomplete experiment fixture</p>"),
               times=1)
    page.goto(url + "#breadboard")
    retry = page.get_by_role("button", name="Try again", exact=True)
    expect(retry).to_be_visible(timeout=5000)
    retry.click()
    button = page.locator("#pressButton")
    expect(button).to_be_visible()
    button.click()
    expect(page.locator("#statusLED")).to_have_text("ON")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium", "firefox"), required=True)
    parser.add_argument("--executable")
    parser.add_argument("--url", help="Use an already running FluxBench URL")
    args = parser.parse_args()
    with (nullcontext(args.url) if args.url else static_server()) as url, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, has_touch=viewport["width"] < 500) as context:
                    page = context.new_page()
                    page.test_url = url
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    exercise(page, viewport)
                    assert page.evaluate("document.documentElement.scrollWidth") <= viewport["width"]
                    assert not errors, f"JavaScript errors: {errors}"
                    exercise_retry(context.new_page(), url)
                    print(f"{args.browser} {viewport['width']}×{viewport['height']}: breadboard passed", flush=True)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
