# Stock UHD on a virtual device (local)

Run official Ettus **`tx_samples_from_file`** and **`rx_samples_to_file`** against one
explicit, offline SC16 endpoint. The executables and libuhd are unmodified Debian
UHD 4.8.0.0 binaries. UHD uses the packaged reverse Soapy bridge; the small
FluxBench Soapy driver terminates streams in private per-run files.

This proves stock host-program compatibility for **one** virtual device and
experiment. It does not emulate B200mini firmware, FPGA internals, USB,
PPS, timed tuning, live streaming, arbitrary UHD apps, or over-the-air behavior.

## Reproduce

On Debian 13 (trixie) amd64 with Python 3.11+, Node.js 22+, g++ 14, curl, dpkg-deb,
util-linux, Bubblewrap, the Debian host runtime libraries and permitted
unprivileged Linux user/network namespaces:

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" prepare
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" status
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" run
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" timing-check
```

The runtime directory must not exist and its parent must exist. Prepare fetches the
locked `.deb` files from Debian (with a Debian Snapshot fallback), verifies every
SHA-256 before extraction and builds the local driver and a fixed timing client.
The client uses the locked UHD and Boost headers. It installs no system packages.
An earlier runtime uses a different checksum manifest; prepare this version in a
new directory and select that path in the local runner. The Debian host libs used for this run were Boost filesystem, program
options and thread 1.83, libusb 1.0, libpython 3.13, glibc and libstdc++.
Alternatively, put the exact packages in a local directory and pass
`prepare --package-cache /path/to/locked-debs`. Only **prepare** can download
software. **status**, **run**, and **timing-check** never contact the Internet.

Status fails closed when the pinned binaries, required loader libraries or
isolation are missing. Run creates a new private directory, makes a new network
namespace with no host interfaces, and uses Bubblewrap with a fresh minimal
`/dev`, no USB bus, no host sysfs and no host home/socket mounts. The application
is never started when that isolation probe fails. No sudo, device mapping, fallback
radio lookup, arbitrary executable, custom UHD arguments, or code uploads are
supported. The only configured device is `type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1`.
Run takes fixed finite input, bounded process time, and cleans temporary data.

## What is measured

The fixture is 2,048 little-endian SC16 pairs at 1 MS/s. Stock TX must emit the
exact original SC16 bytes through the bridge. Stock RX must first read exactly
those bytes (bit-exact bypass). Next FluxBench's existing 80 kHz RF replay FIR
filters the captured bytes and the same stock RX reads the filtered file. For
this fixed fixture the 20 kHz tone drops 0.028 dB and the 220 kHz tone 61.630 dB.
These are simulated relative levels; 915 MHz is an identifying carrier field, not
a physical tuned oscillator. The fixed FIR is deliberately separate from any
currently edited Workbench graph.

Each action prints one JSON record. With `available: true`, run additionally
returns base64 `capture` (pre-filter) and `filteredCapture` (actual stock RX
output), their SHA-256 hashes, bypass equality and the two modeled losses.
Exit 2 returns `available: false`; never display a successful emulation in response.
A Workbench wrapper should expose only the existing **status** and **run** operations on loopback, hold one run
per local service, use a 45-second parent timeout, reject caller-supplied paths or
arguments and never serve the prepared runtime or captured files directly.

```sh
# Software-only checks; real tests report optional skips without a runtime.
python3 -m unittest discover -s tests/usrp -v

# Real distro TX/RX and negative wrong-serial test, no optional skips.
FLUXBENCH_UHD_RUNTIME="$HOME/.cache/fluxbench-uhd-4.8" \
  python3 -m unittest discover -s tests/usrp -v
```

## Virtual-time compatibility test

`timing-check` runs a repository-owned, fixed client against genuine libuhd and
the isolated virtual endpoint. It uses standard `multi_usrp` and streamer APIs,
not direct Soapy calls. It checks setting and reading virtual time, future start,
sample-index-derived RX timestamps across a bounded burst, bit-exact I/Q, finite
end-of-burst, and timeout on further reads. Requests in the past surface as UHD
`ERROR_CODE_LATE_COMMAND` for RX and async `EVENT_CODE_TIME_ERROR` for TX.
Late TX consumes the host buffer but does not write samples or advance the clock.
The clock advances when samples are processed (1 µs per pair at 1 MS/s); the first
accepted future-time block jumps the clock to its requested start. This is
deterministic logical time, not wall-clock pacing, PPS, simultaneous TX/RX, or
evidence of physical timing parity. Fixture and isolated namespace are fresh
per invocation; arbitrary client code is not accepted. The **timing-check** action
is local CLI only and is not exposed by the Workbench.

## Provenance and distribution

The package lock was checked against the Debian archive-signed trixie
2026-11-21 release and SHA-256 for its amd64 main package index
`be3d7d96a040eda0505c1808cccc67f183bbc05dff0842c50f88e6c396557412`.
The exact package and binary hashes are in [pins.json](pins.json).
See [stock TX](https://github.com/EttusResearch/uhd/blob/v4.8.0.0/host/examples/tx_samples_from_file.cpp),
[stock RX](https://github.com/EttusResearch/uhd/blob/v4.8.0.0/host/examples/rx_samples_to_file.cpp),
and [Debian reverse bridge](https://packages.debian.org/trixie/uhd-soapysdr).
No upstream code, package archives, stock executable, or linked library binaries are
committed or redistributed here. Debian supplies the corresponding notices in
`sysroot/usr/share/doc/<package>/copyright`: UHD GPL-3-or-later, reverse bridge
predominantly GPL-3.0, SoapySDR BSL-1.0; consult the package notices for per-file
terms. The local driver source was written for FluxBench, built by the user against
SoapySDR. Review applicable licenses before packaging any third-party binaries.

## Use the capture in the local Workbench

From the repository root, start the loopback runner with the runtime you
prepared above. It is not enabled by default and is not included in the
static demo:

```sh
npm start -- --usrp-runtime /absolute/path/to/virtual-runtime
```

Open the printed local URL. Choose **Project → Load RF spectrum probe**, open
**I/Q source**, and choose **Run stock UHD TX/RX**. The first result is the
fixed offline stock TX/RX comparison. Then choose **Start I/Q** and tap a
cable. The Workbench uses the actual stock TX capture as its input; its
current simulated chain is separate from the stock RX verification's fixed
filter. The optional local command never accepts code, CLI flags or paths
from the browser. Closing the page cancels its request.

The real entry point can also be exercised with Playwright:

```sh
FLUXBENCH_USRP_RUNTIME=/absolute/path/to/virtual-runtime \
  python tests/browser/usrp_workbench.py --browser chromium
```
