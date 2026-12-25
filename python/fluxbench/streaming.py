"""Receive-only, timestamped CF32 streams from caller-owned UHD and Soapy devices.

The caller supplies the device clock identity and configures the time base.
No stream is opened by project data. NumPy and the selected driver are lazy.
"""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, replace
import math
from numbers import Integral

from .instruments import Recording


@dataclass(frozen=True)
class Receiver:
    backend: str
    clock_id: str
    clock_source: str | None
    time_source: str | None
    rate: float
    channels: tuple[int, ...]
    frequency: tuple[float, ...]
    gain: tuple[float, ...]


@dataclass(frozen=True)
class RxBlock:
    """One hardware-timestamped matrix, indexed by channel row and sample."""
    receiver: Receiver
    offset: int
    time_ns: int
    samples: object

    def recording(self, channel):
        """View one physical channel as a Recording, preserving its RF settings."""
        i = self.receiver.channels.index(channel)
        r = self.receiver
        return Recording(self.samples[i], r.rate, r.frequency[i], r.gain[i], r.backend)


def _options(clock_id, channels, count, block_size, start_ns, timeout):
    if not isinstance(clock_id, str) or not clock_id.strip():
        raise ValueError("Identify the device clock and time origin")
    channels = tuple(channels)
    if (not channels or any(type(c) is not int or c < 0 for c in channels)
            or len(set(channels)) != len(channels)):
        raise ValueError("Choose distinct non-negative channel numbers")
    if type(block_size) is not int or block_size < 1 or block_size * len(channels) > 4_200_000:
        raise ValueError("Choose a positive block size with up to 4,200,000 complex samples per read")
    if count is not None and (type(count) is not int or not 1 <= count < 2**63):
        raise ValueError("Use a positive sample count per channel or None for continuous RX")
    if start_ns is not None and (type(start_ns) is not int or not 0 <= start_ns < 2**63):
        raise ValueError("Expected a non-negative hardware start time in ns")
    if (type(timeout) not in (int, float) or not math.isfinite(timeout)
            or not 0 < timeout <= 120):
        raise ValueError("Set a per-read timeout up to 120 seconds")
    return channels


def _receiver(backend, clock_id, channels, read, clock, time):
    rates, freqs, gains = zip(*(tuple(map(float, read(c))) for c in channels))
    if not all(map(math.isfinite, (*rates, *freqs, *gains))) or min(rates) <= 0 or min(freqs) <= 0:
        raise ValueError("Invalid receiver settings")
    if len(set(rates)) != 1:
        raise ValueError("All channels must have the same sample rate")
    # Independent timestamps can each round by half a nanosecond. At >=500
    # MS/s a one-sample skip could hide within the difference of these errors.
    if rates[0] >= 500e6:
        raise ValueError("Nanosecond timestamp checks require a rate below 500 MS/s")
    return Receiver(backend, clock_id, clock() if clock else None, time() if time else None,
                    rates[0], channels, freqs, gains)


def _timestamp(origin, index, rate):
    # Keep epoch arithmetic integral, including when the hardware uses UTC.
    return origin + round(index * 1_000_000_000 / rate)


def _aligned(timestamp, origin, index, rate):
    # Compare before rounding the expected timestamp. Each endpoint can
    # differ from the actual sample instant by half a nanosecond.
    return abs((timestamp - origin) - index * 1_000_000_000 / rate) <= 1


def _blocks(receiver, count, block_size, start_ns, read, np):
    offset, origin = 0, start_ns
    while count is None or offset < count:
        size = block_size if count is None else min(block_size, count - offset)
        # Missing channel writes must not look like valid samples from an
        # earlier allocation when a driver reports one shared count.
        samples = np.full((len(receiver.channels), size), np.nan, dtype=np.complex64)
        n, timestamp, ended = read(samples)
        if not isinstance(n, Integral) or not 0 < n <= size:
            raise OSError("Invalid RX sample count")
        n = int(n)
        if not isinstance(timestamp, Integral) or timestamp < 0:
            raise OSError("Missing or invalid hardware timestamp")
        timestamp = int(timestamp)
        if origin is None:
            origin = timestamp
        if not _aligned(timestamp, origin, offset, receiver.rate):
            expected = _timestamp(origin, offset, receiver.rate)
            raise OSError(f"RX discontinuity at sample {offset}, expected {expected} ns, got {timestamp} ns")
        if ended and (count is None or offset + n != count):
            raise OSError("Unexpected end of RX burst")
        view = samples[:, :n]
        if not np.all(np.isfinite(view)):
            raise ValueError("Receiver returned non-finite I/Q samples")
        yield RxBlock(receiver, offset, timestamp, view)
        offset += n


