"""Real local Workbench Uno firmware + cable-probe acceptance (pinned AVR tools required)."""
import argparse
from contextlib import contextmanager
import re
import selectors
from subprocess import Popen, PIPE, TimeoutExpired
from tempfile import TemporaryFile
from urllib.request import urlopen
from urllib.error import HTTPError

from playwright.sync_api import sync_playwright,expect
from blink_bench import VIEWPORTS
from click_measure import measure_cable,RF_SENT,RF_FILTERED

@contextmanager
def serve(uno):
    command=['node','scripts/serve-fpga.mjs','--port','0']
    if uno:
        command.append('--uno-firmware')
    with TemporaryFile() as logs, Popen(command,stdout=PIPE,stderr=logs) as server:
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(server.stdout,selectors.EVENT_READ)
                assert selector.select(15), 'Local Workbench did not start'
                output=server.stdout.read1(4096).decode()
                match=re.search(r'http://127\.0\.0\.1:[0-9]+',output)
                assert match, output
                yield match[0]
        finally:
            server.terminate()
            try:
                server.wait(timeout=5)
            except TimeoutExpired:
                server.kill()
                server.wait(timeout=5)

def check_default_server():
    with serve(False) as url:
        try:
            urlopen(url+'/__uno_firmware/examples',timeout=5).close()
        except HTTPError as error:
            assert error.code==404
        else:
            raise AssertionError('Uno routes should be off without opt-in')

def check_firmware(page,url,viewport):
    touch=viewport['width']<500
    errors=[]
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.goto(url)
    page.locator('#projectMenu').click()
    page.locator('#loadUnoFirmwareExample').click()
    expect(page.locator('#projectTitle')).to_have_text('Uno Interrupt Bench')
    page.locator('#viewCode').click()
    page.get_by_text('Run compiled Uno firmware',exact=True).click()
    source=page.get_by_role('textbox',name='Bundled Arduino C++ source')
    expect(source).to_have_value(re.compile(r'outputPin = 13'))
    run=page.get_by_role('button',name='Run firmware',exact=True)
    inspect=page.get_by_role('button',name='Inspect captured GPIO')
    choice=page.get_by_role('combobox',name='Bundled Uno firmware example')
    run.click()
    inspect.click(timeout=145_000)
    probe=page.get_by_label('Captured Uno firmware GPIO',exact=True)
    for q in (.50,.30,.70):
        measure_cable(page,RF_SENT,touch,q)
        if 'D13' in page.locator('#measurementLabel').inner_text():
            break
    expect(probe).to_contain_text('D13')
    expect(probe).to_contain_text('4 transitions')
    page.locator('#viewCode').click()
    choice.select_option('wrong-pin')
    expect(source).to_have_value(re.compile(r'outputPin = 12'))
    run.click()
    inspect.click(timeout=145_000)
    expect(probe).to_contain_text('D13')
    expect(probe).to_contain_text('Undriven')
    for q in (.50,.30,.70):
        measure_cable(page,RF_FILTERED,touch,q)
        if 'D12' in page.locator('#measurementLabel').inner_text():
            break
    expect(probe).to_contain_text('D12')
    expect(probe).to_contain_text('4 transitions')
    page.locator('#viewCode').click()
    choice.select_option('compile-error')
    run.click()
    expect(page.locator('.uno-firmware-controls output')).to_contain_text('digitalWrte',timeout=145_000)
    expect(inspect).to_be_hidden()
    page.locator('#viewBench').click()
    expect(probe).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth')<=viewport['width']
    assert not errors,errors

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser',choices=('chromium','firefox'),required=True)
    parser.add_argument('--executable')
    args=parser.parse_args()
    check_default_server()
    with serve(True) as url,sync_playwright() as pw:
        launch_args=['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'] if args.browser=='chromium' else []
        with getattr(pw,args.browser).launch(executable_path=args.executable,args=launch_args) as browser:
            for viewport in VIEWPORTS:
                page=browser.new_page(viewport=viewport,has_touch=viewport['width']<500)
                check_firmware(page,url,viewport)
                print(f"{args.browser} real Uno Code Editor and wire probe passed at {viewport['width']}×{viewport['height']}",flush=True)
                page.close()

if __name__=='__main__':
    main()
