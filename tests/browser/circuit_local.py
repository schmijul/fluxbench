"""Large circuit workflow against the real loopback ngspice engine."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from smoke import workbench_server, DESKTOP, MOBILE


def run(page, url, viewport, screenshots):
    loc = page.locator
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(12000)
    page.goto(url + '/studio.html#circuit')
    expect(loc('#status')).to_have_text('Analysis complete')

    def check(view):
        assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']
        assert not errors, errors
        if screenshots:
            page.screenshot(path=str(Path(screenshots) / f"{view}-{viewport['width']}.png"), full_page=True)

    def download(fmt):
        loc('#actions select').select_option(fmt)
        with page.expect_download() as downloaded:
            page.get_by_role('button', name='Export', exact=True).click()
        return downloaded.value.path().read_bytes()

    def import_file(data, name):
        loc('#actions input[type=file]').set_input_files({
            'name':name,'mimeType':'text/plain','buffer':data
        })

    loc('[data-example]').select_option('led')
    loc('[data-current]').select_option('D1')
    loc('[data-model]').select_option('fb-d-full-1')
    expect(loc('#status')).to_have_text('Local solver required')
    expect(loc('[data-cjo]')).to_have_value('3e-12')
    loc('[name=temperature_c]').fill('-20')
    loc('[name=temperature_c]').blur()
    loc('[data-check]').click()
    expect(loc('[data-checkresult]')).to_contain_text('Showing ngspice voltages')
    cold = loc('[data-result] h3').inner_text()
    page.reload()
    expect(loc('[name=temperature_c]')).to_have_value('-20')
    loc('[name=temperature_c]').fill('27')
    loc('[name=temperature_c]').blur()
    loc('[data-check]').click()
    expect(loc('[data-checkresult]')).to_contain_text('Showing ngspice voltages')
    assert cold != loc('[data-result] h3').inner_text()
    assert b'CJO=3e-12' in download('spice')
    check('diode')
    loc('[data-example]').select_option('ladder')
    expect(loc('#status')).to_have_text('Local solver required')
    expect(loc('[data-page]')).to_contain_text('1,001 parts')
    expect(loc('.cc-device')).to_have_count(32)
    expect(loc('[data-probe]')).to_have_value('n500')
    check('ladder')
    loc('[data-check]').click()
    expect(loc('[data-result] h3')).to_contain_text('n500 · 500m V')
    assert ',1000,' in download('bom').decode()
    data=download('spice')
    assert data.count(b'\nR')==1000
    loc('[data-scope]').select_option('X500')
    expect(loc('.cc-device')).to_have_count(2)
    loc('[data-value]').fill('2k')
    loc('[data-value]').press('Tab')
    expect(loc('[data-checkresult]')).to_be_hidden()
    loc('#project').click()
    with page.expect_download() as downloaded:
        loc('#export').click()
    project=json.loads(downloaded.value.path().read_bytes())
    parts=project['modules']['circuit']['parts']
    assert len(parts)==1001 and parts[999]['sheet']=='X500' and parts[999]['value']==2000
    page.reload()
    expect(loc('#status')).to_have_text('Local solver required')
    loc('[data-check]').click()
    expect(loc('[data-result] h3')).to_contain_text('n500 · 500.5m V')
    loc('[data-example]').select_option('regulator')
    expect(loc('[data-result] h3')).to_contain_text('out · 3.3 V')
    xml=download('xml')
    assert b'fb-u-1' in xml
    loc('[data-example]').select_option('divider')
    import_file(xml,'regulator.xml')
    expect(loc('[data-current] option[value="U1"]')).to_have_count(1)
    expect(loc('[data-result] h3')).to_contain_text('out · 3.3 V')
    loc('[data-current]').select_option('U1')
    check('regulator')
    loc('[data-example]').select_option('divider')
    loc('[data-mode]').select_option('size')
    expect(loc('[data-result] p')).to_contain_text('Set R1 to 90000')
    loc('[name=target]').fill('2')
    loc('[name=target]').blur()
    expect(loc('[data-result] p')).to_contain_text('Set R1 to 15000')
    loc('[data-check]').press('Enter')
    expect(loc('[data-checkresult]')).to_contain_text('Max difference', timeout=15000)
    page.get_by_role('button', name='Apply value to R1').click()
    expect(loc('[data-mode]')).to_have_value('ac')
    expect(loc('#status')).to_have_text('Analysis complete')
    assert abs(float(loc('[data-value]').input_value())-15000)<0.1
    import_file(data,'large.cir')
    expect(loc('[data-page]')).to_contain_text('1,001 parts')
    loc('[data-probe]').select_option('n500')
    loc('[data-check]').click()
    expect(loc('[data-result] h3')).to_contain_text('n500 · 500m V')
    check('imported')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium','firefox'], default='chromium')
    parser.add_argument('--executable')
    parser.add_argument('--screenshots')
    args=parser.parse_args()
    with workbench_server() as base, sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        for viewport in (DESKTOP,MOBILE):
            with browser.new_context(viewport=viewport) as context:
                run(context.new_page(),base,viewport,args.screenshots)
                print('Passed local circuits',args.browser,viewport)
        browser.close()
