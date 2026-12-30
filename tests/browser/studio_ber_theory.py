"""Actual Studio sweep, energy conversion, zero markers and theory CSV."""
import argparse,csv,math
from pathlib import Path
from blink_bench import static_server
from playwright.sync_api import expect,sync_playwright

def run(page,base):
    page.goto(base+'studio.html#signal')
    expect(page.locator('.sg-metrics')).to_contain_text('EVM')
    page.locator('[data-stage="0"]').click()
    page.locator('[name=modulation]').select_option('4')
    page.locator('[data-stage="3"]').click()
    page.locator('[name=estimator]').select_option('coherent')
    page.locator('details').filter(has=page.locator('summary',has_text='SNR sweep')).locator('summary').first.click()
    fields=page.locator('.sg-range input')
    for slot,value in enumerate(('0','20','10')):
        fields.nth(slot).fill(value)
    page.locator('.sg-ber-unit').select_option('snr')
    assert abs(float(fields.nth(0).input_value()) - 10*math.log10(204/256))<1e-8
    page.locator('.sg-ber-unit').select_option('ebn0')
    assert abs(float(fields.nth(0).input_value()) + 10*math.log10(2))<1e-8
    page.locator('.sg-sweep').click()
    slot=page.locator('.sg-chart').nth(1)
    expect(slot.locator('select').first).to_have_value('sweep')
    expect(slot.locator('.sg-caption')).to_contain_text('Log BER')
    expect(slot.locator('.sg-caption')).to_contain_text('AWGN theory')
    expect(slot.locator('.sg-caption')).to_contain_text('zero errors')
    with page.expect_download() as downloaded:
        slot.locator('.sg-csv').click()
    assert downloaded.value.suggested_filename=='ofdm-sweep.v2.csv'
    rows=list(csv.DictReader(Path(downloaded.value.path()).read_text().splitlines()))
    assert len(rows)==3
    assert abs(float(rows[0]['esN0Db']))<1e-8
    assert abs(float(rows[0]['ebN0Db'])+10*math.log10(2))<1e-8
    assert abs(float(rows[0]['theoryBer'])-.1586552539)<1e-7
    assert float(rows[-1]['observedBer'])==0 and float(rows[-1]['zeroErrorUpper95'])>0
    assert all(not row['estimatedAwgnPenaltyDb'] for row in rows)
    invalid = page.evaluate('''async (base)=>{
      const {draw} = await import(base+'studio/signal-plots.mjs');
      const {defaults}=await import(base+'studio/ofdm.mjs');
      const canvas=document.createElement('canvas');
      Object.assign(canvas.style,{width:'280px',height:'260px',display:'block'});
      document.body.append(canvas);
      const ctx=canvas.getContext('2d'), invalid=[];
      for(const name of ['moveTo','lineTo','fillText','fillRect','strokeRect','rect']){
        const original=ctx[name].bind(ctx);
        ctx[name]=function(...args){
          if(args.some(v=>typeof v==='number'&&!Number.isFinite(v)) ||
            name==='fillText' && /^0(?:\\.0+)?e[+-]?0$/.test(args[0])) invalid.push({name,args});
          return original(...args);
        };
      }
      draw(canvas,'sweep',{config:{...defaults,modulation:4,estimator:'coherent',channel:'awgn'},path:{kind:'baseband'},
        sweep:[{snr:31.7006,ber:0,errors:0,bits:1000},{snr:180,ber:0,errors:0,bits:1000}]},null,{});
      canvas.remove();
      return invalid;
    }''',base)
    assert not invalid,invalid
    # A user-visible delta only for positive measured BER in normal receiver.
    page.locator('[data-stage="3"]').click()
    page.locator('[name=estimator]').select_option('preamble')
    page.locator('.sg-sweep').click()
    expect(slot.locator('.sg-caption')).to_contain_text('Log BER')
    page.wait_for_function("() => document.querySelector('.signal-lab').getAttribute('aria-busy')==='false'")
    with page.expect_download() as downloaded:
        slot.locator('.sg-csv').click()
    rows=list(csv.DictReader(Path(downloaded.value.path()).read_text().splitlines()))
    assert rows[0]['estimatedAwgnPenaltyDb']!=''
    assert not rows[-1]['estimatedAwgnPenaltyDb']

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',choices=['chromium','firefox'],default='chromium');parser.add_argument('--executable')
    args=parser.parse_args()
    with static_server() as base,sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        for width in (1440,390):
            with browser.new_context(viewport={'width':width,'height':920},accept_downloads=True) as ctx:
                run(ctx.new_page(),base)
        browser.close()
        print('BER theory sweep passed')
