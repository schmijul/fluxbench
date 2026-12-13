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

## Correct independent sample clocks

Use `align_independent` for two receivers with equal nominal rates and a common continuous broadband pilot. The pilot can occupy a dedicated channel on each receiver. To align recordings of the same signal, select those channels as the pilots. Give each device its own clock identity. Independent hardware epochs may differ. Arrange overlapping starts within the requested delay search radius. Verify that the pilot spans enough bandwidth and has no repeated peaks inside the search range.

```python
from fluxbench.streaming import align_independent, stream_uhd, stream_soapy

with stream_uhd(usrp, clock_id="local-A", channels=(0, 1)) as a, \
     stream_soapy(sdr, clock_id="local-B", channels=(0, 1)) as b:
    for block in align_independent(a, b, pilot_channels=(0, 0)):
        print(block.reference.time_ns, block.drift_ppm, block.residual_rms)
        primary = block.reference.samples[1]
        corrected = block.samples[1]
        # Process both on the reference sample grid before the next iteration.
```

The two items in `pilot_channels` are physical channel IDs, one per receiver. Each defaults to the first channel. All rows on receiver B are resampled with the same timing correction. The result retains channel order and separate hardware metadata.

- `reference` is a slice of the first receiver's RxBlock. Its timestamp and offset describe the common output grid. `samples` is a complex64 channel matrix with the same length.
- `receiver` and `source_origin_ns` identify the second receiver and the hardware time of its first sample. `source_index` is its fractional sample index for the start of this output block. `lag_samples` subtracts the reference offset from that index. Positive `drift_ppm` means the second clock takes more samples per second.
- `residual_rms` measures pilot timing deviations from the fitted line in samples. `min_correlation` and `pilot_count` describe the observations in each window. These are diagnostics. Independent validation needs known timing or a separate reference.
- Default settings are `window=65536`, `max_lag=256` samples, `max_ppm=100` and `min_correlation=0.65`. Use at least 8,192 overlapping samples, with extra guard space for large delay searches. Windows span 16,384 to 131,072 samples. Up to 16 channels per device are supported. Each iteration reads a bounded window, 8,192 samples of lookahead, delay guards and the current driver packets.

The tracker uses normalized cross-correlation with fractional peak interpolation, a robust linear fit over up to three windows and a 33-tap windowed sinc resampler. The interpolation phase stays continuous between windows. Unmatched endpoints and filter edges are discarded. Keep guard samples around the desired interval and avoid spectral content near Nyquist. The tracker stops on a timestamp gap, insufficient overlap, ambiguous or weak pilots, excessive drift, or a timing residual above 0.1 sample RMS. Restart with fresh blocks after a loss of lock.

The observed delay includes path delay. Aligning one shared pilot cannot separate motion from clock drift, establish carrier-phase coherence or calibrate group delay differences between RF paths. Compensate large carrier offsets separately. Real-time throughput depends on pilot bandwidth, driver buffering, host CPU and channel count. Monitor overruns and retain raw data for offline validation.

Run `python -m unittest discover -s tests/python -p test_independent_clocks.py -v` with NumPy installed. Each synthetic accuracy case samples a continuous multitone pilot at two rates with independent 25 dB noise, unequal driver packet sizes and a fractional delay. At ±1, ±10 and ±50 ppm over one million samples, each block must recover drift within 0.1 ppm and the corrected index must stay within 0.1 sample RMS overall. A separate noise-free channel checks the resampled values. Physical clock validation requires two receivers supplied with a common test signal.
