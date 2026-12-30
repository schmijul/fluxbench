# Ubuntu installation

On Ubuntu, install Python and virtual environment support, then create an isolated environment from the repository root:

```sh
sudo apt update
sudo apt install python3 python3-venv
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -e './python[world]'
```

The `world` extra installs NumPy for RF World. The existing `arrays` extra also installs NumPy; a plain installation continues to leave it optional. To install a release wheel instead, use `python -m pip install './fluxbench_local-0.9.0.dev2-py3-none-any.whl[world]'` with the actual wheel filename.

Check the installation:

```sh
python - <<'PY'
import numpy as np
from fluxbench import World

w = World(seed=1)
tx = w.add_radio('ideal')
rx = w.add_radio('ideal')
w.connect(tx, rx)
tx.send(np.ones(4))
print(rx.receive(4))
PY
```

To run the [complete QPSK example](world.md), use `python examples/python/rf_world.py` from the checkout. The two HTML files in `rf-results/` run offline.

If a previous install is still active, check `python -c "import fluxbench as fb; print(fb.__version__, fb.__file__)"`. Use a fresh virtual environment to isolate the SDK from system packages. For a local wheel build, start from clean sources without a previous `python/build/` directory.

RF World runs locally in Python. Other Fluxbench features may require additional tools; see their respective documentation.

## Native HDL and firmware

Use a normal Linux account with Node.js 22 or later. For the local HDL
service install the additional packages and run the live probes.

```sh
sudo apt install bubblewrap util-linux g++ make perl verilator
CI=true node --test tests/foundation/sandbox.test.mjs tests/foundation/fir.test.mjs
```

Ubuntu 24.04 includes Verilator 5.020. The [foundation checks](masterplan-status.md)
also exercise the CI pin of 5.032. A working installation must let
`/usr/bin/bwrap` create user namespaces. If the launcher reports a permission
error, ask the host administrator to check the AppArmor audit log and the
profile for that executable. The disposable GitHub runner uses a dedicated
user namespace grant for the system launcher in
[scripts/ci-native.sh](../scripts/ci-native.sh). The host-wide restriction
remains enabled. FluxBench refuses native builds if the self-test fails.

The [Uno instructions](gpio-sil.md) describe the separate firmware toolchain.
