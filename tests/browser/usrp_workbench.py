"""Normal Workbench Run, probe, filter edit and open-wire through real pinned UHD."""
import argparse, cmath, json, math, os, struct
from pathlib import Path
from subprocess import Popen, PIPE
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS
from workbench_iq_probe import pick, THIRD

def tone(data,hz):
    pairs=list(struct.iter_unpack('<hh',data))
    v=sum(complex(i,q)*cmath.exp(-2j*math.pi*hz*k/1e6) for k,(i,q) in enumerate(pairs))
    return 20*math.log10(abs(v)/len(pairs)/32768)

def filter_field(page,touch):
    page.locator('#canvas').scroll_into_view_if_needed()
    box=page.locator('#canvas').bounding_box()
    press=page.touchscreen.tap if touch else page.mouse.click
    prior=getattr(page,'filter_test_point',None)
    candidates=([(prior[0],prior[1])] if prior else [])+[(x,y) for y in (.39,.45,.34,.50,.30,.55) for x in (.65,.59,.56,.61,.69,.74,.51,.47,.44)]
    for px,py in candidates:
        point=(box['x']+box['width']*px, box['y']+box['height']*py)
        if not page.evaluate('([x,y])=>document.elementFromPoint(x,y)?.id==="canvas"',point):
            continue
        press(*point)
        field=page.get_by_label('Passband width (MHz)',exact=True)
        if field.count() and field.is_visible():
            page.filter_test_point=(px,py)
            return field
        close=page.locator('#inspector .close')
        if close.is_visible():close.click()
    raise AssertionError('Could not select the physical filter on the canvas')

def endpoint(page,touch):
    pick(page,THIRD,touch,'Gain stage')
    drawer=page.locator('#benchToolsDrawer summary')
    drawer.click()
    page.locator('#measurementPosition').focus()
    page.keyboard.press('End')
    drawer.click()

def run(page,expected):
    with page.expect_response(lambda r:r.url.endswith('/__usrp_virtual/run') and r.request.method=='POST') as uploaded:
        page.locator('#iqStockUhdRun').click()
    response=uploaded.value
    assert response.ok and 'x-ndjson' in response.headers['content-type']
    expect(page.locator('#iqStatus')).to_have_text(f'UHD finished · TX 2048 pairs · RX {expected} pairs',timeout=20000)
    expect(page.locator('#iqStockUhdStatus')).to_have_text(f'Independent stock RX: {expected} I/Q pairs.')
    return response

def assert_saved_project_matches_native_rx(page, observed):
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    saved = downloaded.value.path().read_text(encoding='utf-8')
    page.locator('#dismissProject').click()
    submitted = observed.request.post_data_json
    exported = json.loads(saved)
    submitted_project = json.loads(submitted['project'])
    assert exported == submitted_project, 'Run did not use the exported Workbench circuit'

    done = json.loads(observed.body().splitlines()[-1])
    assert done['kind'] == 'done' and done['rxPairs'] == 2048
    endpoint = urlsplit(observed.url)
    assert endpoint.hostname == '127.0.0.1', 'Native acceptance is loopback-only'
    request = Request(observed.url, data=json.dumps({'project': saved, 'txId': submitted['txId']}).encode(),
                      headers={'Origin': f'{endpoint.scheme}://{endpoint.netloc}',
                               'Content-Type': 'application/json'})
    with urlopen(request, timeout=20) as response:
        headless_done = json.loads(response.read().splitlines()[-1])
    assert headless_done == done, (headless_done, done)
    print(f"PASS exported Workbench circuit: independent RX identical without browser ({done['rxSha256']})",
          flush=True)


def capture(page):
    chart=page.locator('#iqChart')
    expect(chart).to_have_attribute('data-end-exclusive','2048')
    expect(page.locator('#iqProbeNote')).to_contain_text('4.00 m from source')
    page.locator('#iqSpectrum').click()
    expect(chart).to_have_attribute('data-mode','spectrum')
    page.get_by_text('Export capture',exact=True).click()
    with page.expect_download() as downloaded:
        page.locator('#iqExportSc16').click()
    data=downloaded.value.path().read_bytes()
    assert len(data)==1024
    page.get_by_text('Export capture',exact=True).click()
    return data

