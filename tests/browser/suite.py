"""Exercise the shared studio navigation, appearance, persistent inspector and real experiments."""
import argparse
import json
from playwright.sync_api import expect, sync_playwright
from blink_bench import REPO, static_server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    options = {'executable_path': args.executable} if args.executable else {}
    # This suite covers the shared shell and real behavioral simulation; the
    # dedicated Chromium suite separately verifies real WebGL and navigation.
    if args.browser == 'chromium':
        options['args'] = ['--disable-webgl']
    else:
        options['firefox_user_prefs'] = {'webgl.disabled': True}
    with static_server() as url, sync_playwright() as runtime:
        browser = getattr(runtime, args.browser).launch(**options)
        page = browser.new_page(viewport={'width':1360,'height':920}, accept_downloads=True)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.locator('#projectTitle')).to_have_text('Untitled bench')
        page.locator('#projectMenu').click()
        page.locator('#projectFile').set_input_files(REPO / 'dist/examples/wired-divider.fluxbench.json')
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        if page.locator('#consoleDrawer').get_attribute('open') is None:
            page.locator('#consoleDrawer summary').click()
        page.get_by_role('button',name='Circuit DC').click()
        expect(page.locator('#panel')).to_contain_text('lower.P1: 2.500 V')
        page.locator('#suiteRfNav').click()
        expect(page.locator('#suiteRfNav')).to_have_attribute('aria-current','page')
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        page.locator('#viewRfLink').click()
        expect(page.locator('#rfLinkPanel')).to_be_visible()
        page.locator('#studioNav a[href="#lab"]').click()
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        page.locator('#suitePanel').click()
        expect(page.locator('body')).to_have_attribute('data-inspector-side','left')
        page.locator('#suiteTheme').click()
        expect(page.locator('html')).to_have_attribute('data-theme','dark')
        # Delay the optional WebGL module deliberately: appearance and the real
        # behavioral model must already be usable (no race with GPU startup).
        renderer_routes = []
        page.route('**/robotics/webgl-view.mjs', lambda route: renderer_routes.append(route))
        with page.expect_request('**/robotics/webgl-view.mjs'):
            page.locator('#studioNav a[href="robotics/"]').click()
        expect(page.locator('html')).to_have_attribute('data-theme','dark')
        expect(page.locator('body')).to_have_attribute('data-inspector-side','left')
        expect(page.locator('#readout')).to_contain_text('5.82 V')
        expect(page.locator('#scene')).to_have_attribute('data-renderer','loading')
        expect(page.locator('#designMode')).to_be_disabled()
        assert len(renderer_routes)==1
        renderer_routes[0].continue_()
        page.unroute('**/robotics/webgl-view.mjs')
        expect(page.locator('#scene')).to_have_attribute('data-renderer','fallback',timeout=20000)
        page.locator('#suiteTheme').click()
        page.locator('#suitePanel').click()
        expect(page.locator('body')).to_have_attribute('data-inspector-side','right')
        page.locator('#play').click()
        page.wait_for_function("Number(document.querySelector('#seek').value)>10")
        page.locator('#play').click()
        page.locator('#fault').select_option('weak-battery')
        expect(page.locator('#readout')).to_contain_text('3.69 V')
        page.locator('#camera').select_option('top')
        page.locator('#showInspector').click()
        expect(page.locator('#robotInspector')).to_be_hidden()
        page.locator('#showInspector').click()
        expect(page.locator('#robotInspector')).to_be_visible()
        with page.expect_download() as download:
            page.locator('#download').click()
        assert len(json.loads(download.value.path().read_text())['frames'])==300
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth') == 390
        page.goto(url+'#lab')
        expect(page.locator('#studioNav')).to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth') <= 390
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
