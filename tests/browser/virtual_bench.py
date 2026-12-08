"""Exercise a user-built digital circuit at desktop and mobile sizes.

python tests/browser/virtual_bench.py --browser chromium --executable /usr/bin/chromium
"""
import argparse
import json
import re
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server, VIEWPORTS

SKETCH = '''void setup() {
  pinMode(2, INPUT);
  pinMode(13, OUTPUT);
}
void loop() {
  digitalWrite(13, digitalRead(2));
  delay(20);
}'''


def add(page, name, mobile):
    # The catalog is a closed drawer at every viewport.
    page.locator('#libraryToggle').click()
    page.get_by_role('button', name='Add ' + name, exact=True).click()


def endpoint(page, part_type, pin):
    values = page.locator('#benchFrom option').evaluate_all('(options) => options.map(o => o.value)')
    matches = [json.loads(v) for v in values if v and json.loads(v)[0].startswith(part_type + '-') and json.loads(v)[1] == pin]
    assert len(matches) == 1, (part_type, pin, matches)
    return matches[0]


def connect(page, a, b, success=True):
    page.locator('#benchFrom').select_option(json.dumps(a, separators=(',', ':')))
    page.locator('#benchTo').select_option(json.dumps(b, separators=(',', ':')))
    page.locator('#benchConnect').click()
    status = page.locator('#benchWireStatus')
    if success:
        expect(status).to_have_text('Pins connected.')
    else:
        expect(status).not_to_have_text('Pins connected.')
        assert status.inner_text().strip()


def probe(page, endpoint_value, expected):
    page.locator('#benchProbe').select_option(json.dumps(endpoint_value, separators=(',', ':')))
    expect(page.locator('#benchProbeReading')).to_contain_text(expected, timeout=5000)


def check_live(page, uno, button):
    page.locator('#run').click()
    expect(page.locator('#status')).to_contain_text('Running')
    for pin in ('D2', 'D13'):
        probe(page, [uno, pin], 'LOW')
    toggle = page.locator(f'button[data-bench-button-id="{button}"]')
    expect(toggle).to_have_attribute('aria-pressed', 'false')
    toggle.click()
    for pin in ('D2', 'D13'):
        probe(page, [uno, pin], 'HIGH')
    toggle.click()
    for pin in ('D2', 'D13'):
        probe(page, [uno, pin], 'LOW')
    expect(page.locator('#status')).to_contain_text('Running')


def exercise(browser, page, url, viewport):
    page.goto(url)
    expect(page.locator('#projectTitle')).to_have_text('Untitled bench')
    expect(page.locator('#count')).to_have_text('0 components')
    expect(page.locator('#perspective')).to_have_value('top')
    expect(page.locator('#benchToolsDrawer')).not_to_have_attribute('open', '')
    expect(page.locator('#consoleDrawer')).not_to_have_attribute('open', '')
    expect(page.locator('#library')).not_to_have_class(re.compile(r'\bopen\b'))
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']

    # The new drawers are usable without a mouse, and 3D remains opt-in.
    page.locator('#libraryToggle').focus()
    page.keyboard.press('Enter')
    expect(page.locator('#library')).to_have_class(re.compile(r'\bopen\b'))
    page.keyboard.press('Escape')
    expect(page.locator('#library')).not_to_have_class(re.compile(r'\bopen\b'))
    page.locator('#perspective').select_option('iso')
    expect(page.locator('#perspective')).to_have_value('iso')
    page.locator('#perspective').select_option('top')
    page.locator('#benchToolsDrawer summary').focus()
    page.keyboard.press('Enter')
    expect(page.locator('#benchToolsDrawer')).to_have_attribute('open', '')
    for name in ('Arduino Uno', 'Push Button', 'LED'):
        add(page, name, viewport['width'] < 500)
    uno = endpoint(page, 'arduino', 'D2')[0]
    button = endpoint(page, 'button', 'OUT')[0]
    led = endpoint(page, 'led', 'A')[0]
    links = [([button, 'OUT'], [uno, 'D2']), ([uno, 'D13'], [led, 'A']), ([uno, 'GND'], [led, 'K'])]
    for a, b in links:
        connect(page, a, b)
    expect(page.locator('#linkcount')).to_have_text('3')
    connect(page, *links[0], success=False)
    connect(page, [uno, '5V'], [led, 'A'], success=False)
    expect(page.locator('#linkcount')).to_have_text('3')
    page.locator('#viewCode').click()
    page.locator('#code').fill(SKETCH)
    page.locator('#viewBench').click()
    check_live(page, uno, button)
    page.locator('#run').click()
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    portable = downloaded.value.path().read_bytes()
    data = json.loads(portable)
    assert data['scripts'][uno] == SKETCH
    assert len(data['wires']) == 3
    assert all(any(w['from'] == a and w['to'] == b for w in data['wires']) for a, b in links)
    with browser.new_context(viewport=viewport) as context:
        imported = context.new_page()
        imported.goto(url)
        expect(imported.locator('#projectTitle')).to_have_text('Untitled bench')
        imported.locator('#projectMenu').click()
        imported.locator('#projectFile').set_input_files({'name': 'circuit.fluxbench.json', 'mimeType': 'application/json', 'buffer': portable})
        expect(imported.locator('#linkcount')).to_have_text('3')
        imported.locator('#viewCode').click()
        expect(imported.locator('#code')).to_have_value(SKETCH)
        imported.locator('#viewBench').click()
        imported.locator('#benchToolsDrawer summary').click()
        check_live(imported, uno, button)


