"""Prove actual Verilator I/Q output appears on the selected Workbench cable."""
import argparse
import json
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from smoke import workbench_server, exact_button, SIM_TIMEOUT_MS

IN_COLOR = [34, 211, 238]
OUT_COLOR = [167, 139, 250]


def capture(page):
    exact_button(page, "Run HDL").click()
    expect(page.locator(".fpga-run-state")).to_have_text("Simulation complete", timeout=SIM_TIMEOUT_MS)


def close_probe(page):
    if page.locator("#measurementClear").is_visible():
        page.locator("#measurementClear").click()


def tap_wire(page, color, touch, needle):
    close_probe(page)
    # Strictly sample this wire's own rendered color. Looser matching can
    # confuse the default pink-violet output with connector/pin artwork.
    candidates = page.locator('#canvas').evaluate("""(canvas, color) => {
        const {width:w, height:h} = canvas;
        const rect=canvas.getBoundingClientRect();
        const p=canvas.getContext('2d').getImageData(0,0,w,h).data;
        const candidates=[];
        for(let y=8;y<h-8;y++) for(let x=8;x<w-8;x++){
            const i=(y*w+x)*4;
            const score=Math.abs(p[i]-color[0])+Math.abs(p[i+1]-color[1])+Math.abs(p[i+2]-color[2]);
            const px=rect.left+x*rect.width/w,py=rect.top+y*rect.height/h;
            if(score<28&&document.elementFromPoint(px,py)===canvas)candidates.push([px,py]);
        }
        if(!candidates.length) return [];
        return [.50,.25,.75,.10,.9,.03,.97].map(q=>candidates[Math.floor((candidates.length-1)*q)]);
    }""",color)
    assert candidates,"No pixels found for the physical cable stroke"
    scope=page.locator(".fpga-wire-probe")
    for x,y in candidates:
        close_probe(page)
        (page.touchscreen.tap if touch else page.mouse.click)(x,y)
        if scope.is_visible() and needle in scope.inner_text():
            return
    expect(scope).to_be_visible()
    expect(scope).to_contain_text(needle)


def exercise(page, url, touch):
    page.goto(url)
    exact_button(page, "FPGA Studio").click()
    exact_button(page, "Load FIR demo").click()
    expect(page.locator("#projectTitle")).to_have_text("FPGA FIR Filter")
    capture(page)
    exact_button(page, "Probe output in Workbench").click()
    expect(page.locator(".fpga-wire-probe")).to_contain_text("I 1802 · Q 0")
    expect(page.locator(".fpga-wire-probe svg")).to_be_visible()
    expect(page.locator("#measurementCurrent")).to_be_hidden()
    tap_wire(page, IN_COLOR, touch, "Captured HDL input")
    expect(page.locator(".fpga-wire-probe")).to_contain_text("I 28835 · Q 0")
    tap_wire(page, OUT_COLOR, touch, "Captured HDL output")
    expect(page.locator(".fpga-wire-probe")).to_contain_text("I 1802 · Q 0")

    exact_button(page, "FPGA Studio").click()
    page.locator(".fpga-iq-file").set_input_files({
        "name": "new-impulse.csv", "mimeType": "text/csv", "buffer": b"i,q\n16000,-8000\n0,0\n0,0\n0,0\n0,0\n",
    })
    expect(page.locator(".fpga-wiring")).to_contain_text("5 samples")
    page.locator("#viewBench").click()
    expect(page.locator(".fpga-wire-probe")).to_be_hidden()
    exact_button(page, "FPGA Studio").click()
    capture(page)
    exact_button(page, "Probe output in Workbench").click()
    expect(page.locator(".fpga-wire-probe")).to_contain_text("I 1000 · Q -500")
    tap_wire(page, IN_COLOR, touch, "Captured HDL input")
    expect(page.locator(".fpga-wire-probe")).to_contain_text("I 16000 · Q -8000")
    # Disconnected stimulus may simulate idle cycles, but cannot verify the FIR.
    fixture = json.loads((Path(__file__).resolve().parents[2] / "dist/examples/fir.fluxbench.json").read_text())
    fixture["wires"] = [wire for wire in fixture["wires"] if wire["to"][1] != "IQ_IN"]
    page.locator("#projectMenu").click()
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#projectFile").set_input_files({
        "name": "disconnected.fluxbench.json", "mimeType": "application/json",
        "buffer": json.dumps(fixture).encode(),
    })
    expect(page.locator("#projectDialog")).to_be_hidden()
    exact_button(page, "FPGA Studio").click()
    capture(page)
    expect(page.locator(".fpga-comparison.pending strong")).to_have_text("FIR reference not checked")
    expect(page.locator(".fpga-comparison")).to_contain_text("no input samples")
    return "Bundled and imported live captures matched; no stimulus is explicitly not checked."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--browser", choices=("chromium","firefox"), default="chromium")
    parser.add_argument("--executable")
    args = parser.parse_args()
    with workbench_server() as url, sync_playwright() as pw:
        browser = getattr(pw,args.browser).launch(executable_path=args.executable)
        for width,height,touch in [(1440,1000,False),(390,850,True)]:
            p = browser.new_page(viewport={"width":width,"height":height}, has_touch=touch, **({"is_mobile": touch} if args.browser=="chromium" else {}))
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            result = exercise(p,url,touch)
            assert p.evaluate("document.documentElement.scrollWidth") <= width
            assert not errors, errors
            print(f"PASS {width}x{height}: {result}", flush=True)
            p.close()
        browser.close()


if __name__ == "__main__":
    main()
