"""Optional mixed-impedance multiport cross-check with scikit-rf 2.3.0."""

import json
from pathlib import Path
import subprocess

import numpy as np
from skrf import Frequency, Network
from skrf.network import connect, innerconnect


def touchstone(device):
    lines = [f"# Hz S RI R {device.z0[0, 0].real}"]
    for hz, matrix in zip(device.f, device.s):
        row = " ".join(f"{z.real} {z.imag}" for z in matrix.flat)
        lines.append(f"{hz} {row}")
    return {"name": f"test.s{device.nports}p", "data": "\n".join(lines)}


def main():
    freq = Frequency(1, 2, 101, unit="GHz")
    rng = np.random.default_rng(413)

    def random_network(size, z0):
        shape = (len(freq), size, size)
        s = 0.1 * (rng.normal(size=shape) + 1j * rng.normal(size=shape))
        return Network(frequency=freq, s=s, z0=z0)

    a = random_network(4, 50)
    b = random_network(3, 75)
    # A2-B1 and A3-B3 leave A1, A4, B2. Attach a complex load to A4.
    linked = innerconnect(connect(a, 1, b, 0), 1, 4)
    z = 90 - 30j
    load = Network(frequency=freq, s=np.full(len(freq), (z - 50) / (z + 50)), z0=50)
    reference = connect(linked, 1, load, 0)
    reference.renormalize(55)
    stage = {
        **touchstone(a),
        "type": "file",
        "devices": [touchstone(b)],
        "input": 1,
        "output": 6,
        "connections": [
            {"port": 2, "kind": "link", "target": 5},
            {"port": 3, "kind": "link", "target": 7},
            {"port": 4, "kind": "load", "resistance": 90, "reactance": -30},
        ],
    }
    source = """
      import {sweepNetwork} from './dist/studio/network-core.mjs';
      import {readFileSync} from 'node:fs';
      const stage=JSON.parse(readFileSync(0,'utf8'));
      const cfg={z0:55, stages:[stage], start:1000,stop:2000,count:101};
      console.log(JSON.stringify(sweepNetwork(cfg).map(({s})=>s.flat())));
    """
    actual = np.asarray(json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", source], cwd=Path(__file__).resolve().parents[2],
        text=True, input=json.dumps(stage), timeout=30
    )))
    expected = reference.s.transpose(0, 2, 1).copy().reshape(len(freq), 4).view(np.float64)
    np.testing.assert_allclose(actual, expected, atol=1e-10, rtol=0)
    print("101 mixed-reference multiport points, maximum absolute S component difference",
          np.max(np.abs(actual - expected)))


if __name__ == "__main__":
    main()
