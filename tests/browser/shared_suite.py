"""Actual cross-studio and cross-tab roundtrip against one local project."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from blink_bench import REPO, static_server

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--executable')
    parser.add_argument('--proof-directory',type=Path)
    args=parser.parse_args()
    expect.set_options(timeout=25000)
    options={'executable_path':args.executable} if args.executable else {}
    with static_server() as url,sync_playwright() as runtime:
        browser=runtime.chromium.launch(**options,args=['--enable-unsafe-swiftshader','--use-angle=swiftshader'])
        context=browser.new_context(viewport={'width':1360,'height':920},accept_downloads=True)
        context.add_init_script("window.addEventListener('storage',e=>{if(window.__suppressStorage)e.stopImmediatePropagation()},true)")
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.goto(url)
        page.locator('#projectMenu').click()
        page.locator('#projectFile').set_input_files(REPO/'dist/examples/wired-divider.fluxbench.json')
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        if page.locator('#consoleDrawer').get_attribute('open') is None:page.locator('#consoleDrawer summary').click()
        page.get_by_role('button',name='Circuit DC').click()
        expect(page.locator('#panel')).to_contain_text('lower.P1: 2.500 V')
        with context.expect_page() as opened:page.locator('#sharedRobotDesign').click()
        editor=opened.value
        editor.on('pageerror',lambda error:(print('EDITOR ERROR',error,flush=True),errors.append(str(error))))
        expect(editor.locator('#studioDomain')).to_have_text('Electronics')
        expect(editor.locator('#schematicPane')).to_be_visible()
        expect(editor.locator('#electronicsNav')).to_have_attribute('aria-current','page')
        for part in ('battery','driver'):
            editor.locator('#catalogPicker').select_option(part)
            editor.locator('#addComponent').click()
        editor.locator('[data-port="p1/+"]').click()
        editor.locator('[data-port="p2/VIN"]').click()
        expect(editor.locator('[data-link]')).to_have_count(1)
        if args.proof_directory:
            args.proof_directory.mkdir(parents=True,exist_ok=True)
            editor.screenshot(path=args.proof_directory/'01-electronics.png',full_page=True)
        editor.locator('#sharedStudio').click()
        expect(editor.locator('#studioDomain')).to_have_text('Robotics')
        expect(editor.locator('#scene')).to_have_attribute('data-wire-count','1')
        old=json.loads(editor.locator('#scene').get_attribute('data-wire-endpoints'))
        editor.locator('#partPicker').select_option('p1')
        editor.locator('#layoutX').fill('-100')
        editor.locator('#applyPose').click()
        moved=json.loads(editor.locator('#scene').get_attribute('data-wire-endpoints'))
        assert moved[0][0]!=old[0][0] and moved[0][1]==old[0][1]
        if args.proof_directory:editor.screenshot(path=args.proof_directory/'02-robotics.png')
        # Open the same project in another tab, mutate the graph, and verify
        # that the live 3D view receives the same links without another save.
        peer=context.new_page()
        # The editable Electronics topology is available before WebGL. A
        # pending terminal choice must survive the optional renderer startup.
        held=[]
        peer.route('**/robotics/webgl-view.mjs',lambda route:held.append(route))
        with peer.expect_request('**/robotics/webgl-view.mjs'):
            peer.goto(url+'robotics/?studio=electronics')
        expect(peer.locator('[data-link]')).to_have_count(1)
        peer.locator('[data-port="p1/-"]').click()
        expect(peer.locator('#schematicStatus')).to_contain_text('First terminal: p1/-')
        assert len(held)==1
        held[0].continue_()
        peer.unroute('**/robotics/webgl-view.mjs')
        expect(peer.locator('#sharedStudio')).to_be_enabled()
        expect(peer.locator('#schematicStatus')).to_contain_text('First terminal: p1/-')
        peer.locator('[data-port="p2/GND"]').click()
        expect(peer.locator('[data-link]')).to_have_count(2)
        expect(editor.locator('#scene')).to_have_attribute('data-wire-count','2')
        editor.locator('#electronicsNav').click()
        expect(editor.locator('[data-link]')).to_have_count(2)
        editor.locator('[data-port="p1/-"]').click()
        editor.locator('#removeWire').click()
        expect(peer.locator('[data-link]')).to_have_count(1)
        # Suppress delivery to simulate a background tab with an unprocessed
        # storage event. A subsequent stale edit must not erase the peer edit.
        editor.evaluate("window.__suppressStorage=true")
        peer.locator('[data-port="p1/-"]').click()
        peer.locator('[data-port="p2/GND"]').click()
        expect(peer.locator('[data-link]')).to_have_count(2)
        expect(editor.locator('[data-link]')).to_have_count(1)
        editor.locator('#catalogPicker').select_option('sensor')
        editor.locator('#addComponent').click()
        expect(editor.locator('#layoutStatus')).to_contain_text('newer version')
        expect(editor.locator('[data-link]')).to_have_count(2)
        expect(editor.locator('[data-card]')).to_have_count(2)
        editor.locator('[data-port="p1/-"]').click()
        editor.locator('#removeWire').click()
        expect(peer.locator('[data-link]')).to_have_count(1)
        editor.reload()
        expect(editor.locator('[data-link]')).to_have_count(1)
        editor.locator('#sharedStudio').click()
        assert json.loads(editor.locator('#scene').get_attribute('data-wire-endpoints'))==moved
        editor.locator('#customMode').click()
        expect(editor.locator('#readout')).to_contain_text('5.82 V')
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        expect(page.locator('#panel')).to_contain_text('lower.P1: 2.500 V')
        page.locator('#suiteRfNav').click()
        expect(page.locator('#projectTitle')).to_have_text('Wired voltage divider')
        expect(page.locator('#suiteRfNav')).to_have_attribute('aria-current','page')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth')<=390
        assert not errors,errors
        browser.close()
        browser=runtime.chromium.launch(**options,args=['--disable-webgl'])
        page=browser.new_page()
        page.goto(url+'robotics/?studio=electronics')
        expect(page.locator('#schematicPane')).to_be_visible()
        expect(page.locator('#sharedStudio')).to_be_disabled()
        page.locator('#catalogPicker').select_option('battery')
        page.locator('#addComponent').click()
        expect(page.locator('[data-card="p1"]')).to_be_visible()
        browser.close()
if __name__=='__main__':main()
