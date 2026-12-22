"""Probe the rendered Workbench cables with ordinary pointer and touch events."""
import argparse
import json
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

from blink_bench import VIEWPORTS, static_server

RF_SENT = [248, 0, 174]
RF_FILTERED = [0, 144, 255]

def fixture(part_rows, wire_rows, name, scripts=None):
    return {'format': 'fluxbench', 'version': 1, 'name': name,
            'parts': [dict(id=id, type=kind, x=x, y=y, props=props)
                      for id, kind, x, y, props in part_rows],
            'wires': [dict(id=id, **{'from': a, 'to': b}, color=color, lengthM=length, lossPerM=loss)
                      for id, a, b, color, length, loss in wire_rows],
            'scripts': scripts or {}}

def rf_fixture():
    path=Path(__file__).resolve().parents[2] / 'dist/examples/rf-probe.fluxbench.json'
    return json.loads(path.read_text())


def open_fixture(page, data):
    page.locator('#projectMenu').click()
    page.locator('#projectFile').set_input_files({
        'name':'probe.fluxbench.json', 'mimeType':'application/json',
        'buffer':json.dumps(data).encode()})
    expect(page.locator('#projectTitle')).to_have_text(data['name'])

def cable_point(page, color, quantile=.5):
    """Locate a real stroke in canvas pixels, not a mock event or invisible hook."""
    pt = page.locator('#canvas').evaluate("""(canvas, {color, q}) => {
      const w = canvas.width, h = canvas.height, rect = canvas.getBoundingClientRect();
      const p = canvas.getContext('2d').getImageData(0,0,w,h).data;
      const candidates = [];
      const sx=rect.width/w,sy=rect.height/h;
      for(let y=14;y<h-14;y++) for(let x=14;x<w-14;x++){
        const i=(y*w+x)*4;
        const distance=Math.abs(p[i]-color[0])+Math.abs(p[i+1]-color[1])+Math.abs(p[i+2]-color[2]);
        if(distance<130 && document.elementFromPoint(rect.left+x*sx,rect.top+y*sy)===canvas) candidates.push({x,y});
      }
      if(!candidates.length) return null;
      const {x,y}=candidates[Math.floor((candidates.length-1)*q)];
      return {x:rect.left+x*rect.width/w, y:rect.top+y*rect.height/h};
    }""", {'color': color, 'q': quantile})
    assert pt, f'No rendered cable pixels found for {color}'
    return pt

def measure_cable(page, color, touch=False, quantile=.5):
    p = cable_point(page, color, quantile)
    (page.touchscreen.tap if touch else page.mouse.click)(p['x'], p['y'])

def dbm(page, sel):
    text = page.locator(sel).inner_text().replace('−','-')
    m=re.search(r'(-?\d+(?:\.\d+)?)\s*dBm', text)
    assert m, text
    return float(m.group(1))

