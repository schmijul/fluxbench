"""Verify channel training, reference comparison and impairment persistence."""
import argparse
import json

from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS, static_server


def exercise(page, base):
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "studio.html#arrays")
    pane = page.locator('.ar-lab')
    expect(page.locator('#status')).to_have_text('Array analysis ready')
    pane.locator('[name=channelSource]').select_option('estimated')
    expect(pane.locator('.ar-note')).to_contain_text('Estimated from')
    pane.get_by_text('RF impairments', exact=True).click()
    for key, value in [('doppler', '650'), ('sfo', '17'), ('backoff', '3')]:
        field = pane.locator('[name=' + key + ']')
        field.fill(value)
        field.press('Tab')
        expect(pane).to_have_attribute('aria-busy', 'false')
    pane.locator('.ar-compare summary').click()
    expect(pane.locator('.ar-training')).to_contain_text('Channel NMSE')
    expect(pane.locator('.ar-compare')).to_contain_text('Upper ACLR')
    expect(pane.locator('.ar-compare')).to_contain_text('BLER')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    with page.expect_download() as downloaded:
        page.get_by_role('button', name='Export results').click()
    report = json.loads(downloaded.value.path().read_text())
    assert report['config']['sfo'] == 17
    assert report['result']['comparison']['estimated']['ber'] == report['result']['ber']
    saved = pane.locator('.ar-training').text_content()
    page.reload()
    expect(pane.locator('[name=channelSource]')).to_have_value('estimated')
    expect(pane.locator('.ar-training')).to_have_text(saved)
    pane.locator('[name=mode]').select_option('beam')
    expect(pane.locator('.ar-metrics')).to_contain_text('Array gain')
    expect(pane.locator('.ar-compare')).to_be_hidden()
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), default='chromium')
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in VIEWPORTS:
            with browser.new_context(viewport=viewport) as context:
                exercise(context.new_page(), base)
                print('Passed', args.browser, viewport)
        browser.close()
