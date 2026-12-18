# UHD on a virtual device (local)

Run official Ettus **`tx_samples_from_file`** and **`rx_samples_to_file`** against one
explicit, offline SC16 endpoint. The executables and libuhd are unmodified Debian
UHD 4.8.0.0 binaries. UHD uses the packaged reverse Soapy bridge; the small
FluxBench Soapy driver terminates streams in private per-run files.

This proves stock host-program compatibility for **one** virtual device and
experiment. It does not emulate B200mini firmware, FPGA internals, USB,
PPS, timed tuning, general UHD app compatibility, or over-the-air behavior.
Separately, the local source runner below supports an opt-in in-memory TX/RX loopback.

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
software. **status**, **run**, **timing-check**, **run-source** and **run-pair** never contact the Internet.

Status fails closed when the pinned binaries, required loader libraries or
isolation are missing. The stock run creates a new private directory, makes a new network
namespace with no host interfaces, and uses Bubblewrap with a fresh minimal
`/dev`, no USB bus, no host sysfs and no host home/socket mounts. The application
is never started when that isolation probe fails. No sudo, device mapping, fallback
radio lookup, arbitrary executable, custom UHD arguments, or code uploads are
supported by these fixed commands. The only configured device is `type=soapy,driver=fluxbench,serial=FLUXBENCH-VIRTUAL-1`.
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
per invocation; this action does not accept a client. The **timing-check** action
is local CLI only and is not exposed by the Workbench.

## Run your own local UHD C++ client

Use `run-source` deliberately with **one trusted local C++17 source file**. This
is a host program linked to genuine Debian UHD 4.8, not firmware running on a
USRP. It receives the explicit virtual device arguments as `FLUXBENCH_UHD_ARGS`.
For example, save this as `check-virtual.cpp`:

```cpp
#include <cstdlib>
#include <iostream>
#include <uhd/usrp/multi_usrp.hpp>

int main() {
    const auto radio = uhd::usrp::multi_usrp::make(std::getenv("FLUXBENCH_UHD_ARGS"));
    std::cout << radio->get_mboard_name() << " / "
              << radio->get_rx_num_channels() << " RX channel\n";
}
```

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" \
  run-source --source ./check-virtual.cpp
```

Expected output in the JSON record: `FluxBench SC16 offline endpoint / 1 RX channel`.
The prepared schema 2 directory from **timing-check** can be reused. This action
does not require Node. No extra flags, headers from your project, build scripts,
prebuilt executables, CLI program arguments or device selections are accepted.
For streaming, the endpoint still supports SC16, 1 MS/s and finite bursts up to
2,048 pairs only. Virtual TX writes `tx-wire.sc16`; a custom client can explicitly
route it to `rx-wire.sc16` in its disposable work area, then request RX. It is not
an automatic RF channel or a live bridge to the Workbench. A successful process
exit proves only what your client checks, not complete UHD compatibility.

The action copies at most 64 KiB from one regular, non-symlink source file. Both
compile and execution occur in the same freshly created Linux filesystem, user,
PID, IPC and loopback-only network namespaces. No USB, sysfs, host home or project
tree, host sockets, or writable host directory is mounted; the copied source,
prepared runtime, system compiler tools, headers and libraries are read-only.
The client gets a fresh 8 MiB tmpfs, 2 MiB per file, 768 MiB per-process virtual
address space, 6 CPU seconds per process, 64 descriptors, no core files,
20 seconds total wall time and at most 8 KiB combined compiler/client output.
Afterward both binary and temporary files are discarded unless you explicitly
request the single TX capture below. Isolation failure,
build error, nonzero exit, or exceeded limit fails closed with exit 2. There is
no browser/API upload route or fallback to physical radios. Use only source
and a prepared runtime you trust; this is not a service for untrusted workloads,
a multi-tenant security boundary, or a substitute for OS patching.

### Import a TX capture into the Workbench

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" \
  run-source --source native/usrp/capture_example.cpp \
  --capture-out ./my-transmitter.sc16 --capture-samples 2048
```

