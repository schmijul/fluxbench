"""Verify actual I/Q explorer original SigMF downloads without modifying bytes."""
import argparse
import json
import struct
from playwright.sync_api import sync_playwright,expect
from blink_bench import static_server,VIEWPORTS


def exercise(page,url):
    page.goto(url+"studio.html#stream")
    raw=struct.pack("<ff",.125,-.25)*16385
    meta=json.dumps({
        "global":{"core:datatype":"cf32_le","core:version":"1.2.0","core:sample_rate":1e6},
        "captures":[{"core:sample_start":0,"core:frequency":915e6,"fixture:gain":12}],
        "annotations":[{"core:sample_start":500,"core:sample_count":40,"fixture:label":"unchanged"}],
    },indent=4).encode()
    page.locator("select[name=input]").select_option("capture")
    with page.expect_file_chooser() as picker:
        page.locator('[data-id="choose"]').click()
    picker.value.set_files([
        {"name":"fixture.sigmf-data","mimeType":"application/octet-stream","buffer":raw},
        {"name":"fixture.sigmf-meta","mimeType":"application/json","buffer":meta},
    ])
    page.get_by_text("Export probe history",exact=True).click()
    for id,name,content in [("originalData","fixture.sigmf-data",raw),("originalMeta","fixture.sigmf-meta",meta)]:
        button = page.locator('[data-id="'+id+'"]')
        expect(button).to_be_visible()
        with page.expect_download() as downloaded:
            button.click()
        assert downloaded.value.suggested_filename==name
        assert downloaded.value.path().read_bytes()==content
    page.locator("select[name=input]").select_option("tone")
    expect(page.locator('[data-id="originalExports"]')).to_be_hidden()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--browser",choices=("chromium","firefox"),required=True)
    parser.add_argument("--executable")
    args=parser.parse_args()
    with static_server() as url,sync_playwright() as pw:
        browser=getattr(pw,args.browser).launch(executable_path=args.executable)
        try:
            for viewport in VIEWPORTS:
                with browser.new_context(viewport=viewport,accept_downloads=True) as context:
                    page=context.new_page()
                    errors=[]
                    page.on("pageerror",lambda e: errors.append(str(e)))
                    exercise(page,url)
                    assert not errors,errors
                    print(args.browser,viewport,"original SigMF pair exact",flush=True)
        finally:
            browser.close()


if __name__=="__main__":
    main()
