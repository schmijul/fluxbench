# Timestamped multichannel receive streams

The optional [Python SDK](studio-python.md) accepts an existing UHD MultiUSRP or SoapySDR Device. Install NumPy and the matching vendor bindings on the host. Configure frequency, gain, rate, clock reference and device time before entry. The caller retains the device handle. These adapters only request RX data.

## Read a fixed number of samples

```python
from fluxbench.streaming import stream_uhd

with stream_uhd(usrp, clock_id="bench-1 PPS run 27", channels=(0, 1),
                count=100_000, block_size=8192, timeout=5) as blocks:
    for block in blocks:
        print(block.offset, block.time_ns, block.samples.shape)
        first = block.recording(0)
        # Process first.samples here or save individual chunks with unique names.
```

`stream_soapy` accepts the same arguments. `count` is per channel. `block_size` is an upper bound per driver read. Short reads retain all samples. The last read is limited to the remaining count. Set `count=None` for continuous acquisition, then stop by leaving the context. Exiting early also closes the iterator and requests cleanup from the driver. Set `timeout` in seconds per driver call.

Each `RxBlock` contains a NumPy complex64 matrix with one row per requested channel, ordered as supplied. `offset` counts prior samples on each channel. `time_ns` is the hardware time of the first sample. The hardware epoch need not be UTC. `receiver` carries the backend, caller-supplied clock identity, driver clock and time source names when available, sample rate, physical channel IDs, center frequencies and gains. `recording(channel)` selects a physical channel by ID for use with the [measurement tools](measurement.md). It shares memory with the block.

For continuous acquisition, process and release each block promptly. Retaining arrays grows memory usage. Slow readers can overflow a real device. Fluxbench does not pad a missing packet with zeros.

## Align two receivers

Share a frequency reference and time origin across devices and independently verify lock. Choose a future start on the hardware sample grid, allowing time to issue both commands. Set the first read timeout longer than the wait until that instant. `start_ns` is an integer hardware timestamp in nanoseconds. Both drivers must support timed activation and return hardware timestamps on **every** read.

```python
from fluxbench.streaming import stream_soapy, stream_uhd, synchronized

# Set start_ns to a future tick of the configured hardware time base.
opts = dict(clock_id="bench-1 PPS run 27", start_ns=start_ns, count=65_536)
with stream_uhd(usrp, **opts) as left, stream_soapy(sdr, **opts) as right:
    for a, b in synchronized(left, right):
        print(a.time_ns, a.samples.shape, b.samples.shape)
```

Entering each context arms its RX command before the first iteration. The synchronizer accepts two or more streams, splits unequal packet lengths into coincident views, and requires identical clock identities, sample rates, start times and durations. Clock identity documents the operator's setup. Matching strings alone cannot establish clock lock, phase coherence or RF path calibration. Independently clocked streams can be read separately. The synchronizer rejects misalignment and performs no resampling or delay compensation.

Each stream also checks timestamp progression against cumulative sample count. Two timestamps rounded to nanoseconds can differ from their nominal spacing by up to one nanosecond. The adapters require sample rates below 500 MS/s so a single lost sample remains detectable at this resolution. Driver errors, missing timestamps, unexpected burst termination, non-finite I/Q or discontinuities interrupt acquisition. Preserve the fault record before retrying. When timestamp support is unavailable, the separate finite [instrument adapters](studio-python.md#local-instrument-adapters) can collect unaligned individual RX bursts.

Run `python -m unittest discover -s tests/python -p test_streaming.py -v` from the repository root. Tests use synthetic driver contracts covering partial reads, hardware timing, a fractional sample period, channel order, matched and mismatched sources, failures and cleanup. Actual throughput, driver support, timing and phase coherence still need physical validation.
