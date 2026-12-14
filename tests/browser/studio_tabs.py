"""Shared-tab changes, conflicts and explicit choices in Studio and Lab."""
import argparse
import json
from blink_bench import static_server
from playwright.sync_api import expect, sync_playwright


def immediate_save(context, url):
    page = context.new_page()
    page.goto(url)
    # Use one task so the 120 ms history checkpoint cannot run first.
    snapshot = page.evaluate("""() => {
        document.querySelector('#projectMenu').click();
        document.querySelector('#loadBlinkExample').click();
        document.querySelector('#save').click();
        return JSON.parse(localStorage.getItem('fluxbench.workspace.2'));
    }""")
    assert snapshot['lab']['name'] == page.locator('#projectTitle').text_content()
    assert snapshot['lab']['parts']
    expect(page.locator('#workspaceChanges')).to_be_hidden()
    page.reload()
    expect(page.locator('#projectTitle')).to_have_text(snapshot['lab']['name'])
    page.close()


def exercise(context, url):
    a, b = context.new_page(), context.new_page()
    errors = []
    for p in (a, b):
        p.set_default_timeout(5000)
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(url + 'studio.html#signal')
        expect(p.locator('.sg-metrics')).to_contain_text('EVM')

    def saved():
        return json.loads(a.evaluate("localStorage.getItem('fluxbench.workspace.2')"))

    a.locator('.sg-actions select').select_option('Two paths')
    expect(b.locator('#workspaceChanges')).to_be_visible()
    b.locator('.sg-actions select').select_option('Clean loopback')
    assert saved()['modules']['signal']['channel'] == 'multipath'
    b.locator('#workspaceChanges .secondary').click()
    expect(b.locator('.sg-actions select')).to_have_value('Two paths')
    a.locator('.sg-actions select').select_option('AWGN reference')
    expect(b.locator('#workspaceChanges')).to_be_visible()
    b.locator('#workspaceChanges .primary').click()
    expect(a.locator('#workspaceChanges')).to_be_visible()
    a.locator('#workspaceChanges .secondary').click()
    expect(a.locator('.sg-actions select')).to_have_value('Two paths')

    b.locator('a[href="#circuit"]').click()
    b.locator('[data-example]').select_option('divider')
    expect(a.locator('#undo')).to_be_disabled()
    a.locator('.sg-actions select').select_option('Clean loopback')
    assert saved()['modules']['circuit']['mode'] == 'op'
    expect(b.locator('#workspaceChanges')).to_be_hidden()
    b.goto(url)
    a.goto(url)
    a.locator('#projectMenu').click()
    a.locator('#loadIqProbeExample').click()
    expect(b.locator('#workspaceChanges')).to_be_visible()
    b.locator('#workspaceChanges .secondary').click()
    expect(b.locator('#projectTitle')).to_have_text('RF Spectrum Probe')
    assert saved()['modules']['signal']['channel'] == 'ideal'
    assert not errors, errors


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium','firefox'], default='chromium')
    parser.add_argument('--executable')
    args = parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        with browser.new_context() as context:
            immediate_save(context, base)
        with browser.new_context() as context:
            exercise(context, base)
        browser.close()
        print('Two-tab tests passed')
