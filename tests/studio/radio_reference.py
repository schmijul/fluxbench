"""Optional NR SS/PBCH grid and waveform reference check with py3gpp 0.6.0."""

import importlib.resources
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

# py3gpp 0.6 imports files() and as_file() from the backport even on
# Python 3.9+. Limit the stdlib alias to that import in minimal environments.
if importlib.util.find_spec("importlib_resources") is None:
    sys.modules["importlib_resources"] = importlib.resources
    try:
        import py3gpp as nr
    finally:
        del sys.modules["importlib_resources"]
else:
    import py3gpp as nr


ROOT = Path(__file__).resolve().parents[2]


def reference(pci, index, sfn, second_half):
    transport = np.zeros(24, int)
    transport[1:7] = [int(x) for x in f'{sfn:010b}'[:6]]
    coded = nr.nrBCH(transport, sfn, int(second_half), 8, 0, pci)
    grid = np.zeros(4 * 240, complex)
    grid[nr.nrPSSIndices()] = nr.nrPSS(pci)
    grid[nr.nrSSSIndices()] = nr.nrSSS(pci)
    grid[nr.nrPBCHIndices(pci)] = nr.nrPBCH(pci, index, coded)
    grid[nr.nrPBCHDMRSIndices(pci)] = nr.nrPBCHDMRS(pci, index)
    bins = np.pad(grid.reshape(4, 240), ((0, 0), (8, 8)))
    time = np.fft.ifft(np.fft.ifftshift(bins, axes=1), axis=1)
    return np.hstack((time[:, -18:], time)).flatten().astype('<c8')


def run():
    program = """
        import {nrTx, nrRx} from './dist/studio/radio-nr.mjs';
        import {readFileSync} from 'node:fs';
        const frames=JSON.parse(readFileSync(0,'utf-8'));
        const results=frames.map(({config, samples})=>{
            const {pci,index,sfn,secondHalf,valid}=nrRx(Float32Array.from(samples));
            return {metadata:{pci,index,sfn,secondHalf,valid},tx:Array.from(nrTx(config).samples)};
        });
        console.log(JSON.stringify(results));
    """
    frames = []
    for index, pci in enumerate([0, 1, 2, 3, 322, 503, 720, 1007]):
        sfn = (1023 - 79 * index) % 1024
        second_half = index % 2 == 0
        config = dict(pci=pci, index=index, sfn=sfn, secondHalf=second_half)
        samples = reference(pci, index, sfn, second_half)
        frames.append(dict(config=config, samples=samples.view('<f4').tolist()))
    output = subprocess.run(
        ['node', '--input-type=module', '-e', program], cwd=ROOT, check=True,
        text=True, input=json.dumps(frames), capture_output=True,
    )
    results = json.loads(output.stdout)
    np.testing.assert_equal(len(results), len(frames))
    for result, frame in zip(results, frames):
        np.testing.assert_equal(result['metadata'], {**frame['config'], 'valid': True})
        np.testing.assert_allclose(result['tx'], frame['samples'], rtol=0, atol=1e-7)
    print(f'{len(frames)} independent SS/PBCH waveforms matched and decoded')


if __name__ == '__main__':
    run()