@contextmanager
def stream_soapy(device, *, clock_id, channels=(0,), count=None, block_size=16384,
                 start_ns=None, timeout=5.0):
    """Activate a configured SoapySDR RX stream. Require timestamps on each read."""
    channels = _options(clock_id, channels, count, block_size, start_ns, timeout)
    import SoapySDR as s
    rx = s.SOAPY_SDR_RX
    info = _receiver("SoapySDR", clock_id, channels, lambda c: (
        device.getSampleRate(rx, c), device.getFrequency(rx, c), device.getGain(rx, c)),
        getattr(device, "getClockSource", None), getattr(device, "getTimeSource", None))
    stream = device.setupStream(rx, s.SOAPY_SDR_CF32, list(channels))

    def read(samples):
        reply = device.readStream(stream, list(samples), samples.shape[1],
                                  timeoutUs=max(1, round(timeout * 1e6)))
        if reply.ret == s.SOAPY_SDR_TIMEOUT:
            raise TimeoutError("SoapySDR RX timed out")
        if reply.ret <= 0 or reply.flags & s.SOAPY_SDR_END_ABRUPT:
            raise OSError(f"SoapySDR RX failed or stopped abruptly (code {reply.ret})")
        if not reply.flags & s.SOAPY_SDR_HAS_TIME:
            raise OSError("Missing SoapySDR hardware timestamp")
        return reply.ret, reply.timeNs, bool(reply.flags & s.SOAPY_SDR_END_BURST)

    try:
        import numpy as np
        flags = s.SOAPY_SDR_HAS_TIME if start_ns is not None else 0
        if device.activateStream(stream, flags, start_ns or 0, count or 0) != 0:
            raise OSError("Could not activate SoapySDR RX stream")
        blocks = _blocks(info, count, block_size, start_ns, read, np)
        try:
            yield blocks
        finally:
            blocks.close()
            device.deactivateStream(stream)
    finally:
        device.closeStream(stream)


@contextmanager
def stream_uhd(device, *, clock_id, channels=(0,), count=None, block_size=16384,
               start_ns=None, timeout=5.0):
    """Issue a finite or continuous MultiUSRP RX command on entry."""
    channels = _options(clock_id, channels, count, block_size, start_ns, timeout)
    import uhd
    info = _receiver("UHD", clock_id, channels, lambda c: (
        device.get_rx_rate(c), device.get_rx_freq(c), device.get_rx_gain(c)),
        getattr(device, "get_clock_source", None), getattr(device, "get_time_source", None))
    args = uhd.usrp.StreamArgs("fc32", "sc16")
    args.channels = list(channels)
    stream = device.get_rx_stream(args)
    types = uhd.types
    meta = types.RXMetadata()
    mode = types.StreamMode
    done = False

    def read(samples):
        nonlocal done
        n = stream.recv(samples, meta, timeout)
        if meta.error_code == types.RXMetadataErrorCode.timeout:
            raise TimeoutError("UHD RX timed out")
        if meta.error_code != types.RXMetadataErrorCode.none or meta.out_of_sequence:
            raise OSError("UHD RX failed or lost sequence. " + meta.strerror())
        if not meta.has_time_spec:
            raise OSError("Missing UHD hardware timestamp")
        spec = meta.time_spec
        stamp = spec.get_full_secs() * 1_000_000_000 + round(spec.get_frac_secs() * 1e9)
        done = bool(meta.end_of_burst)
        return n, stamp, done

    cmd = types.StreamCMD(mode.start_cont if count is None else mode.num_done)
    cmd.stream_now = start_ns is None
    if count is not None:
        cmd.num_samps = count
    if start_ns is not None:
        seconds, ns = divmod(start_ns, 1_000_000_000)
        cmd.time_spec = types.TimeSpec(seconds, ns / 1e9)
    import numpy as np
    stream.issue_stream_cmd(cmd)
    blocks = _blocks(info, count, block_size, start_ns, read, np)
    try:
        yield blocks
    finally:
        blocks.close()
        if not done:
            stop = types.StreamCMD(mode.stop_cont)
            stop.stream_now = True
            stream.issue_stream_cmd(stop)


