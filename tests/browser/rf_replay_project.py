"""Verify RF source save/reopen and metadata-only exchange in the real Workbench."""
import argparse
import hashlib
import json
import re
import struct

from playwright.sync_api import expect, sync_playwright
from blink_bench import REPO, VIEWPORTS, static_server

RECORDING = b''.join(struct.pack('<hh', 100 * i, 1500 - 200 * i) for i in range(16))
RATE = '2000000'


def source_file(page, data, name):
    page.locator('#iqSourceFile').set_input_files({
        'name': name, 'mimeType': 'application/octet-stream', 'buffer': data,
    })


def open_project(page, data):
    page.locator('#projectMenu').click()
    page.locator('#projectFile').set_input_files({
        'name': 'circuit.fluxbench.json', 'mimeType': 'application/json', 'buffer': data,
    })
    expect(page.locator('#projectDialog')).to_be_hidden()


def export_project(page, expect_source_notice=False):
    page.locator('#projectMenu').click()
    if expect_source_notice:
        expect(page.locator('#projectFileStatus')).to_contain_text('The SC16 file is not included.')
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    if expect_source_notice:
        expect(page.locator('#projectFileStatus')).to_contain_text('Keep the original and reselect it')
    page.locator('#dismissProject').click()
    return downloaded.value.path().read_bytes()


def read_at_same_point(page):
    page.locator('#benchToolsDrawer summary').click()
    chooser = page.locator('#measurementTarget')
    chooser.select_option(label=chooser.locator('option').all_text_contents()[2])
    expect(page.locator('#measurementLabel')).to_contain_text('Bandpass filter')
    expect(page.locator('#measurementPosition')).to_have_value('50')
    page.locator('#benchToolsDrawer summary').click()
    page.locator('#iqStart').click()
    expect(page.locator('#iqStatus')).to_have_text('End of file · 16/16 pairs · 0.008 ms simulated')
    expect(page.locator('#iqAxisEnd')).to_have_text('7.5 µs')
    expect(page.locator('#iqProbeNote')).to_contain_text('1.50 m from source')
    page.get_by_text('Export capture', exact=True).click()
    with page.expect_download() as downloaded:
        page.locator('#iqExportSc16').click()
    assert downloaded.value.suggested_filename == 'fluxbench-iq-2000000sps-0-15.sc16'
    return page.locator('#iqReference').inner_text(), downloaded.value.path().read_bytes()


def check_stock_request(page, expected_wiring):
    # Stub only the local transport to test its request, not the native runner.
    page.route('**/__usrp_virtual/run', lambda route: route.fulfill(
        status=409, json={'error': 'Test stock endpoint intercepted.'},
    ))
    with page.expect_request('**/__usrp_virtual/run') as sent:
        page.locator('#iqStockUhdRun').click()
    request = sent.value.post_data_json
    assert request['txId'] == 'tx'
    assert json.loads(request['project']) == expected_wiring
    expect(page.locator('#iqStockUhdStatus')).to_have_text('Test stock endpoint intercepted.')
    expect(page.locator('#iqStart')).to_be_disabled()
    expect(page.locator('#iqStatus')).to_contain_text('SC16 source missing')


