"""Optional end-to-end RF comparison. Run with scikit-rf 2.3.0 installed."""

import json
from pathlib import Path
import subprocess

import numpy as np
from skrf import Frequency
from skrf.media import DefinedGammaZ0


def main():
    source = """
      import {sweepNetwork} from './dist/studio/network-core.mjs';
      console.log(JSON.stringify(sweepNetwork().map(({hz,s}) => [hz,...s.flat()])));
    """
    actual = np.asarray(json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", source], cwd=Path(__file__).resolve().parents[2],
        text=True, timeout=30
    )))
    freq = Frequency(1.2, 3.7, 401, unit="GHz")
    cable = DefinedGammaZ0(
        freq, z0_port=50, z0=60,
        gamma=0.7*np.log(10)/20 + 1j*2*np.pi*freq.f/299792458/.72
    )
    base = DefinedGammaZ0(freq, z0=50)
    expected = (
        cable.line(.042, unit="m") ** base.inductor(3.3e-9)
        ** base.shunt_capacitor(1.28e-12) ** base.inductor(3.3e-9)
    )
    components = expected.s.transpose(0, 2, 1).copy().reshape(401, 4).view(np.float64)
    np.testing.assert_allclose(actual[:, 0], freq.f, atol=.00001, rtol=0)
    np.testing.assert_allclose(actual[:, 1:], components, atol=1e-10, rtol=0)
    print("401 frequencies, maximum absolute S component difference",
          np.max(np.abs(actual[:, 1:] - components)))


if __name__ == "__main__":
    main()