def synchronized(*streams):
    """Yield coincident tuples of RxBlocks despite unequal driver packet sizes.

    Require identical sample rates, clock IDs and starting timestamps. Stop
    with an error on a gap or unequal duration. No interpolation or padding.
    """
    if len(streams) < 2:
        raise ValueError("Supply at least two open RX streams")
    streams = tuple(map(iter, streams))
    current = [None] * len(streams)
    origin = rate = clock = None
    offset = 0
    while True:
        for i, stream in enumerate(streams):
            if current[i] is None:
                current[i] = next(stream, None)
        if all(block is None for block in current):
            return
        if any(block is None for block in current):
            raise OSError("RX streams ended at different sample counts")
        if origin is None:
            first = current[0]
            origin, rate, clock = first.time_ns, first.receiver.rate, first.receiver.clock_id
        for block in current:
            if block.receiver.rate != rate or block.receiver.clock_id != clock:
                raise ValueError("Synchronized RX requires the same hardware rate and clock identity")
            if block.offset != offset or not _aligned(block.time_ns, origin, offset, rate):
                raise OSError("RX streams are not time aligned")
        n = min(block.samples.shape[1] for block in current)
        if n < 1:
            raise OSError("Empty RX block")
        yield tuple(replace(block, samples=block.samples[:, :n]) for block in current)
        offset += n
        for i, block in enumerate(current):
            current[i] = None if block.samples.shape[1] == n else replace(
                block, samples=block.samples[:, n:], offset=offset, time_ns=_timestamp(origin, offset, rate))


@dataclass(frozen=True)
class AlignedBlock:
    """Resampled channels on reference.time_ns. Source metadata stays independent."""
    reference: RxBlock
    receiver: Receiver
    samples: object
    source_origin_ns: int
    source_index: float
    drift_ppm: float
    residual_rms: float
    min_correlation: float
    pilot_count: int

    @property
    def lag_samples(self):
        return self.source_index - self.reference.offset


class _PilotBuffer:
    """Hold only a tracking window, its margins and the current driver packet."""
    def __init__(self, blocks, np):
        self.blocks = iter(blocks)
        self.np = np
        self.origin = self.receiver = self.data = None
        self.start = self.stop = 0

    def fill(self, end):
        parts = [] if self.data is None else [self.data]
        while self.stop < end:
            b = next(self.blocks, None)
            if b is None:
                break
            if (not isinstance(b.time_ns, Integral) or b.time_ns < 0
                    or not isinstance(b.offset, Integral)):
                raise OSError("Invalid RX timestamp or sample offset")
            if self.receiver is None:
                self.origin, self.receiver = b.time_ns, b.receiver
                if not 0 < b.receiver.rate < 500e6:
                    raise ValueError("Invalid pilot sample rate")
                if not b.receiver.channels or len(b.receiver.channels) > 16:
                    raise ValueError("Use 1–16 RX channels per pilot stream")
            if b.receiver != self.receiver:
                raise ValueError("Receiver configuration changed while tracking")
            if b.offset != self.stop or not _aligned(b.time_ns, self.origin, self.stop, b.receiver.rate):
                raise OSError(f"RX discontinuity at sample {self.stop}")
            z = self.np.asarray(b.samples)
            if (z.ndim != 2 or z.shape[0] != len(b.receiver.channels)
                    or not 1 <= z.shape[1] or z.size > 4_200_000
                    or not self.np.iscomplexobj(z) or not self.np.isfinite(z).all()):
                raise ValueError("Invalid pilot block. Use a finite complex channel matrix.")
            # Some drivers reuse read buffers on the next iteration.
            with self.np.errstate(over='ignore'):
                part = z.astype(self.np.complex64, copy=True)
            if not self.np.isfinite(part).all():
                raise ValueError("Pilot input exceeds complex64 range")
            parts.append(part)
            self.stop += z.shape[1]
        if parts:
            self.data = self.np.concatenate(parts, axis=1) if len(parts) > 1 else parts[0]

    def trim(self, offset):
        index = min(self.stop, max(self.start, offset))
        self.data = self.data[:, index - self.start:]
        self.start = index


