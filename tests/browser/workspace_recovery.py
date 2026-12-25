"""Regression for invalid FPGA fields and corrupt browser workspace recovery."""
import argparse
import hashlib
from urllib.request import urlopen
import json
from pathlib import Path
from blink_bench import static_server
from playwright.sync_api import expect, sync_playwright

KEY = 'fluxbench.workspace.2'

def read(page):
    return page.evaluate("(key) => JSON.parse(localStorage.getItem(key))", KEY)

def fir(page, base):
    page.goto(base)
    page.locator('#viewFpga').click()
    page.get_by_role('button', name='Load FIR demo', exact=True).click()
    expect(page.locator('#projectTitle')).to_have_text('FPGA FIR Filter')
    clock = page.locator('.fpga-clock')
    valid = clock.input_value()
    clock.fill('500')
    clock.press('Tab')
    page.locator('#viewBench').click()
    for _ in range(2):
        page.locator('#libraryToggle').click()
        page.get_by_role('textbox', name='Search components').fill('LED') if page.get_by_role('textbox', name='Search components').count() else page.locator('#library input').fill('LED')
        page.locator('#library button').filter(has_text='LED').first.click()
    page.locator('#save').click()
    doc = read(page)
    assert len(doc['lab']['parts']) == 7, doc['lab']['parts']
    assert next(p for p in doc['lab']['parts'] if p['type']=='fpga')['props']['clockHz'] == int(valid)
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    assert len(json.loads(Path(downloaded.value.path()).read_text())['parts']) == 7
    page.reload()
    assert len(read(page)['lab']['parts']) == 7
    expect(page.locator('#count')).to_contain_text('7')

def corrupt(page, base):
    page.goto(base)
    page.evaluate("(key) => localStorage.setItem(key, '{broken')", KEY)
    page.reload()
    expect(page.locator('#workspaceChanges')).to_be_visible(timeout=5000)
    expect(page.locator('#workspaceChanges')).to_contain_text('Not saved')
    assert page.evaluate("(key) => localStorage.getItem(key)", KEY) == '{broken'
    with page.expect_download() as downloaded:
        page.get_by_role('button', name='Emergency export').click()
    assert json.loads(Path(downloaded.value.path()).read_text())['lab']['parts'] == []
    page.get_by_role('button', name='Start fresh, keep backup').click()
    assert page.evaluate("(key) => localStorage.getItem(key + '.recovery')", KEY) == '{broken'
    assert read(page)['lab']['parts'] == []
    expect(page.locator('#workspaceChanges')).to_be_hidden()

def trust(page, base):
    # Mock only the local API; no HDL executes. Verify actual outgoing request.
    posts = []
    page.route('**/api/fpga/status', lambda route: route.fulfill(json={'available': True, 'toolVersion': 'fixture'}))
    def capture(route):
        posts.append(route.request.post_data_json)
        route.fulfill(status=400, json={'status': 'error', 'diagnostics': ['test fixture']})
    page.route('**/api/fpga/simulate', capture)
    page.goto(base)
    page.locator('#viewFpga').click()
    page.get_by_role('button', name='Load FIR demo', exact=True).click()
    expect(page.locator('#projectTitle')).to_have_text('FPGA FIR Filter')
    editor = page.locator('.fpga-panel textarea').first
    source = editor.input_value() + '\n// custom test'
    editor.fill(source)
    page.once('dialog', lambda d: d.dismiss())
    page.get_by_role('button', name='Run HDL', exact=True).click()
    expect(page.locator('.fpga-run-state')).to_have_text('Run cancelled')
    assert not posts
    page.once('dialog', lambda d: d.accept())
    page.get_by_role('button', name='Run HDL', exact=True).click()
    expect(page.locator('.fpga-run-state')).to_have_text('Simulation did not run')
    assert posts[-1]['trustedSourceSha256'] == hashlib.sha256(source.encode()).hexdigest()
    editor.fill(source + '\n// changed')
    page.once('dialog', lambda d: d.dismiss())
    page.get_by_role('button', name='Run HDL', exact=True).click()
    expect(page.locator('.fpga-run-state')).to_have_text('Run cancelled')
    assert len(posts) == 1

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', choices=['chromium','firefox'], default='chromium')
    parser.add_argument('--executable')
    parser.add_argument('--case', choices=['fir','corrupt','trust','all'], default='all')
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        for route in ('', 'index.html', 'robotics/', 'robotics/index.html', 'robotics/?studio=electronics', 'studio.html#signal', 'studio.html#circuit', 'studio.html#tools', '#rf', '#lab'):
            with urlopen(base + route) as response:
                assert response.status == 200 and 'text/html' in response.headers['Content-Type'], route
        browser = getattr(pw,args.browser).launch(executable_path=args.executable)
        for width in (1440,390):
            for case in (fir,corrupt,trust):
                if args.case not in ('all',case.__name__): continue
                with browser.new_context(viewport={'width': width, 'height': 920}, accept_downloads=True) as context:
                    case(context.new_page(),base)
        browser.close()
        print('Workspace recovery checks passed')