def exercise(page,url,touch):
    page.goto(url)
    page.locator('#projectMenu').click()
    page.locator('#loadIqProbeExample').click()
    expect(page.locator('#projectTitle')).to_have_text('RF Spectrum Probe')
    field=filter_field(page,touch)
    expect(field).to_have_value('0.16')
    page.locator('#inspector .close').click()
    endpoint(page,touch)
    page.locator('#iqSourceSettings summary').click()
    expect(page.locator('#iqStockUhdRun')).to_be_visible(timeout=10000)
    chart=page.locator('#iqChart')
    expect(chart).to_be_hidden()
    run(page,2048)
    a=capture(page)
    print('first connected run/export passed', flush=True)
    page.locator('#iqSourceSettings summary').click()
    page.locator('#iqProbeClose').click()
    page.locator('#fit').click()
    field=filter_field(page,touch)
    field.fill('0.60')
    field.press('Tab')
    expect(chart).to_be_hidden()
    page.locator('#inspector .close').click()
    endpoint(page,touch)
    page.locator('#iqSourceSettings summary').click()
    wide_run=run(page,2048)
    b=capture(page)
    if not touch:
        assert_saved_project_matches_native_rx(page,wide_run)
    delta=tone(b,220000)-tone(a,220000)
    assert delta>35 and abs(tone(b,20000)-tone(a,20000))<.3
    page.locator('#iqSourceSettings summary').click()
    page.locator('#consoleDrawer summary').click()
    row=page.locator('#panel tbody tr').filter(has_text='Bandpass filter').filter(has_text='Gain stage')
    row.get_by_role('button',name='Remove connection').click()
    expect(chart).to_be_hidden()
    page.locator('#consoleDrawer summary').click()
    endpoint(page,touch)
    page.locator('#iqSourceSettings summary').click()
    run(page,0)
    expect(chart).to_be_hidden()
    expect(page.locator('#iqProbeNote')).to_contain_text('No sampled I/Q reaches this cable.')
    expect(page.locator('#iqExportSc16')).to_be_disabled()
    return delta

def exercise_browser(args,url):
    with sync_playwright() as pw:
        flags=['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'] if args.browser=='chromium' else []
        with getattr(pw,args.browser).launch(executable_path=args.executable,args=flags) as browser:
            for viewport in VIEWPORTS:
                touch=viewport['width']<500
                page=browser.new_page(viewport=viewport,has_touch=touch)
                errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
                delta=exercise(page,url,touch)
                assert not errors,errors
                assert page.evaluate('document.documentElement.scrollWidth')<=viewport['width']
                print(f'PASS {viewport}: normal Run, real cable, in-GUI filter edit yielded +{delta:.3f} dB at 220 kHz, open circuit zero RX',flush=True)
                page.close()

if __name__=='__main__':
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('--browser',choices=('chromium','firefox'),default='chromium')
    args.add_argument('--url')
    args.add_argument('--executable')
    p=args.parse_args()
    if p.url:
        exercise_browser(p,p.url)
    else:
        runtime=os.environ.get('FLUXBENCH_UHD_RUNTIME') or os.environ.get('FLUXBENCH_USRP_RUNTIME')
        if not runtime:
            args.error('Set FLUXBENCH_UHD_RUNTIME to a prepared isolated runtime.')
        repo=Path(__file__).resolve().parents[2]
        with Popen(['node','scripts/serve-fpga.mjs','--port','0','--usrp-runtime',str(Path(runtime).resolve())],
                   cwd=repo,stdout=PIPE,text=True) as server:
            try:
                server.stdout.readline()
                url=server.stdout.readline().strip()
                assert url.startswith('http://127.0.0.1:'),url
                exercise_browser(p,url)
            finally:
                server.terminate()
