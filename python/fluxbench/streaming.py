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
