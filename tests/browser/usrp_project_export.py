"""Opt-in acceptance: exported Workbench circuits through independent native UHD clients."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from blink_bench import REPO, static_server
from usrp_workbench import filter_field


def export_project(page, path):
    page.locator('#projectMenu').click()
    with page.expect_download() as downloaded:
        page.locator('#exportProject').click()
    downloaded.value.save_as(path)
    page.locator('#dismissProject').click()


def export_filter_variants(executable, narrow, wide):
    with static_server() as url, sync_playwright() as pw:
        flags = ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader']
        with pw.chromium.launch(executable_path=executable, args=flags) as browser:
            page = browser.new_page(viewport={'width': 1440, 'height': 1000})
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(url)
            page.locator('#projectMenu').click()
            page.locator('#loadIqProbeExample').click()
            expect(page.locator('#projectTitle')).to_have_text('RF Spectrum Probe')
            export_project(page, narrow)
            field = filter_field(page, False)
            expect(field).to_have_value('0.16')
            field.fill('0.60')
            field.press('Tab')
            page.locator('#inspector .close').click()
            export_project(page, wide)
            assert not errors, errors


def run_pair(runtime, project):
    result = subprocess.run(
        [sys.executable, 'native/usrp/run.py', '--runtime', str(runtime), 'run-pair',
         '--tx-source', 'native/usrp/project_tx_example.cpp',
         '--rx-source', 'native/usrp/project_rx_example.cpp',
         '--project', str(project), '--tx-id', 'tx'],
        cwd=REPO, capture_output=True, text=True, timeout=90,
    )
    assert result.returncode == 0, (project.name, result.stdout, result.stderr)
    report = json.loads(result.stdout)
    assert report['streamMode'] == 'workbench-pair', report
    assert (report['txPairs'], report['rxPairs']) == (1937, 1937), report
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--executable', help='Chromium binary; defaults to Playwright Chromium')
    parser.add_argument('--runtime', type=Path, default=os.environ.get('FLUXBENCH_UHD_RUNTIME'),
                        help='Prepared pinned runtime (defaults to FLUXBENCH_UHD_RUNTIME)')
    args = parser.parse_args()
    if args.runtime is None:
        parser.error('Set FLUXBENCH_UHD_RUNTIME or pass --runtime.')
    runtime = args.runtime.resolve()
    with TemporaryDirectory(prefix='fluxbench-usrp-export-') as directory:
        narrow, wide = (Path(directory) / f'{name}.fluxbench.json' for name in ('narrow', 'wide'))
        export_filter_variants(args.executable, narrow, wide)

        # Compare parsed exports but pass the actual, unchanged download bytes to native UHD.
        original, edited = (json.loads(path.read_text(encoding='utf-8')) for path in (narrow, wide))
        old_filter, new_filter = (
            next(part for part in project['parts'] if part['id'] == 'bpf')['props']
            for project in (original, edited)
        )
        assert (old_filter['passbandMHz'], new_filter['passbandMHz']) == (0.16, 0.60)
        old_filter['passbandMHz'] = new_filter['passbandMHz']
        assert original == edited, 'Filter edit changed other exported project data'

        a, b = run_pair(runtime, narrow), run_pair(runtime, wide)
        assert a['txSha256'] == b['txSha256'], (a, b)
        assert a['rxSha256'] != b['rxSha256'], (a, b)
        # Exact wide RX reference from the native project-pair acceptance fixture.
        assert b['rxSha256'] == '2b44fdcc7629ddf45852933a801b2a1d25d8d9d2c92d126dd1c5fd251e27a22e', b
        print(f"PASS GUI exports: {a['rxPairs']} RX pairs, unchanged TX; "
              f"narrow {a['rxSha256']}, wide {b['rxSha256']}")


if __name__ == '__main__':
    main()
