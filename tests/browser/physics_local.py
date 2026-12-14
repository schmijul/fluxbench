"""Exercise the coupled loads, thermal feedback and full-wave workflow."""
import argparse
import json

from playwright.sync_api import expect, sync_playwright
from smoke import workbench_server, DESKTOP, MOBILE


def run(page, url, viewport, native):
    loc = page.locator
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)
    page.goto(url + '/studio.html#physics')

    def check():
        assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
        assert not errors, errors

    def download(selector):
        with page.expect_download() as downloaded:
            loc('.ph-3d ' + selector).click()
        return downloaded.value.path().read_bytes()

    loc('[data-physics=harmonic]').click()
    loc('select[name=topology]').select_option('pair')
    expect(loc('.ph-details')).to_contain_text('Load A')
    check()
    loc('[data-physics=thermal]').click()
    loc('select[name=heater]').select_option('load')
    loc('select[name=boardModel]').select_option('layers')
    expect(loc('.ph-details')).to_contain_text('Solver residual')
    check()
    for attempt in range(2):
        loc('[data-physics=fields]').click()
        expect(loc('.ph-3d [data-run]')).to_be_disabled()
        loc('.ph-3d [type=checkbox]').check()
        expect(loc('.ph-3d [data-run]')).to_be_enabled()
        check()
        if not attempt:
            loc('[data-physics=harmonic]').click()
            expect(loc('.ph-details')).to_contain_text('Load A')
            expect(loc('.ph-3d canvas')).to_have_count(0)
    if native:
        loc('.ph-3d [data-run]').click()
        completed = loc('.ph-3d [data-transfer]:visible, .ph-3d [role=alert]:visible')
        expect(completed).to_be_visible(timeout=300000)
        assert not loc('.ph-3d [role=alert]').is_visible(), completed.text_content()
        check()
        assert b'# Hz S RI R 50' in download('[data-export]')
        result = json.loads(download('[data-report]'))
        assert len(result['runs']) == 4 and len(result['sweep']) == 101
        loc('.ph-3d [data-transfer]').click()
        expect(loc('#net-imp')).to_contain_text('50 Ω')
        expect(page.get_by_text('coupon.s2p', exact=False).first).to_be_visible()
        check()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium', 'firefox'], default='chromium')
    parser.add_argument('--executable')
    parser.add_argument('--native', action='store_true', help='Run the openEMS reference coupon on desktop')
    args = parser.parse_args()
    with workbench_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in (MOBILE, DESKTOP):
            with browser.new_context(viewport=viewport) as context:
                run(context.new_page(), base, viewport, args.native and viewport == DESKTOP)
                print('Passed local RF & PCB', args.browser, viewport)
        browser.close()
