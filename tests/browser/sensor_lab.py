"""Run the temperature alarm, probe its sensor, then restore the live setting."""
import argparse
from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS, project_action, static_server


def exercise(page, url):
    page.goto(url)
    project_action(page, '#loadSensorExample', 'Load temperature alarm')
    controls = page.locator('#sensorControls')
    expect(controls).to_contain_text('ADC 147')
    page.locator('#run').click()
    expect(controls).to_contain_text('Active buzzer #4 off')
    page.locator('#benchToolsDrawer summary').click()
    page.locator('#measurementTarget').select_option(index=3)
    expect(page.locator('#measurementCurrent')).to_have_text('0.720 V · ADC 147')
    page.locator('#benchToolsDrawer summary').click()
    value = controls.locator('input[type="number"]')
    value.fill('30')
    value.press('Tab')
    expect(page.locator('#measurementCurrent')).to_have_text('0.800 V · ADC 163')
    expect(controls).to_contain_text('LED #3 on')
    expect(controls).to_contain_text('Active buzzer #4 on')
    controls.locator('input[type="range"]').press('ArrowLeft')
    expect(controls).to_contain_text('Active buzzer #4 off')
    expect(page.locator('#status')).to_have_text('Running')
    page.locator('#run').click()  # Stop timer updates before asserting the save notification.
    page.locator('#save').click()
    expect(page.locator('#footstatus')).to_contain_text('saved')
    page.reload()
    expect(value).to_have_value('29')
    expect(controls).to_contain_text('ADC 161')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), default='chromium')
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        with getattr(pw, args.browser).launch(executable_path=args.executable) as browser:
            for viewport in VIEWPORTS:
                page = browser.new_page(viewport=viewport)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                exercise(page, base)
                assert not errors, errors
                assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
                print(f"{args.browser} {viewport['width']} px passed")
                page.close()
