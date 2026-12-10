"""Optional actual local stock UHD-to-Workbench browser acceptance."""
import argparse
import os
from pathlib import Path
import re
from subprocess import Popen, PIPE
from urllib.request import Request, urlopen
from urllib.error import HTTPError

from playwright.sync_api import expect, sync_playwright
from workbench_iq_probe import pick, RF_SENT, RF_FILTERED

REPO = Path(__file__).resolve().parents[2]


def rejected(url, code, **request):
    try:
        urlopen(Request(url, **request), timeout=5)
    except HTTPError as error:
        assert error.code == code, error.code
    else:
        raise AssertionError(f'Expected HTTP {code}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    runtime = os.environ.get('FLUXBENCH_USRP_RUNTIME')
    if not runtime:
        parser.error('Set FLUXBENCH_USRP_RUNTIME to a prepared isolated runtime.')
    with Popen(['node','scripts/serve-fpga.mjs','--port','0','--usrp-runtime',runtime],
               cwd=REPO, stdout=PIPE, text=True) as server:
        try:
            server.stdout.readline()
            url = server.stdout.readline().strip()
            assert re.fullmatch(r'http://127\.0\.0\.1:\d+',url), url
            rejected(url+'/__usrp_virtual/run',403,method='POST',data=b'')
            rejected(url+'/__usrp_virtual/run',403,method='POST',headers={'Origin':url},data=b'x')
            with sync_playwright() as pw:
                flags=['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'] if args.browser=='chromium' else []
                with getattr(pw,args.browser).launch(executable_path=args.executable,args=flags) as browser:
                    for width,height in [(1440,1000),(390,850)]:
                        touch=width<500
                        p=browser.new_page(viewport={'width':width,'height':height},has_touch=touch)
                        errors=[]; p.on('pageerror',lambda e: errors.append(str(e)))
                        p.goto(url)
                        p.locator('#projectMenu').click();p.locator('#loadIqProbeExample').click()
                        expect(p.locator('#projectTitle')).to_have_text('RF Spectrum Probe')
                        p.locator('#iqSourceSettings summary').click()
                        expect(p.locator('#iqStockUhdRun')).to_be_visible(timeout=12000)
                        with p.expect_response(lambda r:r.url.endswith('/__usrp_virtual/run'),timeout=45000) as response:
                            p.locator('#iqStockUhdRun').click()
                        assert response.value.ok,response.value.text()
                        result=response.value.json()
                        assert result['virtualOnly'] and result['bypassBitExact'] and result['samples']==2048
                        assert result['captureSha256']==result['bypassSha256']!=result['rxSha256']
                        expect(p.locator('#iqStockUhdStatus')).to_contain_text('matched 2,048')
                        expect(p.locator('#iqStatus')).to_contain_text('UHD virtual TX capture')
                        p.locator('#iqSourceSettings summary').click()
                        pick(p,RF_SENT,touch,'Signal source')
                        p.locator('#iqStart').click()
                        expect(p.locator('#iqChart')).to_be_visible()
                        p.locator('#iqPause').click()
                        p.locator('#iqSpectrum').click()
                        chart=p.locator('#iqChart')
                        end=chart.get_attribute('data-end-exclusive')
                        before=p.locator('#iqTraceA').get_attribute('d')
                        pick(p,RF_FILTERED,touch,'Bandpass filter')
                        expect(chart).to_have_attribute('data-end-exclusive',end)
                        assert before!=p.locator('#iqTraceA').get_attribute('d')
                        assert not errors,errors
                        assert p.evaluate('document.documentElement.scrollWidth')<=width
                        print(f'PASS {width}x{height}: real UHD exact bypass + Workbench wire spectra',flush=True)
                        p.close()
        finally:
            server.terminate()


if __name__=='__main__':
    main()
