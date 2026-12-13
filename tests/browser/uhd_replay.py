"""Browser-only SC16 replay, not execution of a UHD program."""
import argparse
from contextlib import nullcontext
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server

def exercise(page, url, viewport):
    page.goto(url + '#rf-link')
    page.locator('#uhdOpen').click()
    expect(page.locator('#uhdExample')).to_be_visible()
    expect(page.locator('#uhdFile')).to_have_accessible_name('Choose SC16 file')
    expect(page.locator('#uhdSummary')).to_contain_text('Example file ready')
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdCount')).to_have_text('2048')
    expect(page.locator('#uhdSummary')).to_contain_text('1,000,000 samples/s')
    expect(page.locator('#uhdInputPower')).to_have_text('-8.21 dBFS')
    expect(page.locator('#uhdOutputPower')).to_have_text('-11.32 dBFS')
    page.locator('#uhdCutoff').fill('300000')
    expect(page.locator('#uhdResults')).to_be_hidden()
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdOutputPower')).to_have_text('-8.28 dBFS')
    page.locator('#uhdGain').fill('6')
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdOutputPower')).to_have_text('-2.28 dBFS')
    page.locator('#uhdRate').fill('100000')
    page.locator('#uhdCutoff').fill('80000')
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdError')).to_contain_text('half the sample rate')
    expect(page.locator('#uhdResults')).to_be_hidden()
    page.locator('#uhdRate').fill('1000000')
    page.locator('#uhdCutoff').fill('300000')
    page.locator('#uhdFile').set_input_files({'name':'bad.sc16','mimeType':'application/octet-stream','buffer':b'abc'})
    expect(page.locator('#uhdError')).to_be_visible()
    expect(page.locator('#uhdResults')).to_be_hidden()
    page.locator('#uhdFile').set_input_files({'name':'silent.sc16','mimeType':'application/octet-stream','buffer':bytes(16)})
    expect(page.locator('#uhdSummary')).to_contain_text('silent.sc16 ready')
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdCount')).to_have_text('4')
    expect(page.locator('#uhdOutputPower')).to_have_text('−∞ dBFS')
    page.locator('#uhdFile').set_input_files({'name':'huge.sc16','mimeType':'application/octet-stream','buffer':bytes(32772)})
    expect(page.locator('#uhdError')).to_contain_text('cannot exceed')
    expect(page.locator('#uhdResults')).to_be_hidden()
    page.locator('#uhdReset').click()
    page.locator('#uhdCutoff').fill('80000')
    page.locator('#uhdGain').fill('0')
    page.locator('#uhdRun').click()
    expect(page.locator('#uhdOutputPower')).to_have_text('-11.32 dBFS')
    with page.expect_download() as downloaded:
        page.locator('#uhdDownload').click()
    assert downloaded.value.suggested_filename == 'example.sc16'
    data = open(downloaded.value.path(), 'rb').read()
    assert len(data) == 8192
    assert data[:4] == bytes((0x50, 0x46, 0x00, 0x00)), data[:4]
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',choices=('chromium','firefox'),required=True)
    parser.add_argument('--executable')
    parser.add_argument('--url')
    args=parser.parse_args()
    with (nullcontext(args.url) if args.url else static_server()) as url, sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        try:
            for viewport in ({'width':1440,'height':1000},{'width':390,'height':850}):
                with browser.new_context(viewport=viewport,locale='de-DE',has_touch=viewport['width']<500) as context:
                    page=context.new_page()
                    errors=[]
                    page.on('pageerror',lambda error: errors.append(str(error)))
                    exercise(page,url,viewport)
                    assert not errors, errors
                    print(args.browser,viewport['width'],'SC16 replay passed',flush=True)
        finally:
            browser.close()
if __name__ == '__main__': main()
