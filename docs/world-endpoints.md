# Radio endpoints

`fluxbench.endpoints.open_radio` provides a single-channel interface for virtual
USRP and LibreSDR radios and physical radios using UHD or SoapySDR. Configure frequency in
Hz, sample rate in samples per second, and gain in dB. `send(iq)` accepts
one-dimensional complex baseband samples and returns the number of samples
accepted. `receive(count)` returns a one-dimensional complex NumPy array.

## Virtual USRP

```python
import numpy as np
from fluxbench import World
from fluxbench.endpoints import open_radio

world = World(seed=42)
tx = open_radio("virtual://usrp/b210", world=world, name="tx")
rx = open_radio("virtual://usrp/b210", world=world, name="rx")
for radio in (tx, rx):
    radio.configure(frequency=915e6, sample_rate=2e6, gain=0)

world.connect(tx, rx)
tx.send(np.full(1024, 0.01, dtype=np.complex64))
samples = rx.receive(1024)
```

The virtual URI returns the World radio itself. World controls virtual time,
channel effects, and interactions between radios. For a LibreSDR front end,
use `virtual://libresdr/b210-mini` or `virtual://libresdr/b220-mini`.
The [LibreSDR example](world-devices.md#libresdr-mini) shows how to combine
two streams per side and when to select the extended tuning profile.

## UHD and SoapySDR

Pass native driver arguments after the scheme, for example
`uhd://type=b200,serial=ABC123` or `soapy://driver=uhd,serial=ABC123`.
An empty address uses the driver's default device selection. You can also use
`device=` to pass an existing UHD MultiUSRP or SoapySDR Device. Driver bindings
load when you open a physical endpoint.

```python
from fluxbench.endpoints import open_radio

radio = open_radio("uhd://type=b200,serial=ABC123", channel=0, timeout=5.0)
radio.configure(frequency=915e6, sample_rate=2e6, gain=20)
samples = radio.receive(1024)
```

Hardware endpoints apply settings to RX by default. Opening with
`allow_tx=True` applies subsequent configuration to both RX and TX and enables
`send(iq)` for finite TX bursts. A hardware receive or send call can raise
an exception on a driver error, discontinuity, or timeout. A TX error may
occur after part of the burst has already been accepted.

## Workbench RF projects as channels

Use an exported Workbench RF project as a World connection. The project path
or mapping and part IDs work the same way as in `run_rf_iq_project`.

```python
from fluxbench.endpoints import WorkbenchChannel

channel = WorkbenchChannel(
    "dist/examples/free-space-link.fluxbench.json",
    tx_id="tx", rx_id="rx", noise=False,
)
world.connect(tx, rx, channel=channel)
```

Use the channel when creating the connection. Each nonempty block runs
through the local RF I/Q bridge, which requires Node.js 22 or later. Set
`repo_root=` if the bridge cannot locate the FluxBench runtime. The channel
returns the same number of samples and derives its noise seed from the
World random generator. By default a mean squared magnitude of 1 represents
0 dBm, which gives silent blocks a defined scale. Pass `unit_power_dbm=` to
choose a different scale. Optional delay and carrier offset restart at the
start of each block.

## Local C++ modem adapter (experimental, no UHD/SoapySDR)

A trusted C++17 modem can use a synchronous, binary stdio connection to the
actual RF World scheduler without compiling source through the old UHD
source runner. Linux execution was checked using G++ and a
[separate CMake-built modem](foundation-clients.md). Windows and macOS
remain unverified. Windows callers
would need explicitly binary-mode standard streams to prevent text translation;
that setup is not tested or claimed supported. No network listener, discovery, real radio, or process
execution is built into the bridge. The caller opens the two pipes, starts
their own trusted executable, and owns its timeouts. Do not feed untrusted
executables or arbitrary code into this example.

From a source checkout, install the Python World extra and build the known
fixture:

```sh
python -m pip install './python[world]'
cmake -S native/world -B build/world
cmake --build build/world
```

If CMake is unavailable, the header has no dependency beyond a C++17 compiler:

```sh
c++ -std=c++17 -O2 native/world/modem_fixture.cpp -o world_fixture
```

Run the repository-owned fixture with a fresh single-link World (adjust the
executable path to the command above):

```python
import subprocess
from fluxbench import World
from fluxbench.world_pipe import serve

world = World(seed=2026, trace_samples=0)
tx = world.add_radio(name="tx", sample_rate=1e6)
rx = world.add_radio(name="rx", sample_rate=1e6)
world.connect(tx, rx)

with subprocess.Popen(
    ["./build/world/fluxbench_world_fixture"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
) as modem:
    print(serve(world, tx, rx, modem.stdout, modem.stdin))
    if modem.wait(timeout=5):
        raise RuntimeError("Modem fixture failed")
```

In your own C++ executable include `native/world/client.hpp` (or consume the
CMake `fluxbench_world` interface target). Connect the client to its
binary input/output streams:

```cpp
#include "client.hpp"
#include <iostream>

fluxbench::WorldClient client(std::cin, std::cout);
// send(vector<complex<float>>) accepts all samples or returns zero.
// receive(count) returns at most count samples; zero means no data.
// Retain a blocked TX frame, drain RX and resend it unchanged.
// Invoke stop() after draining RX; false means there are pending samples.
```

The samples are interleaved little-endian CF32, no quantization beyond the
transport's float32 representation and selected World radio model. The
protocol `FBW1` uses explicit bounded frames (16,384 complex pairs maximum),
reply counts and a uint64 simulated RX sample index; the default unread
capacity is 65,536 pairs. A full buffer rejects a whole TX frame, without
advancing the simulated clock or dropping accepted samples. Receive consumes
only accepted data, possibly in smaller blocks, and advances the clock by
exactly that count at the configured equal physical sample rate. Unsent
samples and channel tails are not implicitly generated; send explicit zeros
if a delayed channel tail needs to be sampled. This release supports only one
directional equal-clock link in a fresh non-realtime World; no independent
clock negotiation, full-duplex devices, timestamp scheduling, external IPC
listener, UHD compatibility, or SoapySDR driver is implied. Invalid frames,
nonfinite samples, or early disconnect are errors; a successful session
requires an acknowledged STOP with all accepted samples drained. The
application must enforce an external timeout if the peer stalls. The client
checks stream flush success before waiting for a response.

The repository regression compiles the fixed benign C++ fixture and runs
two independent 1,000,000-pair transfers through RF World at simulated
1 MS/s. It checks every returned sample and an independently generated
source SHA-256, deliberately fills the bounded queue and verifies exact
simulated time. Another test uses a known two-sample channel delay and
half-amplitude response, including explicit tail samples. These are software
checks, not a radio measurement.

```sh
PYTHONPATH=python python -m unittest discover -s tests/python -p test_world_pipe.py
```
