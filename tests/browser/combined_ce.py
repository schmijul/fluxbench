import argparse,json
from blink_bench import static_server
from playwright.sync_api import expect,sync_playwright

def run(page,base):
    page.goto(base)
    fixture={'format':'fluxbench','version':1,'name':'Preview verification','parts':[
        {'id':'uno','type':'arduino','x':0,'y':0,'props':{}},
        {'id':'esp','type':'esp32','x':180,'y':0,'props':{}}],
        'wires':[{'id':'cross','from':['uno','D4'],'to':['esp','GPIO4'],'color':'#fff'}],
        'scripts':{'uno':'void setup(){ pinMode(2,INPUT_PULLUP); pinMode(13,OUTPUT); digitalWrite(13,digitalRead(2)); pinMode(4,OUTPUT); digitalWrite(4,HIGH); } void loop(){}',
                   'esp':'void setup(){ pinMode(21,OUTPUT); digitalWrite(21,HIGH); } void loop(){}'}}
    page.locator('#projectMenu').click()
    page.locator('#projectFile').set_input_files({'name':'test.fluxbench.json','mimeType':'application/json','buffer':json.dumps(fixture).encode()})
    expect(page.locator('#projectTitle')).to_have_text('Preview verification')
    page.locator('#run').click()
    page.locator('#consoleDrawer summary').click()
    expect(page.locator('#panel')).to_contain_text('unsupported',ignore_case=True)
    expect(page.locator('#panel tbody tr').filter(has_text='D13')).to_contain_text('HIGH')
    expect(page.locator('#panel tbody tr').filter(has_text='GPIO21')).to_contain_text('HIGH')
    page.locator('#run').click()
    page.locator('#viewCode').click()
    page.locator('#board').select_option('uno')
    page.locator('#code').fill('void setup(){\n int n=20000+20000;\n} void loop(){}')
    page.locator('#run').click()
    expect(page.locator('#codeinfo')).to_contain_text('Line 2')
    expect(page.locator('#codeinfo')).to_contain_text('overflow',ignore_case=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',default='chromium'); parser.add_argument('--executable')
    args=parser.parse_args()
    with static_server() as base,sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        with browser.new_context(viewport={'width':1440,'height':920}) as ctx:
            run(ctx.new_page(),base)
        browser.close()
        print('Combined C+E actual Workbench proof passed')