def exercise(page, url, viewport):
    touch=viewport['width'] < 500
    page.goto(url)
    open_fixture(page, rf_fixture())
    page.locator('#run').click()
    expect(page.locator('#status')).to_contain_text('Running')
    expect(page.locator('#linkcount')).to_have_text('3')
    receiver=page.locator('#receiverReadouts [data-rx-id="rx"]')
    expect(receiver).to_be_visible()
    expect(receiver).to_contain_text(re.compile(r'[-−]18\.0 dBm'))
    tap=page.touchscreen.tap if touch else page.mouse.click
    for i, quantile in enumerate((.20,.80,.50)):
        p = cable_point(page, RF_SENT, quantile)
        assert page.evaluate("p => document.elementFromPoint(p.x, p.y) === document.querySelector('#canvas')", p), p
        tap(p['x'], p['y'])
        expect(page.locator('#measurementPanel')).to_be_visible()
        if i==0: early=dbm(page,'#measurementCurrent')
        if i==1:
            later=dbm(page,'#measurementCurrent')
            assert early - later >= 1.5, (early, later)
    before = dbm(page,'#measurementCurrent')
    assert -22 <= before <= -15, before
    page.locator('#measurementPin').click()
    expect(page.locator('#measurementPinned')).to_be_visible()
    measure_cable(page, RF_FILTERED, touch)
    after = dbm(page,'#measurementCurrent')
    assert -26 <= after <= -23, after
    assert after < before and dbm(page,'#measurementBaseline') == before
    expect(page.locator('#measurementDelta')).to_be_visible()
    expect(page.locator('#linkcount')).to_have_text('3')
    # Native select exposes the exact midpoint to keyboard-only users.
    drawer=page.locator('#benchToolsDrawer summary')
    drawer.focus()
    page.keyboard.press('Enter')
    choice=page.locator('#measurementTarget')
    expect(choice).to_have_value('1')
    choice.focus()
    page.keyboard.press('ArrowUp')
    expect(choice).to_have_value('0')
    expect(page.locator('#measurementCurrent')).to_contain_text(re.compile(r'[-−]18\.5 dBm'))
    expect(page.locator('#measurementCable')).to_have_text('3.50 / 7.00 m from source · 3.50 / 7.00 dB loss')
    position=page.locator('#measurementPosition')
    position.focus()
    page.keyboard.press('Home')
    expect(page.locator('#measurementCurrent')).to_contain_text(re.compile(r'[-−]15\.0 dBm'))
    page.keyboard.press('End')
    expect(page.locator('#measurementCurrent')).to_contain_text(re.compile(r'[-−]22\.0 dBm'))
    assert dbm(page,'#measurementBaseline') == before
    drawer.focus()
    page.keyboard.press('Enter')
    page.locator('#run').click()
    expect(page.locator('#status')).to_contain_text('Ready')
    assert not page.locator('#measurementCurrent').is_visible() or 'dBm' not in page.locator('#measurementCurrent').inner_text()
    assert not page.locator('#measurementPinned').is_visible() or 'dBm' not in page.locator('#measurementPinned').inner_text()
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
    page.locator('#consoleDrawer summary').click()
    page.locator('[data-panel="links"]').click()
    page.locator('#panel [data-wire="2"]').click()
    expect(page.locator('#linkcount')).to_have_text('2')
    page.locator('#run').click()
    expect(page.locator('#status')).to_contain_text('Running')
    if receiver.is_visible():
        expect(receiver).to_contain_text('No signal')
    expect(page.locator('#panel')).not_to_contain_text('USRP B200mini #4 · RX')
    # Inspect the actual disconnected RX pin, rather than only testing badge absence.
    page.locator('#benchToolsDrawer summary').click()
    choice=page.locator('#measurementTarget')
    rx_pin=choice.locator('option').filter(has_text=re.compile(r'^USRP B200mini #4 · RX$'))
    choice.select_option(label=rx_pin.text_content())
    expect(page.locator('#measurementCurrent')).to_contain_text('No signal')

def exercise_ideal_cable(page, url, viewport):
    page.goto(url)
    circuit = rf_fixture()
    del circuit['wires'][0]['lengthM']
    del circuit['wires'][0]['lossPerM']
    open_fixture(page, circuit)
    page.locator('#run').click()
    current = page.locator('#measurementCurrent')
    details = page.locator('#measurementCable')
    touch = viewport['width'] < 500
    for location in (.2, .8):
        measure_cable(page, RF_SENT, touch, location)
        expect(current).to_have_text('-15.0 dBm')
        expect(details).to_have_text('Ideal connection · 0 dB loss')
    page.locator('#benchToolsDrawer summary').click()
    expect(page.locator('#measurementPositionRow')).to_be_hidden()
    page.get_by_role('button', name='Add cable model', exact=True).click()
    expect(page.locator('#lengthM')).to_have_value('')
    page.locator('#lengthM').fill('4')
    page.locator('#lossPerM').fill('2')
    page.locator('#wireForm button[type=submit]').click()
    slider = page.locator('#measurementPosition')
    slider.focus()
    page.keyboard.press('End')
    expect(current).to_have_text('-23.0 dBm')
    expect(details).to_have_text('4.00 / 4.00 m from source · 8.00 / 8.00 dB loss')
    page.locator('#save').click()
    page.reload()
    page.locator('#run').click()
    measure_cable(page, RF_SENT, touch)
    expect(details).to_contain_text('/ 8.00 dB loss')
    page.get_by_role('button', name='Edit cable model', exact=True).click()
    page.locator('#removeCableModel').click()
    expect(current).to_have_text('-15.0 dBm')
    expect(details).to_have_text('Ideal connection · 0 dB loss')

