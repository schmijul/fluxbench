"""Drive the free-space RF workbench from the catalog through export and re-import."""
import argparse
import json
from math import log10, pi

from playwright.sync_api import expect, sync_playwright

from blink_bench import VIEWPORTS, static_server
from click_measure import cable_point, dbm, open_fixture
from virtual_bench import add, connect, endpoint


def set_number(page, group, label, value):
    field = page.get_by_role('group', name=group, exact=True).get_by_label(label, exact=True)
    field.fill(str(value))
    field.press('Enter')


def pick_air_path(page, touch):
    canvas = page.locator('#canvas').bounding_box()
    # The bundled air path occupies the centre of the fitted fixture, away
    # from its IN/OUT connectors and their real canvas measurement targets.
    x, y = canvas['x'] + canvas['width'] / 2, canvas['y'] + canvas['height'] / 2
    (page.touchscreen.tap if touch else page.mouse.click)(x, y)
    expect(page.locator('#inspector')).to_be_visible()


def assert_dbm(page, sel, expected):
    expect(page.locator(sel)).to_contain_text(f'{expected:.1f} dBm')
    assert abs(dbm(page, sel) - expected) < .11


def exercise(browser, page, url, viewport):
    mobile = viewport['width'] < 500
    page.goto(url)
    open_fixture(page, {
        'format': 'fluxbench', 'version': 1, 'name': 'RF build',
        'parts': [
            {'id': 'tx', 'type': 'usrp', 'x': -120, 'y': -100, 'props': {}},
            {'id': 'rx', 'type': 'usrp', 'x': 120, 'y': 100, 'props': {}},
        ],
        'wires': [], 'scripts': {},
    })
    if mobile:
        add(page, 'Free-space RF Link', mobile)
    else:
        page.locator('#libraryToggle').click()
        card = page.get_by_role('button', name='Add Free-space RF Link', exact=True)
        canvas = page.locator('#canvas')
        size = canvas.bounding_box()
        card.drag_to(canvas, target_position={'x': size['width']/2, 'y': size['height']/2})
    expect(page.locator('#inspector h3')).to_have_text('Free-space RF Link')
    expect(page.locator('#inspector .airpath-status')).to_contain_text('10.00 m')
    expect(page.get_by_text('360° is omnidirectional', exact=False)).not_to_be_visible()
    page.locator('#benchToolsDrawer summary').click()
    air = endpoint(page, 'rfAirPath', 'IN')[0]
    connect(page, ['tx', 'TX'], [air, 'IN'])
    connect(page, [air, 'OUT'], ['rx', 'RX'])
    page.locator('#benchToolsDrawer summary').click()
    page.locator('#run').click()
    expect(page.locator('#airPathDistance')).to_have_text('10.00 m')
    expect(page.locator('#airPathTxGain')).to_have_text('2.0 dBi')
    expect(page.locator('#receiverReadouts [data-rx-id="rx"]')).to_contain_text('dBm')
    page.locator('#run').click()
    expect(page.locator('#airPathOutput')).not_to_be_visible()
    page.locator('#save').click()

    page.locator('#projectMenu').click()
    page.get_by_role('button', name='Load free-space link', exact=True).click()
    expect(page.locator('#projectTitle')).to_have_text('Directional link')
    pick_air_path(page, mobile)
    expect(page.locator('#inspector h3')).to_have_text('Direct air path')
    # Opening on touch must not also operate a newly revealed number spinner.
    expect(page.get_by_role('group', name='TX', exact=True).get_by_label('X (m)', exact=True)).to_have_value('0')
    page.locator('#run').click()

    fspl_10 = 20 * log10(4 * pi * 10 * 915_000_000 / 299_792_458)
    expected_10 = -15 - 1 + 8 + 8 - fspl_10
    receiver = '#receiverReadouts [data-rx-id="rx"]'
    expect(page.locator('#airPathLoss')).to_have_text(f'{fspl_10:.1f} dB')
    expect(page.locator('#airPathCarrier')).to_have_text('915.000 MHz')
    assert_dbm(page, '#airPathInput', -16)
    assert_dbm(page, '#airPathOutput', expected_10)
    assert_dbm(page, receiver, expected_10 - 1)
    if not mobile:
        # Moving the component on the drawn bench must not change its metres.
        frame = page.locator('#canvas').bounding_box()
        x, y = frame['x'] + frame['width'] / 2, frame['y'] + frame['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x - 45, y + 30, steps=6)
        page.mouse.up()
        expect(page.locator('#airPathDistance')).to_have_text('10.00 m')
        assert_dbm(page, receiver, expected_10 - 1)

    set_number(page, 'RX', 'X (m)', 20)
    expected_20 = expected_10 - 20 * log10(2)
    expect(page.locator('#airPathDistance')).to_have_text('20.00 m')
    assert_dbm(page, '#airPathOutput', expected_20)
    assert_dbm(page, receiver, expected_20 - 1)
    set_number(page, 'RX', 'Heading (°)', 0)
    expected_away = expected_20 - 25
    expect(page.locator('#airPathRxGain')).to_have_text('-17.0 dBi')
    assert_dbm(page, receiver, expected_away - 1)

    disclosure = page.get_by_text('Antenna patterns', exact=True)
    disclosure.focus()
    page.keyboard.press('Enter')
    expect(page.get_by_text('360° is omnidirectional', exact=False)).to_be_visible()
    set_number(page, 'RX pattern', 'Beamwidth (°)', 360)
    assert_dbm(page, receiver, expected_20 - 1)
    set_number(page, 'RX pattern', 'Beamwidth (°)', 60)
    assert_dbm(page, receiver, expected_away - 1)
    disclosure.click()

    set_number(page, 'RX', 'X (m)', 0)
    expect(page.locator('#inspector .airpath-status')).to_have_text('TX and RX need distinct positions.')
    expect(page.locator(receiver)).to_contain_text('No signal')
    set_number(page, 'RX', 'X (m)', 20)
    name = page.get_by_role('textbox', name='Name', exact=True)
    name.fill('Outdoor comparison')
    name.press('Enter')
    expect(page.locator('#inspector h3')).to_have_text('Outdoor comparison')
    assert_dbm(page, '#airPathOutput', expected_away)
    page.get_by_role('button', name='Close properties', exact=True).click()

    page.locator('#consoleDrawer summary').click()
    page.locator('[data-panel="links"]').click()
    out_row = page.get_by_role('row').filter(has_text='RX radio')
    out_row.get_by_role('button', name='RF cable').click()
    page.get_by_label('Cable length (m)').fill('3')
    page.get_by_label('Attenuation (dB/m)').fill('2')
    page.get_by_role('button', name='Apply', exact=True).click()
    assert_dbm(page, receiver, expected_away - 6)
    page.locator('#consoleDrawer summary').click()
    # Collapsing the drawer changes the canvas CSS box before ResizeObserver
    # repaints the backing store. Wait for the new geometry before reading pixels.
    page.wait_for_function('''() => {
      const canvas = document.querySelector('#canvas');
      const drawer = document.querySelector('#consoleDrawer');
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2.5, Math.max(1, devicePixelRatio || 1));
      return !drawer.open && rect.width > 0 && rect.height > 0 &&
        canvas.width === Math.round(Math.round(rect.width) * dpr) &&
        canvas.height === Math.round(Math.round(rect.height) * dpr);
    }''', timeout=5000)
    # The drawn coax remains tappable even though the adjacent component is
    # a free-space path. Actual cable launch/receive levels differ by 6 dB.
    page.evaluate('''() => {
      window.cableTapTrace = [];
      for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
        document.addEventListener(type, event => {
          const canvas = document.querySelector('#canvas');
          const rect = canvas.getBoundingClientRect();
          window.cableTapTrace.push({
            type, target: event.target.id || event.target.tagName, pointerType: event.pointerType,
            x: event.clientX, y: event.clientY, canvas: [rect.x, rect.y, rect.width, rect.height],
            pixels: [canvas.width, canvas.height], scroll: [scrollX, scrollY],
          });
        }, {capture: true});
      }
    }''')
    attempted = []
    tap = page.touchscreen.tap if mobile else page.mouse.click
    try:
        for quantile in (.35, .58, .72, .18, .9):
            pt = cable_point(page, [32, 153, 238], quantile)
            attempted.append(pt)
            tap(pt['x'], pt['y'])
            if 'Outdoor comparison' in page.locator('#measurementLabel').text_content():
                break
        expect(page.locator('#measurementLabel')).to_contain_text('Outdoor comparison')
    except AssertionError:
        print('Air-path cable tap:', viewport, 'attempted', attempted,
              'pointer events', page.evaluate('window.cableTapTrace'), flush=True)
        raise
    page.locator('#benchToolsDrawer summary').click()
    position = page.locator('#measurementPosition')
    position.focus()
    page.keyboard.press('Home')
    assert_dbm(page, '#measurementCurrent', expected_away)
    page.locator('#measurementPin').click()
    position.focus()
    page.keyboard.press('End')
    assert_dbm(page, '#measurementCurrent', expected_away - 6)
    expect(page.locator('#measurementDelta')).to_contain_text('6.0 dB')
    page.locator('#benchToolsDrawer summary').click()
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
    page.locator('#run').click()
    page.locator('#save').click()
    page.reload()
    expect(page.locator('#linkcount')).to_have_text('2')
    page.locator('#run').click()
    assert_dbm(page, receiver, expected_away - 6)
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    exported = json.loads(downloaded.value.path().read_bytes())
    air = next(part for part in exported['parts'] if part['type'] == 'rfAirPath')
    assert air['name'] == 'Outdoor comparison'
    assert air['props']['rxXM'] == 20 and air['props']['rxAzimuthDeg'] == 0
    if mobile:
        assert (air['x'], air['y']) == (-10, 0)
    else:
        assert (air['x'], air['y']) != (-10, 0)
    assert exported['wires'][1]['lengthM'] == 3 and exported['wires'][1]['lossPerM'] == 2
    with browser.new_context(viewport=viewport) as context:
        restored = context.new_page()
        restored.goto(url)
        open_fixture(restored, exported)
        restored.locator('#run').click()
        assert_dbm(restored, receiver, expected_away - 6)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    config = parser.parse_args()
    with static_server() as url, sync_playwright() as playwright:
        with getattr(playwright, config.browser).launch(executable_path=config.executable) as browser:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, has_touch=viewport['width'] < 500, accept_downloads=True) as context:
                    page = context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    exercise(browser, page, url, viewport)
                    assert not errors, errors
                    print(f"{config.browser} free-space RF workbench passed at {viewport['width']}×{viewport['height']}")


if __name__ == '__main__':
    main()
