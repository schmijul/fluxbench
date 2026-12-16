# FluxBench Studio in Python

Run a saved Studio experiment from a script, Jupyter notebook or terminal. The
SDK calls the browser's numerical modules in Node.js 22+ on your machine.
Use Python 3.9+ from the repository root. No web server is required.

```sh
export PYTHONPATH="$PWD/python"
python -m fluxbench ofdm
python -m fluxbench --html frame.html ofdm --tx tx.cf32 --rx rx.sigmf-data
echo '{"snr":[5,15,25,35],"modulation":[4,64],"seed":[1,2]}' > grid.json
python -m fluxbench --html sweep.html sweep --grid grid.json
```

Each command writes JSON to stdout. Captures and optional standalone HTML
reports require new paths. For an installed SDK, pass `--repo-root /path/to/fluxbench`
before the command or use `repo_root=` in Python. The repository provides the
JS models. Install NumPy separately or use the package's `arrays` extra for
NumPy files and array experiments.

For your own Python modem and I/Q arrays, see [RF World](world.md). It runs independently of the Node-based Studio bridge and uses `python -m pip install './python[world]'` to install NumPy. For replaying a local SC16 file in the browser Workbench, see [Getting started](getting-started.md#replay-a-uhd-style-iq-file).

## Replay a project

Use a Studio v2 or v1 export with the corresponding tool settings saved, or use a
JSON file containing just those settings. For example, `{"channel":"ideal"}`
selects the OFDM reference channel. An omitted setting uses the
[engine default](../dist/studio/ofdm.mjs). No JS or Python code in an imported
project runs in these commands.

```sh
python -m fluxbench ofdm dist/examples/filter.fluxbench-studio.json
python -m fluxbench ofdm bench.json --network bench.json
python -m fluxbench --html measured.html capture bench.json rx.sigmf-data
python -m fluxbench --html limits.html hardware bench.json
python -m fluxbench network bench.json
python -m fluxbench circuit bench.json
python -m fluxbench circuit bench.json --ngspice
```

The capture must contain the same seeded frame as the project. The example
above using `rx.sigmf-data` only matches an unchanged default waveform.
The recording can start up to one FFT length before the preamble. Trim
long recordings first. A capture replaces the simulated channel. Its SNR
field is empty. The network option applies complex S21 to each FFT bin
around the network's marker frequency. This model assumes no intersymbol
interference. A capture and an S21 attachment are mutually exclusive.

## Use a local Touchstone filter

Reuse a local two-port `.s2p` file in the same Network and OFDM engines
as Studio, without making a project JSON file first:

```python
from fluxbench import run_network, run_ofdm, touchstone_network

network = touchstone_network("filter.s2p", start_mhz=910, stop_mhz=920, marker_mhz=915)
print(run_network(network)[0]["il"])  # insertion loss in dB at 910 MHz
frame = run_ofdm({"sampleRate": 1e6}, network=network)
```

Choose the sweep limits within the file's frequency range. The marker is
the OFDM center frequency; the file must cover all evaluated bins. Studio
uses a 50 Ω reference for this configuration and rejects out-of-range data
instead of extrapolating. The file is read locally (UTF-8, at most 600 kB).

## Select the signal path

Both `run_ofdm` and `sweep_ofdm` use the saved v2 signal path. V1 and plain
settings default to baseband. The returned `engine` and `path` identify the
model and measurement point. For a saved capture, supply `capture=` or use
`ofdm bench.json --capture rx.cf32`. The bridge verifies the rate and the
SHA-256 of decoded CF32 pairs before evaluating. A missing probe, mismatched
recording or unsupported engine fails the run. Sweeps require a simulated path.

| Selection | Python option | Terminal option |
|---|---|---|
| Saved reference | `path="pinned"` | `--path pinned` |
| Lab endpoint | `path={"kind":"lab","probe":"rx/RX"}` | `--probe rx/RX` |
| Saved network | `path="network"` | `--path network` |
| Baseband | `path="baseband"` | `--path baseband` |

Omit `grid` or `--grid` to repeat the SNR points stored in a project.
An explicit grid can vary rate, seed, PA back-off or other settings.
The same evaluator rebuilds the Lab response or Touchstone bins for each frame.

```python
from fluxbench import sweep_ofdm

bench = "dist/examples/filter.fluxbench-studio.json"
for row in sweep_ofdm(bench, grid={"sampleRate": [500000, 1000000]}):
    print(row["path"]["probe"], row["metrics"]["evm"], row["metrics"]["errors"])
# Receiver rx/RX gives 1.427% and 14.25% RMS EVM, with 0 and 2 bit errors.
```

## Batch experiments

```python
from fluxbench import run_ofdm, sweep_ofdm, compare_hardware

settings = dict(fft=256, cp=32, modulation=64, sampleRate=20e6, symbols=24, seed=42)
result = run_ofdm(settings, traces=True)
print(result["metrics"])
for row in sweep_ofdm(settings, grid={"snr": [5, 15, 25], "seed": range(1, 5)}):
    print(row["config"]["seed"], row["metrics"]["snr"], row["metrics"]["ber"])

for item in compare_hardware(dict(frequencyMHz=2450, bandwidthMHz=20,
                                  sampleRateMSps=25, tx=1, rx=1, evmPct=5)):
    print(item["name"], item["status"], item["checks"], item["source"])
```

The sweep enumerates a Cartesian grid in insertion order. Each of its 1–512
cases starts from a clean state. The default 60-second timeout applies to
one Node process, including the whole sweep. Split long runs into smaller
grids. Zero observed errors over a finite number of bits does not establish
a zero underlying BER.

EVM is a percentage. SNR means energy per active bin relative to noise, in
dB. `traces=True` adds complex `tx` and `rx` lists, `txBits` and `rxBits`
as one byte per bit, signed carrier indices, per-carrier and per-symbol
EVM, impulse response, channel magnitude, spectra and constellation data.
Trace memory scales with frame size. Start with a short frame.

The hardware check uses declared [device limits](../dist/studio/hardware-model.mjs).
A pass covers the requested fields only. Missing data results in an unknown
check, and any known violation fails the candidate. A device's actual EVM,
BER, cost and sustained host rate require independent evidence. To compare
your own profiles, supply a `devices=` list with `id`, `name`, `source`,
`minMHz`, `maxMHz`, `sampleRateMSps`, `bandwidthMHz`, `tx`, `rx` and any
applicable `dualRate`, `evmPct`, `ber`, `priceEUR` limits. Compare quality
metrics only for matching operating conditions.

## Captures and custom algorithms

```python
from fluxbench import run_ofdm, read_iq, write_iq, compare_capture, run_stream

cfg = dict(channel="ideal", fft=128, cp=16, seed=42)
tx = run_ofdm(cfg, traces=True)["tx"]
write_iq("short.sigmf-data", tx, sample_rate=20e6)
print(compare_capture(cfg, "short.sigmf-data")["rmsResidualPct"])

def my_channel(samples, config):
    nodes = [
        dict(kind="source", id="x", rate=config["sampleRate"]),
        dict(kind="path", id="echo", inputs=["x"], gain=-12, delay=3, phase=45),
        dict(kind="sum", id="y", inputs=["x", "echo"]),
    ]
    return run_stream(nodes, {"x": samples}, "y")["samples"]

print(run_ofdm(cfg, channel=my_channel)["metrics"])
```

Use `.cf32` or `.sc16` for little-endian interleaved I/Q, `.sigmf-data`
with its matching metadata file, normalized floating-point I,Q `.csv` or
a complex NumPy `.npy` vector. The Studio CSV convention differs from the
legacy FPGA import's integer CSV. Use SC16 to exchange data with both.
SC16 values are divided by 32768 on read. Export rejects clipping.
Input and output each support up to 4,200,000 pairs, subject to file-size
limits of 80 MB for binary data and 260 MB for CSV. Multi-source stream
requests must fit the 46 MB JSON bridge including base64 overhead.
Stream levels are dBFS. A zero-power level is returned as `None`.

`compare_capture` returns the reference and measured receiver metrics,
the SHA-256 of decoded CF32 bytes, estimated complex gain and residual
waveform error. After integer alignment the fit minimizes
`||measured - gain * reference||`. The residual percentage uses the fitted
waveform norm. It includes drift and differing noise realizations and is
distinct from receiver EVM. References with deterministic noise replay
that noise. Choose `channel="ideal"` for a clean comparison.

Use a Python callback for a custom detector. This synchronized NumPy
example assumes uncoded BPSK with no offset. Callbacks are trusted Python
functions running in the caller's process. A receiver must return one
binary decision per information bit in time order.

```python
import numpy as np
from fluxbench import run_ofdm

def bpsk(rx, c):
    n, cp = c["fft"], c["cp"]
    payload = np.reshape(rx, (-1, n + cp))[2:, cp:]
    edge = min(n // 2 - 1, int(n * (.5 - c["guard"])))
    data = [k for k in range(1-edge, edge) if k and (abs(k)-1) % c["pilotSpacing"]]
    return (np.fft.fft(payload).real[:, data] > 0).astype("uint8").ravel()

print(run_ofdm(dict(modulation=2, channel="ideal"), receiver=bpsk)["custom"])
```

## HDL, networks and circuits

```python
from fluxbench import run_ofdm, run_fpga_iq, run_circuit, run_network

frame = run_ofdm(dict(fft=128, cp=16, symbols=4), traces=True)
out = run_fpga_iq("dist/examples/fir.fluxbench.json", frame["tx"],
                  sample_rate=20_000_000, output_dir="fir-evidence")
print(out["status"], out["latencyCycles"], out["reportPath"])
print(run_ofdm(frame["config"], capture=out["samples"])["metrics"])

print(run_network(dict(stages=[dict(type="pad",value=6)]))[0]["il"])
print(run_circuit(dict(mode="op", probe="out",
                       netlist="V1 in 0 3\nR1 in out 2k\nR2 out 0 1k"))["op"])
```

Only pass trusted FPGA projects. Verilator builds and runs native code.
Use one wired source and one FPGA with a maximum of 8192 signed Q1.15
samples. `cycles` records output-valid cycle indices. A pipeline's
`latencyCycles` is measured from the first valid input to the first
valid output. Check cadence and sample count before feeding the result
back to the receiver. A failed HDL reference comparison is preserved in
the report. For a clocked process that retains state across calls, see [HDLStream](hdlstream.md). Full setup details are in [HDL and I/Q](hdl-and-iq.md).

Network sweep inputs use MHz and outputs use Hz, delay in ns, and S
parameters in S11/S21/S12/S22 order as real and imaginary pairs. JSON
represents undefined and infinite metrics as null. Circuit analysis
accepts `op`, `step`, `transient`, `ac`, `noise`, `dc` and `temp` with
either solver. Set `ngspice=True` for the native binary and a regenerated,
bounded deck. The browser solver also supports `mc` and `gpio`. See the
[SPICE guide](spice.md) for mode-specific options and vendor models.

## Optional NumPy experiments

```python
import numpy as np
from fluxbench import run_mimo, steering_vector, beamform, fit_predistorter, predistort

result = run_mimo(dict(modulation=16, symbols=10), [[1, .2j], [.1, 1]],
                  snr=25, equalizer="mmse", traces=True)
print(result["ber"], result["rx"].shape)

array = steering_vector(25)[:, None] * result["tx"][0]
print(beamform(array, [0, 25, 45]).shape)

training, test = np.array_split(result["tx"][0], 2)
def pa(x):
    return x / (1 + .5 * abs(x)**2)

coeff = fit_predistorter(training, pa(training), order=5, depth=2)
print(np.linalg.norm(test - pa(predistort(test, coeff))))
```

`run_mimo` uses independent seeded Studio frames, synchronous sampling,
known channel state, white receiver noise and per-bin ZF or MMSE. Supply
the matrix as RX × TX or RX × TX × taps, with memory fitting the CP.
SNR is referenced to one transmitter at unit gain. Use waveform settings
only. Limits are 16 receivers, at most as many transmitters, and two
million combined RX samples. No over-the-air calibration is implied.

The array model uses a narrowband uniform linear array, angles from
broadside in degrees and spacing in wavelengths. The indirect-learning
predistorter fits a memory polynomial on prealigned, gain-normalized
baseband samples. Validate it on a separate capture, check peak amplitude
and compare both distortion and delivered power. Its output is unclipped.

## Local instrument adapters

Use a previously configured and idle receiver handle from the appropriate
vendor Python binding. The adapters use NumPy and receive one finite burst.
Set frequency, sample rate and gain on your device before calling. The caller
owns the handle. No radio is opened from a project file.

```python
from fluxbench import acquire_soapy, acquire_uhd, read_meter

# Use the adapter matching the connected receiver.
capture = acquire_soapy(device, 65536, channel=0, timeout=5)
# Alternatively, for a UHD MultiUSRP
# capture = acquire_uhd(usrp, 65536, channel=0, timeout=5)
capture.save("run.sigmf-data")
print(capture.rate, capture.frequency, capture.gain)
# For an aligned recording containing the complete matching Studio frame
print(capture.evaluate("project.fluxbench-studio.json"))
print(read_meter(visa_instrument, "voltage"))
```

The adapters reject receive errors and partial reads that make no progress.
The meter interface expects an open PyVISA-style session supporting *IDN?
and the selected measurement query. Configure timeout and units externally.
RF power units follow the meter. Driver tests use synthetic devices. Confirm
driver compatibility, actual timing, units and calibration on the intended rig.

## Receiver evaluation

Use [capture profiles and calibration](measurement.md) for repeatable receiver
measurements and [neural equalizers](receiver.md) to reproduce a trained
Studio model in NumPy or ONNX Runtime. The model inputs are four real
columns per data carrier, including its mirror carrier.

## RF signal power and timestamped streams

- The [front-end guide](frontend.md) uses dBm reference levels, measured PA curves,
  thermal noise, the Y-factor method, gain stages and in-band interferers.
  The worked example compares the same OFDM frame with and without a blocker.
- The [streaming guide](streaming.md) covers finite and continuous reception from
  caller-configured UHD and SoapySDR handles. It explains how to synchronize
  sample blocks on a shared hardware clock and reject gaps and timing mismatches.