def exercise(browser, url, viewport):
    fixture = json.loads((REPO / 'dist/examples/rf-spectrum-probe.fluxbench.json').read_text())
    # The desired transmitter is intentionally not the selector's default.
    for role, x in [('decoy-tx', -170), ('decoy-rx', 160)]:
        fixture['parts'].insert(0, {'id': role, 'type': 'usrp', 'name': role, 'x': x, 'y': -220})
    fixture['wires'].append({'id': 'decoy', 'from': ['decoy-tx', 'TX'], 'to': ['decoy-rx', 'RX']})
    settings = {'viewport': viewport, 'has_touch': viewport['width'] < 500}
    errors = []
    with browser.new_context(**settings) as first:
        page = first.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(url)
        open_project(page, json.dumps(fixture).encode())
        expect(page.locator('#iqStatus')).to_contain_text('Bundled SC16 (no saved source)')
        expect(page.locator('#iqSourceTx')).to_have_value('decoy-tx')
        assert 'rfReplay' not in json.loads(export_project(page))
        page.locator('#iqStart').click()
        expect(page.locator('#iqStatus')).to_contain_text(re.compile(r'Running|End of file'))
        page.locator('#save').click()
        bundled = json.loads(export_project(page))
        assert bundled['rfReplay'] == {'source': 'bundled', 'txId': 'decoy-tx', 'sampleRate': 1_000_000}
        bundled['parts'].reverse()
        open_project(page, json.dumps(bundled).encode())
        expect(page.locator('#iqSourceTx')).to_have_value('decoy-tx')
        page.locator('#iqSourceSettings summary').click()
        expect(page.locator('#iqSourceFile')).to_have_accessible_name('Choose local I/Q file(s)')
        page.locator('#iqSourceTx').select_option('tx')
        page.locator('#iqSourceRate').fill(RATE)
        page.locator('#iqSourceRate').press('Tab')
        page.locator('#save').click()
        baseline = json.loads(export_project(page))
        assert baseline.pop('rfReplay') == {'source': 'bundled', 'txId': 'tx', 'sampleRate': int(RATE)}
        source_file(page, RECORDING, 'private-recording.sc16')
        expect(page.locator('#iqStatus')).to_contain_text('private-recording.sc16')

        # Only the file changed since Save; replacement must treat it as dirty.
        page.locator('#projectMenu').click()
        confirmation = []
        def decline(dialog):
            confirmation.append(dialog.message)
            dialog.dismiss()
        page.once('dialog', decline)
        page.locator('#newBlankProject').click()
        assert confirmation == ['Replace the current unsaved project?']
        expect(page.locator('#projectDialog')).to_be_visible()
        page.locator('#dismissProject').click()
        portable = export_project(page, expect_source_notice=True)
        project = json.loads(portable)
        assert project.pop('rfReplay') == {
            'source': 'external-sc16', 'txId': 'tx', 'sampleRate': int(RATE),
            'sha256': hashlib.sha256(RECORDING).hexdigest(),
        }
        assert project == baseline and b'private-recording' not in portable

        page.locator('#iqSourceSettings summary').click()
        original = read_at_same_point(page)
        assert len(original[1]) == len(RECORDING)
        page.locator('#save').click()
        expect(page.locator('#footstatus')).to_contain_text('Reselect the original SC16 file')
        saved = page.evaluate("localStorage.getItem('fluxbench.studio.1')")
        assert 'private-recording' not in saved and json.loads(saved)['rfReplay']['sha256'] == hashlib.sha256(RECORDING).hexdigest()
        page.reload()
        expect(page.locator('#iqStart')).to_be_disabled()
        expect(page.locator('#iqStatus')).to_contain_text('SC16 source missing')
        expect(page.locator('#iqSourceTx')).to_have_value('tx')
        expect(page.locator('#iqSourceRate')).to_have_value(RATE)

    with browser.new_context(**settings) as fresh:
        page = fresh.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.route('**/__usrp_virtual/status', lambda route: route.fulfill(
            json={'available': True, 'virtualOnly': True, 'backend': 'stock-uhd-4.8-virtual'},
        ))
        page.goto(url)
        open_project(page, portable)
        expect(page.locator('#iqStart')).to_be_disabled()
        expect(page.locator('#iqStatus')).to_contain_text('SC16 source missing')
        expect(page.locator('#iqProbe')).to_be_hidden()
        page.locator('#iqSourceSettings summary').click()
        expect(page.locator('#iqSourceTx')).to_have_value('tx')
        expect(page.locator('#iqSourceRate')).to_have_value(RATE)
        check_stock_request(page, baseline)
        source_file(page, b'\xff' + RECORDING[1:], 'private-recording.sc16')
        expect(page.locator('#iqStatus')).to_contain_text('does not match')
        expect(page.locator('#iqStart')).to_be_disabled()
        assert export_project(page, expect_source_notice=True) == portable

        source_file(page, RECORDING, 'same-bytes-renamed.sc16')
        expect(page.locator('#iqStatus')).to_contain_text('same-bytes-renamed.sc16')
        expect(page.locator('#iqStart')).to_be_enabled()
        page.locator('#iqSourceSettings summary').click()
        assert read_at_same_point(page) == original
        assert export_project(page, expect_source_notice=True) == portable

        page.locator('#iqSourceSettings summary').click()
        page.locator('#iqUseBundled').click()
        expect(page.locator('#iqStatus')).to_contain_text('Bundled SC16')
        expect(page.locator('#iqSourceRate')).to_have_value('1000000')
        assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']

    assert not errors, errors


