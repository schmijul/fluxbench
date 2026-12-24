"""Local numeric semiconductor model import and persistence, no native solver required."""
import argparse
from smoke import workbench_server, DESKTOP, MOBILE
from playwright.sync_api import sync_playwright, expect


def run(page, base):
    loc = page.locator
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base + '/studio.html#circuit')
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-example]').select_option('mos')
    loc('[data-current]').select_option('M1')
    expect(loc('[data-model]')).to_have_value('fb-m-1')
    loc('[data-model]').select_option('fb-m-pmos-1')
    expect(loc('[data-model]')).to_have_value('fb-m-pmos-1')
    authored = b'V1 in 0 -5\nR1 in out 1k\nV2 gate 0 -1.5\nM1 out gate 0 0 sample W=1u L=1u\n.model sample PMOS(LEVEL=1 KP=.02 VTO=-1)'
    loc('#actions input[type=file]').set_input_files({'name': 'local.cir', 'mimeType': 'text/plain', 'buffer': authored})
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-current]').select_option('M1')
    expect(loc('[data-model]')).to_have_value('fb-m-pmos-1')
    expect(loc('[data-kp]')).to_have_value('0.02')
    page.reload()
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-current]').select_option('M1')
    expect(loc('[data-model]')).to_have_value('fb-m-pmos-1')
    expect(loc('[data-kp]')).to_have_value('0.02')
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium', 'firefox'], default='chromium')
    parser.add_argument('--executable')
    args = parser.parse_args()
    with workbench_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        for viewport in (DESKTOP, MOBILE):
            with browser.new_context(viewport=viewport) as context:
                run(context.new_page(), base)
                print('Semiconductor import and reload passed:', viewport['width'])
        browser.close()
