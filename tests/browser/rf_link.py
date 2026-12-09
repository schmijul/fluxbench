"""Exercise the integrated radio-link tab; not evidence of human usability."""
import argparse
from contextlib import nullcontext
from playwright.sync_api import expect, sync_playwright
from blink_bench import static_server

VIEWPORTS = ({"width": 1440, "height": 1000}, {"width": 390, "height": 850})


def run(page):
    button = page.locator('#rfLinkSend')
    (button.tap if page.viewport_size["width"] < 500 else button.click)()


def exercise(page, url, viewport):
    page.goto(url)
    expect(page.locator('#projectTitle')).to_have_text('Untitled bench')
    page.locator('#projectMenu').click()
    page.locator('#loadBlinkExample').click()
    expect(page.locator('#projectTitle')).to_have_text('Arduino Blink')
    page.locator('#viewRfLink').click()
    host = page.locator('#rfLinkPanel')
    expect(host).to_be_visible()
    expect(page.locator('#rfLinkSend')).to_be_visible()
    run(page)
    expect(host).to_have_attribute('data-rf-forward', 'true')
    expect(host).to_have_attribute('data-rf-ack', 'true')
    expect(page.locator('#rfForwardStatus')).to_have_text('Decoded')
    expect(page.locator('#rfAckStatus')).to_have_text('Received')
    nominal_power = float(page.locator('#rfRxPower').inner_text().split()[0])
    nominal_snr = float(page.locator('#rfSnr').inner_text().split()[0])
    assert nominal_snr > 0

    for preset in ('weakSignal', 'frequencyOffset'):
        page.locator('#rfLinkPreset').select_option(preset)
        run(page)
        expect(host).to_have_attribute('data-rf-forward', 'false')
        expect(host).to_have_attribute('data-rf-ack', 'false')
        expect(page.locator('#rfForwardStatus')).to_have_text('Failed')
        expect(page.locator('#rfAckStatus')).to_have_text('Not sent')
        expect(page.locator('#rfReturnMetrics')).to_be_hidden()
        if preset == 'weakSignal':
            weak_power = float(page.locator('#rfRxPower').inner_text().split()[0])
            assert weak_power < nominal_power - 40, (nominal_power, weak_power)
        else:
            # Carrier offset shouldn't be modeled as path attenuation.
            offset_power = float(page.locator('#rfRxPower').inner_text().split()[0])
            assert abs(offset_power - nominal_power) < .1, (offset_power, nominal_power)

    page.locator('#rfLinkPreset').select_option('lostAck')
    run(page)
    expect(host).to_have_attribute('data-rf-forward', 'true')
    expect(host).to_have_attribute('data-rf-ack', 'false')
    expect(page.locator('#rfForwardStatus')).to_have_text('Decoded')
    expect(page.locator('#rfAckStatus')).to_have_text('Failed')
    expect(page.locator('#rfReturnMetrics')).to_be_visible()
    ack_power = float(page.locator('#rfAckRxPower').inner_text().split()[0])
    assert ack_power < nominal_power - 40

    page.locator('#rfLinkPreset').select_option('nominal')
    # Click and keyboard activate parts and focus their actual parameter.
    page.locator('[data-edit=ampGainDb]').click()
    expect(page.locator('#rf-ampGainDb')).to_be_focused()
    page.locator('[data-edit=filterCutoffHz]').focus()
    page.keyboard.press('Enter')
    expect(page.locator('#rf-filterCutoffHz')).to_be_focused()
    page.locator('#rf-payload').fill('<img src=x>')
    page.locator('#rf-attenuationDb').fill('45')
    page.locator('#rfLinkSend').focus()
    page.keyboard.press('Enter')
    expect(host).to_have_attribute('data-rf-ack', 'true')
    expect(page.locator('#rfDecodedPayload')).to_have_text('Decoded DATA: <img src=x>')
    assert page.locator('#rfDecodedPayload img').count() == 0
    new_power = float(page.locator('#rfRxPower').inner_text().split()[0])
    assert abs(new_power - nominal_power + 10) < .15, (new_power, nominal_power)

    # Invalid parameters must not reuse a success from the previous send.
    page.locator('#rf-attenuationDb').fill('999')
    run(page)
    expect(page.locator('#rfError')).to_be_visible()
    expect(host).to_have_attribute('data-rf-ack', 'pending')

    page.locator('#viewBench').click()
    expect(page.locator('#projectTitle')).to_have_text('Arduino Blink')
    expect(page.locator('#canvas')).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth') <= viewport['width']


def direct_hash(page, url):
    page.goto(url + '#rf-link')
    expect(page.locator('#rfLinkPanel')).to_be_visible()
    run(page)
    expect(page.locator('#rfLinkPanel')).to_have_attribute('data-rf-ack', 'true')


def retry_fragment(page, url):
    page.route('**/rf-link/experiment.html',
               lambda route: route.fulfill(status=503, content_type='text/plain', body='unavailable'),
               times=1)
    page.goto(url + '#rf-link')
    retry = page.locator('#retryRfLink')
    expect(retry).to_be_visible(timeout=5000)
    retry.click()
    run(page)
    expect(page.locator('#rfLinkPanel')).to_have_attribute('data-rf-ack', 'true')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chromium', 'firefox'), required=True)
    parser.add_argument('--executable')
    parser.add_argument('--url')
    args = parser.parse_args()
    with (nullcontext(args.url) if args.url else static_server()) as url, sync_playwright() as pw:
        browser = getattr(pw, args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, has_touch=viewport['width'] < 500) as context:
                    page = context.new_page()
                    errors = []
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    exercise(page, url, viewport)
                    direct_hash(context.new_page(), url)
                    retry_fragment(context.new_page(), url)
                    assert not errors, f'JavaScript errors: {errors}'
                    print(f"{args.browser} {viewport['width']}x{viewport['height']}: radio link passed", flush=True)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