This example sends two tones (20 kHz and 220 kHz) through the genuine libuhd
SC16 streamer to the offline virtual USRP. The export accepts only the fixed
TX capture from its disposable filesystem, with **exactly** the requested
1–2,048 complete little-endian signed 16-bit I/Q pairs at 1 MS/s. It returns
format, sample rate, pair count and SHA-256 in the JSON record. The destination
must be a new `.sc16` file in an existing directory. It is never mounted in
the sandbox and an existing path is never overwritten. There is no exported
file on failure. As with all developer-owned clients, this is a format and
length validation, not a way to authenticate what your code has generated.

In FluxBench, open **Project → Load RF spectrum probe**, then **I/Q source →
SC16 file** and choose the capture. Leave the sample rate at **1,000,000**,
start I/Q, tap the cable before the filter and switch to **Spectrum**. Then
tap the cable after the filter to compare. The Workbench imports sample bytes
only. It does not run C++ or automatically connect to your client.

Optional end-to-end browser check from the checkout root:

```sh
FLUXBENCH_USRP_RUNTIME=/absolute/path/to/virtual-runtime \
  python tests/browser/usrp_capture_import.py --browser chromium
```

### Feed an existing SC16 file to your own UHD receiver

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-4.8" \
  run-source --source native/usrp/receive_example.cpp \
  --rx-input ./my-transmitter.sc16
```

`--rx-input` accepts a regular, non-symlink `.sc16` file with 1–2,048 complete
little-endian signed 16-bit I/Q pairs. Supply a capture from the TX command above
or any manually generated file with the same format and sample rate (1 MS/s).
The runner copies it before starting the compiler and exposes only the snapshot,
read-only, as the virtual receiver input. It reports the snapshot format, rate,
pair count and SHA-256 under `rxInput`. It also sets `FLUXBENCH_RX_PAIRS` for the
host client to size its finite receive request. The example uses standard
`get_rx_stream`, `issue_stream_cmd` and `recv` calls through genuine libuhd and
checks the finite end-of-burst. This is offline file input on channel 0, not live
hardware, over-the-air receive or automatic Workbench-to-UHD streaming.

To use the actual filtered Workbench signal, tap the cable after the filter
and choose **Export capture → Download SC16**. This saves the current probe
window (not FFT bins), quantized to signed 16-bit I/Q without normalization.
Out-of-range samples are rejected rather than clipped. The raw file has no
header, so check the sample rate and sample range in the filename. For the
local UHD receiver, keep the source at **1,000,000 samples/s** and the probe
window at **2,048 pairs or fewer**. Pass the downloaded file to `--rx-input`
in place of `./my-transmitter.sc16`.

### Stream TX and RX in one local program

For the isolated in-memory loopback path, prepare a **new runtime directory**
with this checkout (the existing file-mode runtime is unchanged), then run:

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-live" prepare
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-live" \
  run-source --live-loopback --source native/usrp/live_loopback_example.cpp
```

This opt-in path uses one virtual device, with one SC16 channel per direction
at 1 MS/s. Start continuous RX, then send through the standard UHD TX streamer.
RX reads the same samples in order from a bounded 4,096-pair in-memory queue,
with timestamps from the virtual sample clock. An empty queue makes the
receiver wait; a full queue applies backpressure instead of silently replacing
samples. A device operation waits at most 100 ms at a time. Stop RX to discard
pending samples. The example verifies 6,400 exact pairs in 20 exchanges before
TX ends, contiguous sample timestamps, and a timeout after stopping RX.

This is unpaced logical time in **one locally selected trusted program**, not
two-process transport, a live Workbench connection or a radio model. It does
not implement timed TX/RX, finite RX commands, TX burst events, multiple
channels, RF propagation, or physical hardware. Keep file input, capture export
and the existing timing test in default offline mode.

### Connect two separately compiled local UHD programs

On the same supported Linux setup, use two explicitly selected trusted C++17
source files:

```sh
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-pair" prepare
python3 native/usrp/run.py --runtime "$HOME/.cache/fluxbench-uhd-pair" \
  run-pair --tx-source native/usrp/peer_tx_example.cpp \
  --rx-source native/usrp/peer_rx_example.cpp
```

The runner snapshots both sources, builds them against the same pinned UHD,
then runs one transmitter and one receiver. Both use the normal UHD API with
`FLUXBENCH_UHD_ARGS`. The two programs are separate processes in **one shared
local jail**, not mutually isolated tenants. A fixed launcher connects them
with an unnamed, one-way in-memory I/Q wire. There is no network listener,
device mapping, sample file, or host-writable bind. The same combined log and
wall-clock budget applies to the whole job. A build or process failure fails
the command; the runner stops the surviving peer if necessary.