def exercise_unavailable_stock_runtime(browser, url):
    with browser.new_context() as context:
        page = context.new_page()
        page.route('**/__usrp_virtual/status', lambda route: route.fulfill(
            status=503, json={'available': False, 'error': "No prepared virtual UHD runtime. Run 'prepare' first."},
        ))
        page.goto(url)
        page.locator('#projectMenu').click()
        page.locator('#loadIqProbeExample').click()
        page.locator('#iqSourceSettings summary').click()
        expect(page.locator('#iqStockUhdAvailability')).to_be_visible()
        expect(page.locator('#iqStockUhdAvailability')).to_contain_text("Run 'prepare' first.")
        expect(page.get_by_role('button', name='Retry UHD check')).to_be_visible()
        expect(page.locator('#iqStockUhdRun')).to_be_hidden()
        page.locator('#iqStart').click()
        expect(page.locator('#iqStatus')).to_contain_text(re.compile(r'Running|End of file'))


def exercise_busy_stock_runtime_retry(browser, url):
    with browser.new_context() as context:
        page = context.new_page()
        replies = iter([
            (409, {'available': False, 'error': 'A virtual UHD request is already in progress.'}),
            (409, {'available': False, 'error': 'A virtual UHD request is already in progress.'}),
            (404, None),
            (200, {'available': True, 'virtualOnly': True, 'backend': 'stock-uhd-4.8-virtual'}),
        ])

        def status(route):
            code, payload = next(replies)
            if payload is None:
                route.fulfill(status=code, content_type='text/html', body='Not found')
            else:
                route.fulfill(status=code, json=payload)

        page.route('**/__usrp_virtual/status', status)
        page.goto(url)
        page.locator('#projectMenu').click()
        page.locator('#loadIqProbeExample').click()
        page.locator('#iqSourceSettings summary').click()
        availability = page.locator('#iqStockUhdAvailability')
        retry = page.get_by_role('button', name='Retry UHD check')
        run = page.locator('#iqStockUhdRun')
        expect(availability).to_contain_text('already in progress')
        expect(run).to_be_hidden()
        page.locator('#iqStart').click()
        expect(page.locator('#iqStatus')).to_contain_text(re.compile(r'Running|End of file'))
        retry.click()
        expect(availability).to_contain_text('already in progress')
        expect(run).to_be_hidden()
        retry.click()
        expect(availability).to_contain_text('Could not check the local UHD helper')
        expect(run).to_be_hidden()
        retry.focus()
        retry.press('Enter')
        expect(run).to_be_enabled()
        expect(run).to_be_focused()
        expect(availability).to_be_hidden()
        expect(retry).to_be_hidden()
        expect(page.locator('#iqStatus')).to_contain_text(re.compile(r'Running|End of file'))


def exercise_generated_sources(browser, url):
    with browser.new_context() as context:
        page = context.new_page()
        page.goto(url)
        page.locator('#projectMenu').click()
        page.locator('#loadIqProbeExample').click()
        page.locator('#iqSourceSettings summary').click()
        expect(page.locator('#iqStockUhdAvailability')).to_be_hidden()
        expect(page.get_by_role('button', name='Retry UHD check')).to_be_hidden()
        expect(page.locator('#iqStockUhdRun')).to_be_hidden()
        page.locator('#iqPairsText').fill('0.2,0\n0,0.2')
        page.locator('#iqPairsApply').click()
        assert json.loads(export_project(page))['rfReplay']['pairs'] == [[0.2, 0], [0, 0.2]]
        page.locator('#iqToneDemo').click()
        page.locator('#iqToneLength').fill('64')
        page.locator('#iqTonesApply').click()
        data = export_project(page)
        assert json.loads(data)['rfReplay']['length'] == 64
        page.locator('#save').click()
        open_project(page, data)
        page.locator('#iqStart').click()
        expect(page.locator('#iqStatus')).to_contain_text('64/64 pairs')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as url, sync_playwright() as pw:
        flags = ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'] if args.browser == 'chromium' else []
        with getattr(pw, args.browser).launch(executable_path=args.executable, args=flags) as browser:
            exercise_busy_stock_runtime_retry(browser, url)
            exercise_unavailable_stock_runtime(browser, url)
            exercise_generated_sources(browser, url)
            for viewport in VIEWPORTS:
                exercise(browser, url, viewport)
                print(f"{args.browser} SC16 save, export and reattach at {viewport['width']}×{viewport['height']}", flush=True)


if __name__ == '__main__':
    main()
