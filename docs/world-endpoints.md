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