This mode supports one channel at 1 MS/s, with immediate receive or a scheduled first
finite receive, and an optional scheduled first TX block on the sample clock.
The virtual wire carries SC16. In either isolated pair mode, TX and RX host
buffers can be SC16 or UHD `fc32` (use `stream_args_t("fc32", "sc16")`).
FluxBench scales each normalized I/Q value by 32768, rounds half away from zero,
and saturates to the SC16 range. Non-finite samples fail the run.
FC32 receive divides each signed SC16 value by 32768 exactly. The I/Q payload
remains SC16. RX timestamps advance by received sample count
plus any initial TX delay. On the direct wire, a finite scheduled receive can
start inside the signal. Earlier samples are skipped; the first returned
sample is the first one on the sample grid at or after the requested instant.
The receiver must check its own byte/time expectations. A fully accepted final
nonempty TX buffer marked `end_of_burst` can emit one local `EVENT_CODE_BURST_ACK`.
This reports TX completion, not receipt by RX. The direct wire does not emulate
transport timing, stop/restart sessions, clock synchronization, RF propagation,
or a connection to the Workbench. A successful process exit
means only that both selected programs exited successfully; the included RX
example independently checks 14,983 I/Q pairs, timestamps, and end-of-input
timeout. Like `run-source`, this is not a public runner for untrusted inputs.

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

## Use real UHD in the local Workbench

Start the optional loopback-only server with the version-matched prepared
runtime. This runner is not included in the static demo.

```sh
npm start -- --usrp-runtime /absolute/path/to/virtual-runtime
```

Open **Project → Load RF spectrum probe**, select an RF cable, then use
**I/Q source → Run stock UHD TX/RX**. The unchanged Ettus examples run on the
virtual stream, not a radio. The host processes each packet through the saved
Workbench wiring, while the browser observes those samples. A cable click changes
what is displayed, not what the receiver receives. It works with two virtual
USRPs, one unbranched path, 915 MHz, 1 MS/s SC16, and wired filters and amplifiers.
Change the circuit and run again; inactive or disconnected stages produce no
samples downstream.

Run accepts only the project and selected TX id, not arbitrary source, flags
or paths. The old offline comparison remains available through the native
`run` CLI, not a second local HTTP workflow. **Start I/Q** remains a separate
way to inspect a file or bundled sample without UHD.

Run the native HTTP/receiver checks and optional real browser acceptance:

```sh
export FLUXBENCH_UHD_RUNTIME=/absolute/path/to/virtual-runtime
python3 -m unittest discover -s tests/usrp -p test_stock_workbench.py -v
python3 tests/browser/usrp_workbench.py --browser chromium
```

## Run trusted local UHD source through a saved circuit

Start the local Workbench as shown above. Choose **Project → Load RF spectrum
probe**, then **Project → Export project**. Save the downloaded
`rf-spectrum-probe.fluxbench.json` in your FluxBench checkout, or change the file
path below. You don't need to click **Run stock UHD TX/RX** first.

From the checkout, using the same prepared runtime:

```sh
python3 native/usrp/run.py --runtime /path/to/virtual-runtime run-pair \
  --tx-source native/usrp/project_tx_example.cpp \
  --rx-source native/usrp/project_rx_example.cpp \
  --project ./rf-spectrum-probe.fluxbench.json --tx-id tx
```

With the unedited example and these programs, expect
`"streamMode":"workbench-pair"`, `"txPairs":1937` and `"rxPairs":1937`.
The counts show that samples reached the receiver; the receive digest identifies
the actual filtered capture. Use the same export with your own trusted source
files once the example works.

This opt-in path uses the same wired graph as the fixed Workbench examples.
Use two virtual USRPs, one unbranched path, and 915 MHz. The TX must send one
bounded run of 1–2,048 pairs. Both clients use ordinary UHD stream APIs
with the virtual device arguments in `FLUXBENCH_UHD_ARGS`.

