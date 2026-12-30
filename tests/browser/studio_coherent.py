"""Verify the explicit known-static-channel reference receiver in Studio."""
import argparse
from blink_bench import static_server
from playwright.sync_api import expect, sync_playwright

def run(page, base):
    page.goto(base + 'studio.html#signal')
    expect(page.locator('.sg-metrics')).to_contain_text('EVM')
    page.locator('[data-stage="0"]').click()
    page.locator('[name=modulation]').select_option('2')
    page.locator('[data-stage="2"]').click()
    page.locator('[name=channel]').select_option('rayleigh')
    page.locator('[name=snr]').fill('10')
    page.locator('[name=snr]').press('Tab')
    page.locator('[data-stage="3"]').click()
    page.locator('[name=estimator]').select_option('coherent')
    page.locator('button:visible').filter(has_text='Run OFDM').first.click()
    expect(page.locator('.sg-details')).to_contain_text('Known simulated channel and timing')
    expect(page.locator('.sg-alert')).to_be_hidden()
    clipped = page.evaluate('''async (base) => {
        const {draw} = await import(base + 'studio/signal-plots.mjs');
        const canvas = document.createElement('canvas');
        Object.assign(canvas.style,{width:'280px',height:'260px',display:'block'});
        document.body.append(canvas);
        const context = canvas.getContext('2d');
        const entries = [];
        const original = context.fillText.bind(context);
        context.fillText = function(text,x,y) {
            if (this.textAlign === 'right' && /^-/.test(text))
                entries.push({text,left:x-this.measureText(text).width});
            original(text,x,y);
        };
        draw(canvas,'constellation',{config:{},constellation:[[1.228,0.1]],reference:[[-1.228,0.1]]},null,{});
        canvas.style.width = '390px';
        const peak = 1.3134 / 1.07;
        draw(canvas,'constellation',{config:{},constellation:[[peak,0.1]],reference:[[-peak,0.1]]},null,{});
        canvas.remove();
        return entries;
    }''',base)
    assert any(entry['text'] == '-0.6567' for entry in clipped),clipped
    assert clipped and all(entry['left'] >= 0 for entry in clipped),clipped

    page.reload()
    page.locator('[data-stage="3"]').click()
    expect(page.locator('[name=estimator]')).to_have_value('coherent')
    page.locator('[data-stage="2"]').click()
    page.locator('[name=cfo]').fill('1')
    page.locator('[name=cfo]').press('Tab')
    page.locator('button:visible').filter(has_text='Run OFDM').first.click()
    expect(page.locator('.sg-alert')).to_contain_text('static flat simulated channel')

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', choices=['chromium','firefox'],default='chromium')
    parser.add_argument('--executable')
    args=parser.parse_args()
    with static_server() as base, sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        for width in (1440,390):
            with browser.new_context(viewport={'width':width,'height':920}) as ctx:
                run(ctx.new_page(),base)
        browser.close()
        print('Studio coherent receiver passed')
