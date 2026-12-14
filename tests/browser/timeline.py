"""Link time-domain events to a gated spectrum and the OFDM symbol."""
import argparse
import json
from blink_bench import VIEWPORTS, static_server
from playwright.sync_api import expect, sync_playwright


def exercise(page, base):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(8000)
    page.goto(base + "studio.html#instruments")
    item = page.locator
    item('.inst [name=source]').select_option('rx')
    item('.inst [data-view=time]').click()
    expect(item('.ins-display')).to_be_visible()
    item('.ins-time summary').click()
    position = item('[data-position]')
    position.fill("45")
    position.press("Enter")
    position.blur()
    expect(item('.ins-symbol span')).to_contain_text("RX symbol 2")
    assert item('.ins-symbol svg circle').count() > 0
    events = dict(format="fluxbench.events.v1", events=[
        dict(source="FPGA", time=32e-6, label="Trigger"),
        dict(source="SCPI", time=65e-6, label="Meter 0.3 V")])
    item('[data-events-file]').set_input_files({
        "name": "trace.json", "mimeType": "application/json", "buffer": json.dumps(events).encode()})
    item('[data-timed] button').first.click()
    expect(position).to_have_value('32')
    expect(item('.ins-symbol span')).to_contain_text('RX symbol 1')
    item('[data-gate]').check()
    item('.inst [data-view=spectrum]').click()
    expect(item('.inst [data-note]')).to_contain_text("Window")
    item('[data-timed] button').last.click()
    expect(position).to_have_value('65')
    expect(item('.ins-symbol span')).to_contain_text('RX symbol 3')
    item('[data-clear-events]').click()
    expect(item('[data-timed] button')).to_have_count(0)
    assert not errors, errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=["chromium", "firefox"], default="chromium")
    parser.add_argument("--executable")
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in VIEWPORTS:
            with browser.new_context(viewport=viewport) as context:
                exercise(context.new_page(), base)
                print("Passed timeline", args.browser, viewport)
        browser.close()