def _pilot_lag(np, a, b, search, kernel, minimum):
    """Match a reference pilot against an extended search region, ignoring gain/phase."""
    a = a.astype(np.complex128)
    b = b.astype(np.complex128)
    a -= a.mean()
    b -= b.mean()
    n = len(a)
    size = 1 << (len(b) - 1).bit_length()
    # Only use valid lags. Circular wrap-around cannot touch those taps.
    cross = np.fft.ifft(np.fft.fft(b, size) * np.fft.fft(a, size).conj())[:len(b) - n + 1]
    energy = np.r_[0., np.cumsum(abs(b)**2)]
    den = np.sqrt(np.maximum(0., (energy[n:] - energy[:-n]) * np.sum(abs(a)**2)))
    score = np.divide(abs(cross), den, out=np.zeros_like(den), where=den > 0)
    pad = kernel.shape[1] // 2
    valid = score[pad:-pad]
    i = int(valid.argmax())
    center = i + pad
    # Interpolate the complex correlation itself. Interpolating its magnitude
    # biases sub-sample delays near a half-sample shift.
    trace = np.sum(kernel * cross[i:i + 2 * pad + 1], axis=1)
    peak = int(abs(trace).argmax())
    fraction = peak / (len(kernel) - 1) * 2 - 1
    if not den[center]:
        raise OSError("Pilot lock lost. No common broadband signal.")
    quality = min(1., abs(trace[peak]) / den[center])
    if quality < minimum or abs(i - search + fraction) > search:
        raise OSError("Pilot lock lost. Check pilot level, carrier offset and delay range.")
    valid[max(0, i - 3):i + 4] = 0
    if valid.max() >= 0.8 * quality:
        raise OSError("Ambiguous pilot lock. Use a broadband signal without repeated peaks.")
    return float(i - search + fraction), float(quality)


def _fractional_weights(np, fractions, radius):
    distances = np.asarray(fractions)[:, None] - np.arange(-radius, radius + 1)
    h = np.sinc(distances) * np.kaiser(2 * radius + 1, 8)
    return h / h.sum(axis=1, keepdims=True)


def _delay_kernel(np, phases, radius):
    return _fractional_weights(np, np.linspace(-1, 1, phases + 1), radius)


def _resample(np, data, indices, kernel):
    """Phase-indexed windowed sinc. Keep temporary allocations packet-sized."""
    radius = kernel.shape[1] // 2
    output = np.empty((len(data), len(indices)), dtype=np.complex64)
    taps = np.arange(-radius, radius + 1)
    for begin in range(0, len(indices), 4096):
        part = indices[begin:begin + 4096]
        base = np.rint(part).astype(int)
        phase = np.rint((part - base + 1) * ((len(kernel) - 1) / 2)).astype(int)
        weights = kernel[phase]
        points = base[:, None] + taps
        for row, samples in enumerate(data):
            output[row, begin:begin + len(part)] = np.einsum('ij,ij->i', samples[points], weights)
    return output


