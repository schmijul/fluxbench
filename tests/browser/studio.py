"""A connected RF experiment, circuit measurement and Studio round trip."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from blink_bench import VIEWPORTS, static_server


def exercise(page, url, viewport, screenshots):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(10000)
    loc = page.locator

    def check(name):
        assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width'], name
        assert not errors, errors
        if screenshots:
            page.screenshot(path=str(Path(screenshots) / f"{name}-{viewport['width']}.png"), full_page=True)

    def tool(name):
        loc('#tools').click()
        loc('#commands button').filter(has_text=name).first.click()

    page.goto(url)
    loc('#projectMenu').click()
    loc('#loadIqProbeExample').click()
    expect(loc('#projectTitle')).to_have_text('RF Spectrum Probe')
    expect(loc('#labUndo')).to_be_enabled()
    loc('#labUndo').click()
    expect(loc('#projectTitle')).to_have_text('Untitled bench')
    loc('#labRedo').click()
    expect(loc('#projectTitle')).to_have_text('RF Spectrum Probe')
    check('lab')
    loc('#studioNav a[href$="#tools"]').click()
    loc('#commands button').filter(has_text='OFDM lab').click()
    expect(loc('.sg-metrics')).to_contain_text('EVM')
    check('signal')
    loc('.sg-actions select').select_option('Two paths')
    expect(loc('.signal-lab')).to_have_attribute('aria-busy','false')
    loc('#undo').click()
    expect(loc('.sg-actions select')).to_have_value('AWGN reference')
    loc('#redo').click()
    expect(loc('.sg-actions select')).to_have_value('Two paths')
    loc('.sg-lab summary').click()
    loc('.sg-path').click()
    expect(loc('.sg-note')).to_contain_text('Receiver')
    loc('.sg-lab summary').click()
    loc('.sg-options summary').filter(has_text='PA back-off').click()
    loc('.sg-opt').click()
    expect(loc('.sg-data')).to_be_visible(timeout=15000)
    loc('.sg-actions button').click()
    expect(loc('.signal-lab')).to_have_attribute('aria-busy','false')
    loc('.sg-extra summary').click()
    loc('.sg-source').select_option('rx')
    with page.expect_download() as downloaded:
        loc('.sg-export').click()
    samples=downloaded.value.path().read_bytes()
    tool('I/Q explorer')
    loc('select[name=input]').select_option('tx')
    loc('select[name=route]').select_option('lab')
    expect(loc('[data-id=path]')).to_contain_text('Gain stage')
    check('stream')
    tool('Network analyzer')
    expect(loc('#net-imp')).to_contain_text('S11')
    loc('#net-f').fill('2500')
    loc('#net-f').press('Tab')
    check('network')
    loc('nav a[href="#circuit"]').click()
    loc('[data-example]').select_option('divider')
    expect(loc('#status')).to_have_text('Analysis complete')
    check('circuit')
    tool('Compare SDRs')
    loc('.from').click()
    expect(loc('.hw-targets [name=bandwidthMHz]')).to_have_value('16.015625')
    expect(loc('.hw-list summary').first).to_contain_text('Missing data')
    loc('.hw-list summary').first.click()
    loc('.hw-list [type=file]').first.set_input_files({'name':'test.cf32','mimeType':'application/octet-stream','buffer':samples})
    expect(loc('.hw-list details').first).to_contain_text('Observed EVM')
    loc('.hw-list button').filter(has_text='Use observed values').first.click()
    assert 'SHA-256' in loc('.hw-list input[placeholder="Setup, date or quote"]').first.input_value()
    for name,value in [('evmPct','4'),('ber','0'),('priceEUR','500')]:
        field=loc('.hw-list [name='+name+']').first
        field.fill(value)
        field.press('Tab')
    expect(loc('.hw-list summary').first).to_contain_text('Within limits')
    check('hardware')
    with page.expect_download() as downloaded:
        loc('#actions button').first.click()
    assert 'Within limits' in downloaded.value.path().read_text()
    loc('#project').click()
    loc('#theme').select_option('dark')
    with page.expect_download() as downloaded:
        loc('#export').click()
    data=downloaded.value.path().read_bytes()
    project=json.loads(data)
    assert project['lab']['name']=='RF Spectrum Probe'
    assert set(project['modules'])=={'signal','stream','circuit','network','hardware'}
    loc('#project').click()
    loc('#reset').click()
    expect(loc('.hw-list summary').first).to_contain_text('Missing data')
    loc('#project').click()
    loc('#pick').set_input_files({'name':'test.json','mimeType':'application/json','buffer':data})
    expect(loc('.hw-list summary').first).to_contain_text('Within limits')
    page.reload()
    expect(loc('.hw-list summary').first).to_contain_text('Within limits')
    check('dark')
    loc('#project').click()
    loc('#example').click()
    expect(loc('h1')).to_have_text('OFDM lab')
    loc('.sg-lab summary').click()
    loc('.sg-path').click()
    expect(loc('.sg-note')).to_contain_text('Receiver')
    expect(loc('.sg-metrics')).to_contain_text('1.427%')
    loc('#undo').click()
    expect(loc('#saveState')).to_contain_text('RF Spectrum Probe')
    loc('nav a[href="index.html"]').click()
    expect(loc('#projectTitle')).to_have_text('RF Spectrum Probe')
    assert not errors,errors


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser',choices=['chromium','firefox'],default='chromium')
    parser.add_argument('--executable')
    parser.add_argument('--screenshots')
    args=parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        for viewport in VIEWPORTS:
            with browser.new_context(viewport=viewport) as context:
                exercise(context.new_page(),base,viewport,args.screenshots)
                print('Passed',args.browser,viewport)
        browser.close()
