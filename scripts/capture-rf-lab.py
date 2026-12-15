"""Record the virtual RF workbench with Chromium, Playwright, Pillow and FFmpeg."""
import argparse
from io import BytesIO
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / 'tests/browser'))
from blink_bench import static_server

WIDTH, HEIGHT, FPS = 1360, 900, 12


class Recording:
    def __init__(self, page, directory):
        self.page = page
        self.directory = directory
        self.index = 0
        self.pointer = (18, 138)
        self.title = ''
        self.caption = ''
        self.heading = ImageFont.truetype('DejaVuSans-Bold.ttf', 20)
        self.body = ImageFont.truetype('DejaVuSans.ttf', 17)

    def shot(self, seconds=1 / FPS):
        screen = Image.open(BytesIO(self.page.screenshot(type='jpeg', quality=92, timeout=5000))).convert('RGB')
        frame = Image.new('RGB', (WIDTH, HEIGHT + 70), '#1b1630')
        frame.paste(screen)
        draw = ImageDraw.Draw(frame)
        draw.rectangle((0, HEIGHT, WIDTH, HEIGHT + 3), fill='#8a6bf1')
        draw.text((24, HEIGHT + 10), self.title, font=self.heading, fill='white')
        draw.text((24, HEIGHT + 39), self.caption, font=self.body, fill='#ded7fa')
        x, y = self.pointer
        cursor = [(x, y), (x, y + 24), (x + 6, y + 18), (x + 10, y + 26),
                  (x + 14, y + 24), (x + 10, y + 16), (x + 20, y + 16)]
        draw.polygon(cursor, fill='#2a1c50', outline='white', width=2)
        first = self.directory / f'{self.index:05d}.png'
        frame.save(first, compress_level=1)
        self.index += 1
        for _ in range(round(seconds * FPS) - 1):
            (self.directory / f'{self.index:05d}.png').hardlink_to(first)
            self.index += 1

    def move(self, target, steps=7):
        x, y = self.pointer
        for step in range(1, steps + 1):
            t = step / steps
            self.pointer = (round(x + (target[0] - x) * t), round(y + (target[1] - y) * t))
            self.page.mouse.move(*self.pointer)
            self.shot()

    def center(self, selector):
        target = self.page.locator(selector)
        target.scroll_into_view_if_needed()
        box = target.bounding_box()
        return (round(box['x'] + box['width'] / 2), round(box['y'] + box['height'] / 2))

    def click(self, selector):
        self.move(self.center(selector))
        self.page.locator(selector).click()

    def drag(self, selector, target):
        self.move(self.center(selector))
        self.page.mouse.down()
        self.move(target, steps=15)
        self.page.mouse.move(*target)
        self.page.mouse.up()

    def chapter(self, title, caption):
        self.title, self.caption = title, caption


def capture(page, recording, url):
    page.goto(url)
    expect(page.locator('#projectTitle')).to_have_text('Untitled bench')
    recording.chapter('Build a virtual RF link', 'Start with an empty Fluxbench Workbench.')
    recording.shot(2.5)
    page.locator('#dismissBlankGuide').click()
    recording.chapter('Place two radios', 'Find the USRP B200mini in Components and drag two onto the bench.')
    recording.click('#libraryToggle')
    recording.click('[aria-label="Search components"]')
    page.keyboard.type('USRP', delay=100)
    recording.shot(1)
    radio = '[aria-label="Add USRP B200mini"]'
    for number, x in enumerate((430, 980), 1):
        if number == 2:
            recording.click("#libraryToggle")
        recording.drag(radio, (x, 405))
        expect(page.locator('#count')).to_have_text(f'{number} components')
        recording.shot(1.3)
    page.keyboard.press('Escape')
    recording.chapter('Connect TX to RX', 'Select Connect cable, then click TX on the first radio and RX on the second.')
    recording.click('[data-tool="wire"]')
    # Pin positions for the fixed viewport and the two drop locations above.
    for point in ((582, 355), (829, 355)):
        recording.move(point)
        recording.shot(.5)
        page.mouse.click(*recording.pointer)
        recording.shot(.7)
    expect(page.locator('#linkcount')).to_have_text('1')
    recording.shot(2)
    recording.chapter('Create an OFDM packet', 'Open I/Q source and enter the payload Hello FluxBench.')
    recording.click('#iqSourceSettings summary')
    recording.click('#iqMessage')
    page.keyboard.press('Control+a')
    for character in 'Hello FluxBench':
        page.keyboard.type(character)
        recording.shot(1 / FPS)
    recording.shot(1.8)
    recording.click('#iqMessageApply')
    recording.shot(2)
    page.locator('#iqSourceSettings summary').click()
    recording.chapter('Transmit the packet', 'Start the sampled RF simulation and probe the cable at the receive side.')
    recording.click('#iqStart')
    expect(page.locator('#iqStatus')).to_contain_text('Running')
    recording.shot(.5)
    page.locator('[data-tool="select"]').click()
    # The cable crosses the gap between the radios. Read its drawn edge there.
    canvas = page.locator('#canvas')
    point = canvas.evaluate('''canvas => {
      const rect = canvas.getBoundingClientRect();
      const x = 756, pixels = canvas.getContext('2d').getImageData(x, 0, 1, canvas.height).data;
      for (let y = 0; y < canvas.height; y++) {
        const [r, g, b] = pixels.subarray(4 * y, 4 * y + 3);
        if (Math.abs(r - 154) + Math.abs(g - 117) + Math.abs(b - 221) < 30)
          return [rect.left + x, rect.top + y];
      }
      throw Error('Could not locate RF cable in the gap between the radios');
    }''')
    recording.move(point)
    page.mouse.click(*recording.pointer)
    expect(page.locator('#iqChart')).to_be_visible()
    expect(page.locator('#iqPacketResult')).to_contain_text('Decoded at virtual RX: Hello FluxBench')
    page.locator('#iqProbe').scroll_into_view_if_needed()
    recording.shot(2.5)
    recording.chapter('Read the decoded payload', 'The virtual receiver decodes Hello FluxBench. Switch to Spectrum to inspect the signal.')
    recording.click('#iqSpectrum')
    expect(page.locator('#iqChart')).to_have_attribute('data-mode', 'spectrum')
    recording.shot(5)


def encode(directory):
    frames = str(directory / '%05d.png')
    mp4 = REPO / 'docs/videos/rf-lab-build.mp4'
    gif = REPO / 'docs/screenshots/rf-lab-build.gif'
    common = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-filter_complex_threads', '2']
    subprocess.run([*common, '-framerate', str(FPS), '-i', frames, '-vf', 'fps=24',
                    '-c:v', 'libx264', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags',
                    '+faststart', str(mp4)], check=True)
    subprocess.run([*common, '-i', str(mp4), '-filter_complex',
                    'fps=6,scale=850:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];'
                    '[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle',
                    '-loop', '0', str(gif)], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--executable', default=shutil.which('chromium'))
    args = parser.parse_args()
    with TemporaryDirectory(prefix='fluxbench-video-') as temporary:
        directory = Path(temporary)
        with static_server() as url, sync_playwright() as pw:
            with pw.chromium.launch(executable_path=args.executable) as browser:
                page = browser.new_page(viewport={'width': WIDTH, 'height': HEIGHT})
                capture(page, Recording(page, directory), url)
        encode(directory)


if __name__ == '__main__':
    main()
