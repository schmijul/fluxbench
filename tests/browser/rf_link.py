"""Exercise the integrated radio-link tab; not evidence of human usability."""
import argparse
from contextlib import nullcontext
from playwright.sync_api import expect, sync_playwright
from rf_airpath import exercise as free_space_workflow
from blink_bench import static_server
from uhd_replay import exercise as uhd_file_workflow
from click_measure import exercise as measure_workflow, exercise_gpio as measure_gpio
from component_names import exercise as component_names_workflow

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


def workbench_filter(page, url):
    page.goto(url)
    def add(name):
        page.locator('#libraryToggle').click()
        page.get_by_role('button', name='Add ' + name, exact=True).click()
        expect(page.locator('#inspector h3')).to_have_text(name)

    add('USRP B200mini')
    tx = page.get_by_label('Transmit carrier (Hz; scalar RF model)', exact=True)
    tx.fill('945000000')
    tx.press('Tab')
    add('RF Bandpass Filter')
    add('RF Amplifier')
    en = page.get_by_label('Enabled with EN disconnected', exact=False)
    en.fill('1')
    en.press('Tab')
    add('USRP B200mini')
    page.locator('#inspector .close').click()
    page.locator('#benchToolsDrawer summary').click()

    def pin(name, connector, occurrence=0):
        options = page.locator('#benchFrom option').evaluate_all(
            '(options) => options.map(o => [o.textContent, o.value])')
        return [v for text, v in options if name in text and text.endswith(' · ' + connector)][occurrence]
    for a, b in [
        (pin('USRP B200mini', 'TX'), pin('RF Bandpass Filter', 'IN')),
        (pin('RF Bandpass Filter', 'OUT'), pin('RF Amplifier', 'IN')),
        (pin('RF Amplifier', 'OUT'), pin('USRP B200mini', 'RX', 1)),
    ]:
        page.locator('#benchFrom').select_option(a)
        page.locator('#benchTo').select_option(b)
        page.locator('#benchConnect').click()
        expect(page.locator('#benchWireStatus')).to_have_text('Pins connected.')

    page.locator('#save').click()
    page.reload()
    expect(page.locator('#count')).to_have_text('4 components')
    expect(page.locator('#linkcount')).to_have_text('3')
    page.locator('#run').click()
    page.locator('#consoleDrawer summary').click()
    for name, value in [
        ('RF Bandpass Filter #2 · IN', '-0.3 dBm'),
        ('RF Bandpass Filter #2 · OUT', '-40.3 dBm'),
        ('USRP B200mini #4 · RX', '-20.9 dBm'),
    ]:
        expect(page.locator('#panel tr').filter(has_text=name).locator('td').nth(1)).to_have_text(value)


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
                    uhd_page = context.new_page()
                    uhd_page.on('pageerror', lambda error: errors.append(str(error)))
                    uhd_file_workflow(uhd_page, url, viewport)
                    measure_page = context.new_page()
                    measure_page.on('pageerror', lambda error: errors.append(str(error)))
                    measure_workflow(measure_page, url, viewport)
                    gpio_page = context.new_page()
                    gpio_page.on('pageerror', lambda error: errors.append(str(error)))
                    measure_gpio(gpio_page, url, viewport)
                    assert not errors, f'JavaScript errors: {errors}'
                    print(f"{args.browser} {viewport['width']}x{viewport['height']}: radio link passed", flush=True)
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, accept_downloads=True) as naming_context:
                    naming_page = naming_context.new_page()
                    errors = []
                    naming_page.on('pageerror', lambda error: errors.append(str(error)))
                    component_names_workflow(browser, naming_page, url, viewport)
                    assert not errors, f'JavaScript errors: {errors}'
                    print(f"{args.browser} {viewport['width']}x{viewport['height']}: component naming passed", flush=True)
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport, has_touch=viewport['width'] < 500,
                                         accept_downloads=True) as airpath_context:
                    airpath_page = airpath_context.new_page()
                    errors = []
                    airpath_page.on('pageerror', lambda error: errors.append(str(error)))
                    free_space_workflow(browser, airpath_page, url, viewport)
                    assert not errors, f'JavaScript errors: {errors}'
                    print(f"{args.browser} {viewport['width']}x{viewport['height']}: free-space RF workbench passed", flush=True)
            with browser.new_context(viewport=VIEWPORTS[0]) as context:
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                workbench_filter(page, url)
                assert not errors, f'JavaScript errors: {errors}'
                print(f'{args.browser}: draggable Workbench filter passed', flush=True)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