def exercise_pointer_wiring(page, url):
    # Collect real projected pin labels from the canvas drawing, then use
    # pointer events rather than the form controls to rebuild the return.
    page.add_init_script(r'''
      window.__fluxbenchPins = {};
      const original = CanvasRenderingContext2D.prototype.arc;
      const text = CanvasRenderingContext2D.prototype.fillText;
      const anchors = new WeakMap();
      CanvasRenderingContext2D.prototype.arc = function(x, y, radius, ...rest) {
        if (this.canvas.id === 'canvas') {
          if (radius === 3.5) anchors.set(this, { x, y });
          else anchors.delete(this);
        }
        return original.call(this, x, y, radius, ...rest);
      };
      CanvasRenderingContext2D.prototype.fillText = function(label, ...args) {
        const pin = anchors.get(this);
        if (pin && (label === 'GND' || label === 'K')) window.__fluxbenchPins[label] = pin;
        return text.call(this, label, ...args);
      };
    ''')
    page.goto(url)
    page.locator('#blankExamples').click()
    page.locator('#loadButtonLedExample').click()
    expect(page.locator('#perspective')).to_have_value('top')
    page.wait_for_function('window.__fluxbenchPins.GND && window.__fluxbenchPins.K')
    anchors = page.evaluate('window.__fluxbenchPins')
    page.locator('#consoleDrawer summary').click()
    page.get_by_role('row').filter(has_text='Ground').get_by_role('button', name='Remove connection').click()
    expect(page.locator('#linkcount')).to_have_text('2')
    page.locator('#consoleDrawer summary').click()
    page.locator('[data-tool="wire"]').click()
    for name in ('GND', 'K'):
        pin = anchors[name]
        page.locator('#canvas').click(position={'x': pin['x'], 'y': pin['y']})
    expect(page.locator('#linkcount')).to_have_text('3')
    expect(page.locator('#hint')).to_have_text('Connection added')
    page.locator('#consoleDrawer summary').click()
    expect(page.get_by_role('row').filter(has_text='Ground')).to_contain_text('LED')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as url, sync_playwright() as playwright:
        browser = getattr(playwright, args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, accept_downloads=True) as context:
                    page = context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    exercise(browser, page, url, viewport)
                    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
                    assert not errors, errors
                    with browser.new_context(viewport=viewport) as pointer_context:
                        exercise_pointer_wiring(pointer_context.new_page(), url)
                    print(f"{args.browser} {viewport['width']}×{viewport['height']}: passed", flush=True)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
