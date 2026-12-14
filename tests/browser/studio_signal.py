"""Reopen a saved filter experiment and reattach a hashed outside recording."""
import hashlib
import json
from playwright.sync_api import expect


def replay_signal(page, url):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(12000)
    loc = page.locator
    page.goto(url + 'studio.html#signal')
    loc('#project').click()
    loc('#example').click()
    expect(loc('.sg-metrics')).to_contain_text('1.427%')
    loc('.sg-pin').click()
    rate = loc('.signal-lab input[name=sampleRate]')
    rate.fill('1')
    rate.press('Tab')
    loc('.sg-actions button').click()
    expect(loc('.sg-details')).to_contain_text('2 errors in 2,688 bits')
    loc('#project').click()
    with page.expect_download() as downloaded:
        loc('#export').click()
    data = downloaded.value.path().read_bytes()
    doc = json.loads(data)
    assert doc['experiment']['pinned']['config']['sampleRate'] == 500000
    assert doc['experiment']['pinned']['lab']['wires'] == doc['lab']['wires']
    loc('#project').click()
    loc('#reset').click()
    expect(loc('.sg-pin')).to_have_attribute('aria-pressed', 'false')
    loc('#project').click()
    loc('#pick').set_input_files({'name':'test.json', 'mimeType':'application/json', 'buffer':data})
    expect(loc('.sg-note')).to_contain_text('Receiver')
    expect(loc('.sg-metrics')).to_contain_text('14.25%')
    expect(loc('.sg-metrics')).to_contain_text('1.427%')
    expect(loc('.sg-pin')).to_have_attribute('aria-pressed', 'true')
    loc('.sg-extra summary').click()
    loc('.sg-source').select_option('rx')
    with page.expect_download() as downloaded:
        loc('.sg-export').click()
    raw = downloaded.value.path().read_bytes()

    def attach(recording):
        with page.expect_file_chooser() as picker:
            loc('.sg-load').click()
        picker.value.set_files({'name':'rx.cf32', 'mimeType':'application/octet-stream', 'buffer':recording})

    loc('.sg-options summary').filter(has_text='Decode a capture').click()
    attach(raw)
    expect(loc('.sg-note')).to_contain_text('Captured RX')
    expect(loc('.sg-sweep')).to_be_disabled()
    expected = hashlib.sha256(raw).hexdigest()
    saved = json.loads(page.evaluate("localStorage.getItem('fluxbench.workspace.2')"))
    assert saved['experiment']['path'] == {'kind':'capture', 'sampleRate':1000000, 'sha256':expected}
    page.reload()
    expect(loc('.sg-alert')).to_contain_text(expected)
    expect(loc('.sg-results')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
    attach(bytes([raw[0] ^ 1]) + raw[1:])
    expect(loc('.sg-alert')).to_contain_text('does not match')
    expect(loc('.sg-results')).to_be_hidden()
    attach(raw)
    expect(loc('.sg-note')).to_contain_text('Captured RX')
    expect(loc('.sg-metrics')).to_contain_text('1.427%')
    loc('.sg-bypass').click()
    expect(loc('.sg-selected')).to_be_hidden()
    expect(loc('.sg-sweep')).to_be_enabled()
    assert not errors, errors
