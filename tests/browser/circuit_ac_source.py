"""Verify AC source editing, independent gain, persistence and LC warning in Studio."""
import argparse
import csv
from smoke import workbench_server, DESKTOP, MOBILE
from playwright.sync_api import sync_playwright, expect

def run(page, base):
    loc = page.locator
    page.goto(base + '/studio.html#circuit')
    expect(loc('#status')).to_have_text('Analysis complete')
    authored = b'V1 supply 0 DC 12\nV2 input 0 DC 0 AC 1\nE1 out 0 input 0 20\nR1 out supply 1k'
    loc('#actions input[type=file]').set_input_files({'name':'amp.cir','mimeType':'text/plain','buffer':authored})
    loc('[data-mode]').select_option('ac')
    loc('[data-probe]').select_option('out')
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-current]').select_option('V1')
    expect(loc('[data-ac]')).to_have_value('0')
    loc('[data-current]').select_option('V2')
    expect(loc('[data-ac]')).to_have_value('1')
    with page.expect_download() as downloaded:
        loc('[data-csv]').click()
    with open(downloaded.value.path()) as f:
        rows=list(csv.reader(f))
    assert len(rows)==182
    assert all(abs(float(row[1])-20)<1e-8 for row in rows[1:])
    loc('[data-ac]').fill('2')
    loc('[data-ac]').blur()
    expect(loc('#status')).to_have_text('Analysis complete')
    page.reload()
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-current]').select_option('V2')
    expect(loc('[data-ac]')).to_have_value('2')
    loc('[data-ac]').fill('0')
    loc('[data-ac]').blur()
    expect(loc('[data-result]')).to_contain_text('Select an AC source')
    loc('[data-example]').select_option('rlc')
    loc('[data-mode]').select_option('step')
    expect(loc('[data-engine]')).to_contain_text('Unsupported browser LC transient')
    # Simulate a legacy save: older single-source RC project had no AC field.
    loc('[data-example]').select_option('rc')
    expect(loc('#status')).to_have_text('Analysis complete')
    page.evaluate("""() => {
      const key='fluxbench.workspace.2', p=JSON.parse(localStorage.getItem(key));
      delete p.modules.circuit.acSourceVersion;
      for(const part of p.modules.circuit.parts) delete part.ac;
      localStorage.setItem(key,JSON.stringify(p));
    }""")
    page.reload()
    expect(loc('#status')).to_have_text('Analysis complete')
    loc('[data-current]').select_option('V1')
    expect(loc('[data-ac]')).to_have_value('1')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium','firefox'], default='chromium')
    parser.add_argument('--executable')
    args=parser.parse_args()
    with workbench_server() as base, sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        for viewport in (DESKTOP,MOBILE):
            with browser.new_context(viewport=viewport) as context:
                run(context.new_page(),base)
                print('AC source and LC warning passed:',viewport['width'])
        browser.close()
