"""Exercise the actual Workbench Circuit DC panel with a portable project."""
import argparse
from playwright.sync_api import expect, sync_playwright
from blink_bench import REPO, static_server

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as url, sync_playwright() as runtime:
        options = {'executable_path': args.executable} if args.executable else {}
        browser = getattr(runtime, args.browser).launch(**options)
        page = browser.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.locator('#projectMenu').click()
        page.locator('#projectFile').set_input_files(REPO / 'dist/examples/wired-divider.fluxbench.json')
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        if page.locator('#consoleDrawer').get_attribute('open') is None:
            page.locator('#consoleDrawer summary').click()
        page.get_by_role('button', name='Circuit DC').click()
        expect(page.locator('#panel')).to_contain_text('lower.P1: 2.500 V')
        expect(page.locator('#panel')).to_contain_text('lower (P1 → P2): 0.250 mA')
        page.locator('[data-panel="links"]').click()
        page.locator('button[data-wire="2"]').click()
        page.get_by_role('button', name='Circuit DC').click()
        expect(page.locator('#panel')).to_contain_text('lower.P1: 5.000 V')
        assert not errors, errors
        browser.close()

if __name__ == '__main__':
    main()
