"""Rename distinct components on the bench, then save and reopen the same circuit."""
import argparse
import json

from playwright.sync_api import expect, sync_playwright

from blink_bench import VIEWPORTS, static_server
from click_measure import open_fixture
from virtual_bench import SKETCH, add, check_live, connect, endpoint


def rename(page, text):
    field = page.get_by_role('textbox', name='Name', exact=True)
    expect(field).to_be_visible()
    field.fill(text)
    field.press('Enter')


def exercise(browser, page, url, viewport):
    page.add_init_script('''
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      window.canvasLabels = [];
      CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
        if (this.canvas.id === 'canvas') {
          window.canvasLabels.push(String(text));
          if (window.canvasLabels.length > 2000) window.canvasLabels.shift();
        }
        return fillText.call(this, text, ...args);
      };
    ''')
    page.goto(url)
    mobile = viewport['width'] < 500
    add(page, 'Arduino Uno', mobile)
    rename(page, 'Controller <A>')
    add(page, 'Push Button', mobile)
    rename(page, 'Trigger')
    add(page, 'LED', mobile)
    rename(page, 'Indicator')
    add(page, 'LED', mobile)
    rename(page, 'Indicator')
    expect(page.locator('#inspector h3')).to_have_text('Indicator')
    rename(page, '')
    expect(page.locator('#inspector h3')).to_have_text('LED')
    rename(page, '<img>' + 'M' * 180)
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
    page.wait_for_function("window.canvasLabels.some(label => label.startsWith('<img>M') && label.endsWith('…'))")
    expect(page.locator('#inspector h3 img')).to_have_count(0)
    rename(page, 'Spare')
    page.wait_for_function("window.canvasLabels.includes('Controller <A>') && window.canvasLabels.includes('Trigger')")
    page.locator('#benchToolsDrawer summary').click()
    uno = endpoint(page, 'arduino', 'D2')[0]
    button = endpoint(page, 'button', 'OUT')[0]
    title = page.locator('#benchFrom option').filter(has_text='Indicator #3').first
    led = json.loads(title.get_attribute('value'))[0]
    for a, b in (([button, 'OUT'], [uno, 'D2']), ([uno, 'D13'], [led, 'A']), ([uno, 'GND'], [led, 'K'])):
        connect(page, a, b)
    page.locator('#viewCode').click()
    expect(page.locator('#board option:checked')).to_have_text('Controller <A> · 1')
    page.locator('#code').fill(SKETCH)
    page.locator('#viewBench').click()
    check_live(page, uno, button)
    expect(page.locator(f'button[data-bench-button-id="{button}"]')).to_have_text('Trigger: released')
    expect(page.locator('#panel')).to_contain_text('Controller <A> #1')
    rename(page, 'Indicator')
    expect(page.locator('#status')).to_contain_text('Running')
    expect(page.locator('#benchFrom option').filter(has_text='Indicator #4').first).to_have_count(1)
    rename(page, 'Spare')
    expect(page.locator('#status')).to_contain_text('Running')
    page.locator('#measurementTarget').select_option(index=1)
    expect(page.locator('#measurementLabel')).to_contain_text('Trigger #2 · OUT → Controller <A> #1 · D2')
    page.locator('#run').click()
    page.locator('#save').click()
    page.reload()
    expect(page.locator('#linkcount')).to_have_text('3')
    page.locator('#consoleDrawer summary').click()
    expect(page.locator('#panel')).to_contain_text('Controller <A>')
    expect(page.locator('#panel')).to_contain_text('Indicator')
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    exported = json.loads(downloaded.value.path().read_bytes())
    assert [p['name'] for p in exported['parts']] == ['Controller <A>', 'Trigger', 'Indicator', 'Spare']
    assert [w['from'] for w in exported['wires']] == [[button, 'OUT'], [uno, 'D13'], [uno, 'GND']]
    assert [w['to'] for w in exported['wires']] == [[uno, 'D2'], [led, 'A'], [led, 'K']]
    with browser.new_context(viewport=viewport) as context:
        imported = context.new_page()
        imported.goto(url)
        open_fixture(imported, exported)
        expect(imported.locator('#linkcount')).to_have_text('3')
        imported.locator('#benchToolsDrawer summary').click()
        check_live(imported, uno, button)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    config = parser.parse_args()
    with static_server() as url, sync_playwright() as playwright:
        with getattr(playwright, config.browser).launch(executable_path=config.executable) as browser:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, accept_downloads=True) as context:
                    page = context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    exercise(browser, page, url, viewport)
                    assert not errors, errors
                    print(f"{config.browser} {viewport['width']}×{viewport['height']}: passed")


if __name__ == '__main__':
    main()
