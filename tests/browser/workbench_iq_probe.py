"""Exercise the actual Workbench cable probe with Chromium or Firefox."""
import argparse
import re

from playwright.sync_api import expect, sync_playwright
from blink_bench import VIEWPORTS, static_server
from click_measure import RF_SENT, RF_FILTERED

THIRD = [246, 161, 26]


def level(page):
    return float(page.locator('#iqReference').inner_text().split()[0])


def pick(page, color, touch, source_label_prefix):
    label = page.locator('#measurementLabel')
    cable = re.compile('^' + re.escape(source_label_prefix) + r'.* → ')
    choices = page.locator('#canvas').evaluate("""(canvas,color)=>{
      const rect=canvas.getBoundingClientRect(), {width:w,height:h}=canvas;
      const rgb=canvas.getContext('2d').getImageData(0,0,w,h).data;
      const positions=[];
      for(let y=10;y<h-10;y++)for(let x=10;x<w-10;x++){
        const i=(y*w+x)*4;
        if(Math.abs(rgb[i]-color[0])+Math.abs(rgb[i+1]-color[1])+Math.abs(rgb[i+2]-color[2])>30)continue;
        const px=rect.left+x*rect.width/w,py=rect.top+y*rect.height/h;
        if(document.elementFromPoint(px,py)===canvas)positions.push([px,py]);
      }
      return [.5,.32,.68,.2,.8,.1,.9,.4,.6].map(q=>positions[Math.floor(q*(positions.length-1))]);
    }""",color)
    for point in (p for p in choices if p):
        (page.touchscreen.tap if touch else page.mouse.click)(*point)
        if cable.search(label.inner_text()):
            break
    expect(label).to_have_text(cable)


def exercise(page, url, viewport):
    touch = viewport['width'] < 500
    page.goto(url)
    expect(page.locator('#iqControls')).to_be_hidden()
    page.locator('#projectMenu').click()
    page.locator('#loadIqProbeExample').click()
    expect(page.locator('#projectTitle')).to_have_text('RF Spectrum Probe')
    expect(page.locator('#iqControls')).to_be_visible()
    pick(page, RF_SENT, touch, 'Signal source')
    expect(page.locator('#iqProbe')).to_be_hidden()
    expect(page.locator('#iqExportSc16')).to_be_disabled()
    page.locator('#iqStart').click()
    status = page.locator('#iqStatus')
    chart = page.locator('#iqChart')
    expect(status).to_contain_text('Running')
    expect(chart).to_be_visible()
    expect(page.locator('#measurementCurrent')).to_be_hidden()
    expect(page.locator('#iqLocation')).to_contain_text('Signal source')
    expect(chart).to_have_attribute('data-mode', 'time')
    previous = chart.get_attribute('data-end-exclusive')
    expect(chart).not_to_have_attribute('data-end-exclusive', previous)
    page.locator('#iqPause').click()
    expect(status).to_contain_text('Paused')
    clock = chart.get_attribute('data-end-exclusive')
    trace = page.locator('#iqTraceA')
    frozen = trace.get_attribute('d')
    page.wait_for_timeout(300)
    assert frozen == trace.get_attribute('d')
    assert clock == chart.get_attribute('data-end-exclusive')
    before = page.locator('#iqSampleRange').inner_text()

    # Real wire, exact endpoint distances through the accessible position slider.
    page.locator('#benchToolsDrawer summary').click()
    position = page.locator('#measurementPosition')
    position.focus()
    page.keyboard.press('Home')
    expect(page.locator('#iqProbeNote')).to_contain_text('0.00 m from source')
    near = level(page)
    page.keyboard.press('End')
    expect(page.locator('#iqProbeNote')).to_contain_text('7.00 m from source · 7.00 dB cable loss')
    assert abs(level(page) - near + 7) < .02
    page.locator('#benchToolsDrawer summary').click()

    page.locator('#iqSpectrum').click()
    expect(chart).to_have_attribute('data-mode', 'spectrum')
    expect(page.locator('#iqSampleRange')).to_have_text(before)
    expect(page.locator('#iqScale')).to_contain_text('256-point FFT')
    expect(page.locator('#iqCarrierLabel')).to_contain_text('915 MHz carrier')
    expect(page.locator('#iqAxisStart')).to_have_text('-500 kHz')
    before_filter = trace.get_attribute('d')

    pick(page, RF_FILTERED, touch, 'Bandpass filter')
    expect(page.locator('#iqSampleRange')).to_have_text(before)
    assert before_filter != trace.get_attribute('d')
    page.get_by_text('Export capture', exact=True).click()
    start, stop = (int(chart.get_attribute('data-' + key)) for key in ('first-sample', 'end-exclusive'))
    with page.expect_download() as downloaded:
        page.locator('#iqExportSc16').click()
    assert downloaded.value.suggested_filename == f'fluxbench-iq-1000000sps-{start}-{stop-1}.sc16'
    assert downloaded.value.path().stat().st_size == (stop-start)*4
    page.get_by_text('Export capture', exact=True).click()
    pick(page, THIRD, touch, 'Gain stage')
    expect(page.locator('#iqSampleRange')).to_have_text(before)
    expect(chart).to_be_visible()

    page.get_by_text('FFT settings', exact=True).click()
    page.locator('#iqFftSize').select_option('64')
    page.locator('#iqWindow').select_option('rectangular')
    expect(page.locator('#iqScale')).to_contain_text('64-point FFT')
    expect(chart).to_have_attribute('data-end-exclusive', clock)
    resized = page.locator('#iqSampleRange').inner_text()
    page.locator('#iqTime').click()
    expect(chart).to_have_attribute('data-mode', 'time')
    expect(page.locator('#iqSampleRange')).to_have_text(resized)
    page.get_by_text('FFT settings', exact=True).click()

    page.locator('#iqPause').click()
    expect(status).to_contain_text('Running')
    expect(chart).not_to_have_attribute('data-end-exclusive', clock)
    expect(status).to_contain_text('End of file · 2048/2048 pairs · 2.048 ms', timeout=6500)
    page.locator('#iqStart').click()
    page.locator('#iqStop').click()
    expect(status).to_contain_text('Stopped')
    assert chart.is_visible()
    # Leaving Workbench hides source controls; returning does not restart.
    page.locator('#viewRfLink').click()
    expect(page.locator('#iqControls')).to_be_hidden()
    page.locator('#viewBench').click()
    expect(status).to_contain_text('Stopped')
    page.locator('#projectMenu').click()
    # The first successful bundled replay records its TX and sample rate.
    page.once('dialog',lambda dialog:dialog.accept())
    page.locator('#newBlankProject').click()
    expect(page.locator('#iqControls')).to_be_hidden()
    expect(chart).to_be_hidden()
    expect(page.locator('#iqExportSc16')).to_be_disabled()
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as url, sync_playwright() as pw:
        launch_args = ['--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader'] if args.browser=='chromium' else []
        with getattr(pw,args.browser).launch(executable_path=args.executable,args=launch_args) as browser:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport,has_touch=viewport['width']<500) as context:
                    page=context.new_page()
                    errors=[]
                    page.on('pageerror',lambda error:errors.append(str(error)))
                    exercise(page,url,viewport)
                    assert not errors,errors
                    print(f"{args.browser} real cable I/Q probe passed at {viewport['width']}×{viewport['height']}",flush=True)


if __name__=='__main__':
    main()
