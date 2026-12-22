"""Verify actual WebGL, camera orbit, model-driven playback and fallback in Chromium."""
import argparse
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--executable')
    args=parser.parse_args()
    options={'executable_path':args.executable} if args.executable else {}
    with static_server() as url, sync_playwright() as runtime:
        browser=runtime.chromium.launch(**options,args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        page=browser.new_page(viewport={'width':1360,'height':920}, device_scale_factor=1)
        errors=[]
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.goto(url+'robotics/')
        canvas=page.locator('#scene')
        expect(canvas).to_have_attribute('data-renderer','webgl',timeout=20000)
        expect(page.locator('#readout')).to_contain_text('5.82 V')
        expect(canvas).to_have_attribute('data-render-style','material')
        page.mouse.click(420,420)
        expect(canvas).to_have_attribute('data-selected-part','battery')
        expect(page.locator('#partTitle')).to_have_text('Battery pack')
        expect(page.locator('#telemetry')).to_contain_text('5.82 V')
        page.locator('#fault').select_option('weak-battery')
        expect(page.locator('#telemetry')).to_contain_text('3.69 V')
        page.mouse.click(408,620)
        expect(canvas).to_have_attribute('data-selected-part','motor-left')
        expect(page.locator('#telemetry')).to_contain_text('Encoder')
        original=canvas.screenshot()
        page.locator('#renderStyle').select_option('technical')
        expect(canvas).to_have_attribute('data-render-style','technical')
        assert canvas.screenshot()!=original,'material mode must change rendering'
        page.locator('#renderStyle').select_option('studio')
        expect(canvas).to_have_attribute('data-render-style','studio')
        expect(page.locator('#readout')).to_contain_text('3.69 V')
        assert canvas.screenshot()!=original,'studio mode must change backdrop'
        page.locator('#renderStyle').select_option('material')
        page.locator('#partPicker').select_option('robot')
        page.locator('#fault').select_option('none')
        before_drawing=page.locator('#readout').inner_text()
        page.locator('#assemblyDrawing').click()
        expect(page.locator('#drawingDialog')).to_be_visible(timeout=20000)
        assert page.locator('#drawingImage').evaluate('(img)=>img.naturalWidth===2046 && img.naturalHeight===656')
        # The real PNG output is generated locally by the WebGL renderer.
        with page.expect_download() as downloaded:
            page.locator('#drawingSave').click()
        assert downloaded.value.suggested_filename=='fluxbench-assembly-drawing.png'
        page.locator('#drawingClose').click()
        expect(page.locator('#drawingDialog')).not_to_be_visible()
        assert page.locator('#readout').inner_text()==before_drawing
        expect(canvas).to_have_attribute('data-renderer','webgl')
        original=canvas.screenshot()
        bounds=canvas.bounding_box()
        x,y=bounds['x']+bounds['width']*.45,bounds['y']+bounds['height']*.48
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+100,y-50,steps=6);page.mouse.up()
        assert canvas.screenshot()!=original,'orbit must change the 3D projection'
        page.locator('#resetCamera').click()
        prior=canvas.get_attribute('data-left-ticks')
        page.locator('#play').click()
        page.wait_for_function("Number(document.querySelector('#seek').value)>10",timeout=15000)
        page.locator('#play').click()
        assert canvas.get_attribute('data-left-ticks')!=prior
        page.locator('#camera').select_option('top')
        page.locator('#camera').select_option('track')
        page.locator('#suiteTheme').click()
        page.locator('#fault').select_option('weak-battery')
        expect(page.locator('#readout')).to_contain_text('3.69 V')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth')==390
        assert not errors,errors
        browser.close()
        browser=runtime.chromium.launch(**options,args=['--disable-webgl'])
        page=browser.new_page()
        page.goto(url+'robotics/')
        expect(page.locator('#scene')).to_have_attribute('data-renderer','fallback')
        expect(page.locator('#assemblyDrawing')).to_be_disabled()
        expect(page.locator('#readout')).to_contain_text('5.82 V')
        browser.close()

if __name__=='__main__':main()
