"""Verify actual WebGL, camera orbit, model-driven playback and fallback in Chromium."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--executable')
    parser.add_argument('--proof-directory',type=Path)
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
        stock_drawing=page.locator('#drawingImage').get_attribute('src')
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
        # Edit a real rendered assembly, not the fixed behavioral plant.
        page.locator('#suiteTheme').click()
        page.locator('#fault').select_option('none')
        page.locator('#camera').select_option('focus')
        before_design=page.locator('#readout').inner_text()
        before_ticks=canvas.get_attribute('data-left-ticks')
        page.locator('#designMode').click()
        expect(canvas).to_have_attribute('data-design-mode','true')
        expect(page.locator('#play')).not_to_be_visible()
        expect(page.locator('#telemetry')).not_to_be_visible()
        page.locator('#camera').select_option('top')
        page.locator('#partPicker').select_option('battery')
        page.locator('#assemblyDrawing').click()
        initial_length=float(page.locator('#drawingEnvelope').get_attribute('data-length'))
        original_drawing=page.locator('#drawingImage').get_attribute('src')
        page.locator('#drawingClose').click()
        # Drag on actual battery mesh in the calibrated desktop top-view fixture.
        page.mouse.move(390,500);page.mouse.down();page.mouse.move(310,540,steps=6);page.mouse.up()
        expect(canvas).to_have_attribute('data-selected-part','battery')
        drag_x=float(page.locator('#layoutX').input_value());drag_z=float(page.locator('#layoutZ').input_value())
        assert drag_x < -10 and drag_z > 5 and drag_x%5==drag_z%5==0,(drag_x,drag_z)
        page.locator('#layoutX').fill('-75');page.locator('#layoutY').fill('10');page.locator('#layoutZ').fill('0');page.locator('#layoutYaw').fill('45')
        page.locator('#applyPose').click()
        page.locator('#assemblyDrawing').click()
        assert float(page.locator('#drawingEnvelope').get_attribute('data-length'))>initial_length+50
        assert page.locator('#drawingImage').get_attribute('src')!=original_drawing
        page.locator('#drawingClose').click()
        with page.expect_download() as downloaded: page.locator('#saveLayout').click()
        saved=json.loads(downloaded.value.path().read_text())
        assert saved['parts']['battery']=={'x':-75,'y':10,'z':0,'yaw':45}
        page.locator('#designMode').click()
        expect(canvas).to_have_attribute('data-design-mode','false')
        expect(page.locator('#play')).to_be_visible()
        assert page.locator('#readout').inner_text()==before_design
        assert canvas.get_attribute('data-left-ticks')==before_ticks
        page.locator('#assemblyDrawing').click()
        assert page.locator('#drawingImage').get_attribute('src')==stock_drawing
        page.locator('#drawingClose').click()
        # Reload persists the design only. JSON import validates before changing it.
        page.reload();expect(canvas).to_have_attribute('data-design-mode','false',timeout=20000)
        page.locator('#designMode').click();page.locator('#partPicker').select_option('battery')
        expect(page.locator('#layoutX')).to_have_value('-75')
        page.locator('#resetLayout').click();expect(page.locator('#layoutX')).to_have_value('0')
        page.locator('#openLayout').set_input_files({'name':'layout.json','mimeType':'application/json','buffer':json.dumps(saved).encode()})
        expect(page.locator('#layoutX')).to_have_value('-75')
        page.locator('#openLayout').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
        expect(page.locator('#layoutStatus')).to_have_text('Invalid assembly layout.')
        expect(page.locator('#layoutX')).to_have_value('-75')
        saved['parts']['battery']['x']=1.123
        page.locator('#openLayout').set_input_files({'name':'precision.json','mimeType':'application/json','buffer':json.dumps(saved).encode()})
        expect(page.locator('#layoutStatus')).to_have_text('Invalid assembly layout.')
        expect(page.locator('#layoutX')).to_have_value('-75')
        # Blank workspace uses separate persisted project and repeated instances.
        page.locator('#designMode').click()
        page.locator('#customMode').click()
        expect(canvas).to_have_attribute('data-custom-mode','true')
        expect(canvas).to_have_attribute('data-project-count','0')
        expect(page.locator('#assemblyDrawing')).to_be_disabled()
        expect(page.locator('#telemetry')).not_to_be_visible()
        expect(page.locator('#play')).not_to_be_visible()
        if args.proof_directory:
            args.proof_directory.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=args.proof_directory/'01-empty-workbench.png')
        page.locator('#catalogPicker').select_option('battery')
        page.locator('#addComponent').click()
        expect(canvas).to_have_attribute('data-selected-part','p1')
        expect(page.locator('#layoutX')).to_have_value('0')
        page.locator('#camera').select_option('top')
        # First inserted component is at origin; direct pointer drag edits project pose.
        bounds=canvas.bounding_box()
        x,y=bounds['x']+bounds['width']/2,bounds['y']+bounds['height']/2
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+80,y+40,steps=6);page.mouse.up()
        expect(canvas).to_have_attribute('data-selected-part','p1')
        assert float(page.locator('#layoutX').input_value())>10
        page.locator('#addComponent').click()
        expect(canvas).to_have_attribute('data-selected-part','p2')
        expect(canvas).to_have_attribute('data-project-count','2')
        page.locator('#layoutX').fill('-150');page.locator('#layoutZ').fill('0');page.locator('#layoutYaw').fill('45')
        page.locator('#applyPose').click()
        page.locator('#assemblyDrawing').click()
        length=float(page.locator('#drawingEnvelope').get_attribute('data-length'))
        assert length>150,length
        project_drawing=page.locator('#drawingImage').get_attribute('src')
        assert project_drawing!=stock_drawing
        page.locator('#drawingClose').click()
        with page.expect_download() as downloaded: page.locator('#saveLayout').click()
        custom_saved=json.loads(downloaded.value.path().read_text())
        assert custom_saved['format']=='fluxbench-robot-design-v1'
        assert [p['id'] for p in custom_saved['parts']]==['p1','p2']
        assert all(p['type']=='battery' for p in custom_saved['parts'])
        assert custom_saved['parts'][1]['pose']['x']==-150
        page.locator('#removeComponent').click()
        expect(canvas).to_have_attribute('data-project-count','1')
        page.locator('#openLayout').set_input_files({'name':'project.json','mimeType':'application/json','buffer':json.dumps(custom_saved).encode()})
        expect(canvas).to_have_attribute('data-project-count','2')
        page.locator('#openLayout').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':json.dumps(saved).encode()})
        expect(page.locator('#layoutStatus')).to_have_text('Invalid design project.')
        expect(canvas).to_have_attribute('data-project-count','2')
        page.locator('#customMode').click()
        expect(canvas).to_have_attribute('data-custom-mode','false')
        page.locator('#assemblyDrawing').click()
        assert page.locator('#drawingImage').get_attribute('src')==stock_drawing
        page.locator('#drawingClose').click()
        page.reload();expect(canvas).to_have_attribute('data-design-mode','false')
        page.locator('#designMode').click();page.locator('#partPicker').select_option('battery')
        expect(page.locator('#layoutX')).to_have_value('-75')
        page.locator('#customMode').click()
        expect(canvas).to_have_attribute('data-project-count','2')
        page.locator('#partPicker').select_option('p2')
        expect(page.locator('#layoutYaw')).to_have_value('45')
        page.once('dialog',lambda dialog: dialog.accept())
        page.locator('#resetLayout').click()
        expect(canvas).to_have_attribute('data-project-count','0')
        expect(page.locator('#assemblyDrawing')).to_be_disabled()
        if args.proof_directory:
            def place(part,x,y,z,yaw=0):
                page.locator('#catalogPicker').select_option(part)
                page.locator('#addComponent').click()
                for name,val in [('layoutX',x),('layoutY',y),('layoutZ',z),('layoutYaw',yaw)]:
                    page.locator('#'+name).fill(str(val))
                page.locator('#applyPose').click()
            place('chassis',0,0,0)
            place('controller',15,65,-10)
            place('driver',45,65,35)
            place('battery',-55,65,0)
            place('motor-left',0,0,65)
            place('motor-right',0,0,-65)
            place('sensor',100,10,0)
            page.locator('#partPicker').select_option('robot')
            page.locator('#renderStyle').select_option('studio')
            page.locator('#resetCamera').click()
            # Prove composition stays identical through stock fault selection.
            # The neighbouring inspector casts a CSS shadow onto the very
            # rightmost canvas edge; crop its 12px UI border before comparison.
            bounds=canvas.bounding_box()
            clip=dict(x=bounds['x']+12,y=bounds['y']+12,width=bounds['width']-24,height=bounds['height']-24)
            neutral=page.screenshot(clip=clip)
            page.locator('#customMode').click()
            page.locator('#fault').select_option('left-sensor-open')
            page.locator('#customMode').click()
            page.locator('#resetCamera').click()
            assert page.screenshot(clip=clip)==neutral,'stock sensor fault leaked into custom project'
            bounds=canvas.bounding_box()
            page.mouse.move(bounds['x']+bounds['width']/2,bounds['y']+bounds['height']/2)
            page.mouse.wheel(0,-1000)
            page.screenshot(path=args.proof_directory/'02-composed-design.png')
            page.locator('#assemblyDrawing').click()
            with page.expect_download() as downloaded: page.locator('#drawingSave').click()
            downloaded.value.save_as(args.proof_directory/'03-custom-drawing.png')
            page.locator('#drawingClose').click()
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth')==390
        assert not errors,errors
        browser.close()
        browser=runtime.chromium.launch(**options,args=['--disable-webgl'])
        page=browser.new_page()
        page.goto(url+'robotics/')
        expect(page.locator('#scene')).to_have_attribute('data-renderer','fallback')
        expect(page.locator('#assemblyDrawing')).to_be_disabled()
        expect(page.locator('#designMode')).to_be_disabled()
        expect(page.locator('#customMode')).to_be_disabled()
        expect(page.locator('#readout')).to_contain_text('5.82 V')
        browser.close()

if __name__=='__main__':main()