def exercise_gpio(page, url, viewport):
    touch=viewport['width'] < 500
    page.goto(url)
    open_fixture(page,fixture(
        [('uno','arduino',-60,-100,{}),('lit','led',50,0,{}),('dark','led',60,110,{})],
        [('driven',['uno','D13'],['lit','A'],'#f800ae',1,0),
         ('floating',['uno','D12'],['dark','A'],'#0090ff',1,0),
         ('return',['uno','GND'],['lit','K'],'#354052',1,0)],
        'Digital Diagnostic',
        {'uno':'void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); } void loop() { delay(10); }'}))
    page.locator('#run').click()
    expect(page.locator('#status')).to_contain_text('Running')
    # Small render differences between browsers change antialiasing and the
    # position of the sampled stroke. Tap a real exposed part of each cable.
    for color, pin, expected in [(RF_SENT,'D13','HIGH'),(RF_FILTERED,'D12','Undriven')]:
        for q in (.25, .48, .72):
            measure_cable(page, color, touch, q)
            if pin in page.locator('#measurementLabel').text_content():
                break
        expect(page.locator('#measurementLabel')).to_contain_text(pin)
        expect(page.locator('#measurementCurrent')).to_contain_text(expected)

def exercise_gpio_truth(page, url, viewport):
    def sketch(level):
        return f'''void setup() {{
          pinMode(2, INPUT); pinMode(13, OUTPUT); digitalWrite(13, {level});
        }}
        void loop() {{
          if (digitalRead(2)) {{ pinMode(13, INPUT); }}
          else {{ pinMode(13, OUTPUT); }}
          delay(20);
        }}'''

    uno, other, led, button = 'blink-uno', 'other-uno', 'blink-led', 'mode'
    parts = [(uno,'arduino',-100,-100,{}),(other,'arduino',100,-100,{}),
             (led,'led',40,100,{}),(button,'button',-100,100,{})]
    drives = [('hi',[uno,'D13'],[led,'A'],'#f800ae',1,0),
              ('lo',[other,'D13'],[led,'A'],'#0090ff',1,0)]
    returns = [('hi-return',[uno,'GND'],[led,'K'],'#354052',1,0),
               ('lo-return',[other,'GND'],[led,'K'],'#354052',1,0)]
    inputs = [('hi-mode',[button,'OUT'],[uno,'D2'],'#564759',1,0),
              ('lo-mode',[button,'OUT'],[other,'D2'],'#564759',1,0)]
    for order in (drives, drives[::-1]):
        page.goto(url)
        open_fixture(page,fixture(parts,order + returns + inputs,'Arduino Blink',
                                  {uno:sketch('HIGH'),other:sketch('LOW')}))
        page.locator('#run').click()
        expect(page.locator('#status')).to_contain_text('Running')
        expect(page.locator('#linkcount')).to_have_text('6')
        drawer = page.locator('#benchToolsDrawer')
        if drawer.get_attribute('open') is None:
            drawer.locator('summary').click()
        page.locator('#benchProbe').select_option(json.dumps([led,'A'], separators=(',',':')))
        page.locator('#measurementTarget').select_option(label='LED #3 · A')
        reading = page.locator('#measurementCurrent')
        legacy = page.locator('#benchProbeReading')
        indicator = page.locator('#blinkLedValue')
        trace = page.locator('.bench-trace')
        expect(reading).to_have_text('Conflicting drives')
        expect(legacy).to_have_text('Logical state: CONFLICT')
        expect(trace).to_have_attribute('aria-label', re.compile(r'\bconflict\b'))
        expect(indicator).to_have_text('off')

        toggle = page.locator(f'button[data-bench-button-id="{button}"]')
        toggle.click()
        expect(reading).to_have_text('Undriven')
        expect(legacy).to_have_text('Logical state: UNDRIVEN')
        expect(trace).to_have_attribute('aria-label', re.compile(r'\bundriven\b'))
        expect(indicator).to_have_text('off')
        toggle.click()
        expect(reading).to_have_text('Conflicting drives')
        expect(legacy).to_have_text('Logical state: CONFLICT')
        expect(indicator).to_have_text('off')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    config = parser.parse_args()
    with static_server() as url, sync_playwright() as playwright:
        with getattr(playwright, config.browser).launch(executable_path=config.executable) as browser:
            for viewport in VIEWPORTS:
                for scenario in (exercise, exercise_ideal_cable, exercise_gpio, exercise_gpio_truth):
                    with browser.new_context(viewport=viewport, has_touch=viewport['width'] < 500) as context:
                        page = context.new_page()
                        errors = []
                        page.on('pageerror', lambda error: errors.append(str(error)))
                        scenario(page, url, viewport)
                        assert not errors, errors
                print(f"{config.browser} click measurement {viewport['width']}×{viewport['height']}: passed", flush=True)


if __name__ == '__main__':
    main()