def align_independent(reference, other, *, pilot_channels=None, window=65536,
                      max_lag=256, max_ppm=100., min_correlation=0.65):
    """Track independent clocks using a common continuous broadband pilot.

    Supply two iterables of RxBlocks with equal nominal rates. pilot_channels
    selects one physical channel on each receiver, defaulting to the first.
    Positive drift means the second clock takes more samples per second.
    Yield AlignedBlock objects on the reference grid. No zero padding, carrier
    rotation, RF calibration or change to the original hardware timestamps.
    """
    import numpy as np
    if type(window) is not int or not 16384 <= window <= 131072:
        raise ValueError("Use a tracking window of 16,384–131,072 samples")
    if type(max_lag) is not int or not 8 <= max_lag <= min(window // 8, 8192):
        raise ValueError("Use a search radius of 8–8,192 samples up to one eighth of the window")
    if not 0 < max_ppm <= 200 or not 0.5 <= min_correlation <= 1:
        raise ValueError("Use a drift limit up to 200 ppm and a correlation limit from 0.5 to 1")
    if pilot_channels is not None and len(pilot_channels) != 2:
        raise ValueError("Select one pilot channel on each receiver")
    left, right = _PilotBuffer(reference, np), _PilotBuffer(other, np)
    radius = 16
    kernel = _delay_kernel(np, 1024, radius)
    probe_length = 2048
    offset = 0
    last_lag = None
    history = []
    while True:
        # Keep a lookahead so a short final packet joins its preceding window.
        left.fill(offset + window + 8192)
        remaining = left.stop - offset
        if not remaining and offset:
            break
        if remaining < 8192:
            raise ValueError("At least 8,192 reference samples are required for pilot lock")
        count = window if remaining >= window + 8192 else remaining
        center = round(last_lag or 0)
        search = max_lag + math.ceil(count * max_ppm * 1e-6)
        margin = search + radius
        right.fill(offset + count + center + margin)
        if right.receiver is None or right.stop < offset + count + center - search:
            raise OSError("Other RX stream ended before the pilot window")
        if left.receiver.rate != right.receiver.rate:
            raise ValueError("Use the same nominal sample rate for pilot alignment")
        if not offset:
            channels = pilot_channels or (left.receiver.channels[0], right.receiver.channels[0])
            rows = left.receiver.channels.index(channels[0]), right.receiver.channels.index(channels[1])
        edge = max(0, right.start - offset - center + margin)
        end = min(count, right.stop - offset - center - margin) - probe_length
        if end - edge < probe_length:
            raise OSError("Insufficient overlapping pilot samples. Reduce max_lag or extend the capture.")
        # Sample fairly across the block. Reject a missing or ambiguous lock
        # rather than silently extending a previous fit into an unknown signal.
        starts = np.linspace(edge, end, min(16, 1 + (end - edge) // 1024), dtype=int)
        current = []
        for pos in starts:
            j = offset + pos + center - margin - right.start
            a = left.data[rows[0], pos:pos + probe_length]
            b = right.data[rows[1], j:j + probe_length + 2 * margin]
            lag, score = _pilot_lag(np, a, b, search, kernel, min_correlation)
            current.append((offset + pos + (probe_length - 1) / 2, lag + center, score))
        history = (history + [current])[-3:]
        t, lags, _ = np.array([point for group in history for point in group]).T
        x = t - offset
        # Median pairwise slopes remove isolated bad delay estimates before
        # least squares. Centering time avoids large epoch precision loss.
        i, j = np.triu_indices(len(t), 1)
        slope = np.median((lags[j] - lags[i]) / (x[j] - x[i]))
        centered = lags - slope * x
        keep = abs(centered - np.median(centered)) <= 0.15
        if keep[-len(current):].mean() < 0.8:
            raise OSError("Pilot lock lost. Inconsistent path delay.")
        x0 = x[keep].mean()
        slope = np.sum((x[keep] - x0) * (lags[keep] - lags[keep].mean())) / np.sum((x[keep] - x0)**2)
        first = lags[keep].mean() - slope * x0
        # Keep the interpolation phase continuous at every block boundary.
        final = first + count * slope
        if last_lag is not None:
            first = last_lag
        slope = (final - first) / count
        residual = float(np.sqrt(np.mean((lags[-len(current):] - first - slope * x[-len(current):])**2)))
        if abs(slope * 1e6) > max_ppm or (not offset and abs(first) > max_lag):
            raise OSError("Estimated pilot drift or initial offset exceeds the configured range")
        if residual > .1:
            raise OSError("Pilot timing residual exceeds 0.1 sample RMS")
        position = offset - right.start + first + np.arange(count) * (1 + slope)
        low = position.searchsorted(radius)
        high = position.searchsorted(right.stop - right.start - radius - 1, side='right')
        if high <= low or (offset and low) or (high < count and remaining > count):
            raise OSError("Insufficient continuous RX samples for clock correction")
        begin = int(offset + low)
        block = RxBlock(left.receiver, begin, _timestamp(left.origin, begin, left.receiver.rate),
                        left.data[:, low:high])
        yield AlignedBlock(block, right.receiver, _resample(np, right.data, position[low:high], kernel),
                           right.origin, float(position[low] + right.start), float(slope * 1e6),
                           residual, min(p[2] for p in current), len(current))
        offset += count
        last_lag = final
        left.trim(offset)
        right.trim(offset + round(final) - max_lag - radius - math.ceil((window + 8192) * max_ppm * 1e-6))