**Check the returned frequency, not just whether tuning succeeded.** This
runner uses a fixed 915 MHz carrier in the saved project. With the pinned UHD
bridge, a normal `set_tx_freq(920e6)` or `set_rx_freq(920e6)` call can succeed
while `actual_rf_freq` and the corresponding getter still report 915 MHz.
This does not simulate detuning. A saved project with a different virtual TX
frequency is rejected before either client starts.

**To change gain, add an Amplifier to the Workbench path and export the project
again.** The virtual USRP exposes no UHD gain stages (`get_tx_gain_names()`
and `get_rx_gain_names()` are empty). UHD's `set_tx_gain()` and `set_rx_gain()`
can return successfully without changing the signal; readback stays at 0 dB.
The Workbench Amplifier changes the simulated path, not the radio's gain
setting.

The default sample rate is 1 MS/s. For your own local source files, add
`--sample-rate 2000000` to the `run-pair --project` command to use 2 MS/s.
That fixes the rate for both radios and the circuit for the whole run.
Configure both UHD clients at 2 MS/s (or read the configured rate from UHD);
a request for a different rate fails. Use that same rate when converting
timestamps to sample ticks. The RX example above assumes 1 MS/s in its
timestamp check. The result reports `sampleRate`. Stock UHD runs and runs
without `--project` remain at 1 MS/s; there is no resampling or rate change
during a run.
For verified receiver output, the RX program must write the raw little-endian
SC16 samples it actually receives to `/run/rx.sc16` inside the disposable sandbox
(create an empty file if no samples arrive). The summary compares that capture
byte-for-byte with the graph output and reports counts and SHA-256 digests.
The receiver may use immediate continuous receive or
`STREAM_MODE_NUM_SAMPS_AND_DONE` for exactly the expected output length.
A smaller capture does not pass verification; a larger request receives only
the samples the graph produced.

Each virtual radio has its own sample clock: set its origin with
`set_time_now` before streaming. A future timestamp on the first nonempty TX
block introduces a logical gap. Its duration is added to the receiver's own
clock origin, not copied as an absolute TX timestamp. For example, the pinned
Ettus `tx_waveforms` starts with a 100 ms delay; an RX clock initialized to
125 ms reports the first sample at 225 ms. The gap adds no I/Q pairs and does
not cause wall-clock waiting. Graph probes index the samples of the waveform
from its first sample. A late first transmit or a later timed block is rejected.

An isolated pair reports one local UHD burst-completion event when the last
nonempty buffer marked `end_of_burst` is fully accepted by virtual TX. The event
timestamp is the end of that accepted buffer on the TX sample clock. An open
circuit can still produce this event: it does not mean that RX received samples
or returned an acknowledgment. A zero-length end marker is not reported by the
pinned bridge as a device write and does not produce this event. Read the status
before another burst; this is not a queue of events or a repeated timed-burst
model.

A first finite or continuous receive can be scheduled with `stream_now=false` and a start
time on the RX clock, at or before the first signal sample. The receiver
reports the signal's actual first sample time, not the requested arm time.
For example, arming at 215 ms still reports 225 ms if that's when the signal
begins. A request earlier than the current RX clock reports a late command.
The default `--project` mode still verifies the entire capture and rejects
requests inside or after the signal. For local `run-pair --project` with
trusted sources, optionally pass `--rx-window START:COUNT` to verify one
finite timed receive against exactly that zero-based range of the connected
Workbench waveform. For example, `--rx-window 1101:512` expects 512 pairs
starting at sample 1101; your UHD receiver must independently schedule that
time and request that count. At 1 MS/s with the waveform beginning at 225 ms
on the RX clock, a request at 226.1005 ms lands on sample 1101 at 226.101 ms.
The option verifies the request; it does not set the receiver clock or
change its command. The first actual sample index, count and independent
receive bytes must agree with the declared window. The successful result
includes `rxStartSample`. Open paths and incomplete windows fail.
Scheduled continuous RX still runs within one bounded TX experiment. Arm it at
or before signal onset, read the complete capture and stop it explicitly with
`STREAM_MODE_STOP_CONTINUOUS`. It does not emit idle samples or finite end-of-burst
metadata and does not support starting inside the waveform. Repeated timed bursts,
real-time pacing and physical synchronization are not supported.
The project and source files are explicit local inputs; this is not available
to the browser or a service for untrusted code. With no project, `run-pair`
continues to use the direct virtual wire.
