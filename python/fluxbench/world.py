"""Deterministic, pull-driven complex-baseband simulation on a common time axis."""
from __future__ import annotations

from collections import deque
from copy import deepcopy
from dataclasses import dataclass
import json
import math
from numbers import Integral, Real
from pathlib import Path
import time
from typing import Protocol

import numpy as np

from . import channels, devices
from .mobility import MovingLink


def _band_kernel(distance, band):
    """Integral of exp(2πifd) over the overlapping frequency range."""
    low, high = band
    width = high - low
    return (width * np.sinc(width * distance) * np.kaiser(distance.shape[-1], 8)
            * np.exp(1j * np.pi * (low + high) * distance))


class Channel(Protocol):
    """Streaming filter on the receiver's sample grid, in square-root milliwatts."""

    def process(self, iq, *, sample_rate, time, rng):
        """Return one complex sample per input sample. Time is in seconds."""
        ...


def _integer(value, name, minimum=0):
    if isinstance(value, bool) or not isinstance(value, Integral) or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}")
    return int(value)


def _seconds(value):
    if (isinstance(value, bool) or not isinstance(value, Real)
            or not math.isfinite(value) or value < 0):
        raise ValueError("Expected finite non-negative seconds")
    return float(value)


def _tick(seconds, rate):
    # Remove sub-ulp conversion error when seconds came from an integer clock.
    index = seconds * rate
    if index >= 2**52:
        raise ValueError("Time exceeds the sample clock's precision")
    nearest = round(index)
    return nearest if abs(index - nearest) <= 4 * math.ulp(index) else math.ceil(index)


@dataclass
class _Link:
    tx: VirtualRadio
    rx: VirtualRadio
    template: Channel
    index: int

    def reset(self):
        self.channel = deepcopy(self.template)
        noise = getattr(self.channel, "_noise", self.channel)
        self.active_noise = None
        if isinstance(noise, channels.AWGN) and noise.snr_mode == "active" and noise.signal_power is None:
            self.active_noise = noise
            noise._scheduled_by_world = True
        self.rng = np.random.default_rng([self.tx.world.seed, 2, self.index])


class VirtualRadio:
    """A single TX/RX front end. Create via World.add_radio()."""

    def __init__(self, world, name, device, index):
        self.world = world
        self.name = name
        self._device = device
        self._index = index
        self._reset()

    def _reset(self):
        self._device.reset()
        self._tx_rng = np.random.default_rng([self.world.seed, 0, self._index])
        self._rx_rng = np.random.default_rng([self.world.seed, 1, self._index])
        self._bursts = deque()
        self._tx_end = self._cursor = 0
        self._legacy_power = None

    @property
    def profile(self):
        return self._device.profile

    @property
    def model(self):
        return self._device.model

    @property
    def sample_rate(self):
        return self._device.sample_rate

    @property
    def rate(self):
        """Physical sample clock in samples per second, including drift."""
        return self.sample_rate * (1 + self._device.clock_ppm * 1e-6)

    @property
    def frequency(self):
        return self._device.frequency

    @property
    def gain(self):
        return self._device.gain

    @property
    def time(self):
        """Timestamp of the next RX sample in seconds."""
        return self._cursor / self.rate

    @property
    def stats(self):
        return dict(self._device.stats)

    def configure(self, **settings):
        """Set frequency (Hz), sample_rate (Hz), gain (dB) and model options."""
        self.world._check_setup()
        self._device.configure(**settings)
        return self

    def send(self, iq, *, at=None):
        """Enqueue a burst, defaulting to the earliest unoccupied future tick."""
        if not self._device.can_tx:
            raise ValueError(f"{self.model} is receive-only")
        data = np.asarray(iq, dtype=np.complex128)
        if data.ndim != 1 or not data.size or not np.isfinite(data).all():
            raise ValueError("Expected nonempty finite 1D IQ samples")
        earliest = max(self._tx_end, _tick(self.world.time, self.rate))
        start = earliest if at is None else _tick(_seconds(at), self.rate)
        if start < earliest:
            raise ValueError("TX overlaps an earlier burst or an already simulated interval")
        t = start / self.rate
        output = self._device.transmit(data, time=t, rng=self._tx_rng)
        self._bursts.append((start, output))
        power = None
        for link in self.world._links:
            if link.tx is self and link.active_noise is not None:
                if power is None:
                    power = channels._active_power(output, data)
                tick = _tick(t, link.rx.rate) + getattr(link.channel, "latency_samples", 0)
                link.active_noise._schedule(tick, power)
        # Preserve the first-burst average for historical worlds.
        if self._legacy_power is None and np.any(output):
            self._legacy_power = float(np.mean(np.abs(output) ** 2))
        self._tx_end = start + len(data)
        self.world._started = True
        self.world._trace(f"{self.name} · TX input", t, self.rate, data, "FS")
        self.world._trace(f"{self.name} · TX output", t, self.rate, output, "√mW")
        return len(data)

    def capture(self, count):
        """Read a Recording compatible with Studio, SigMF and validation."""
        from .instruments import Recording
        return Recording(self.receive(count), self.sample_rate, self.frequency,
                         self.gain, "virtual:" + self.model)

    def _sample(self, receiver, count):
        """Interpolate queued TX onto RX; unqueued samples are zero."""
        offset = self.frequency - receiver.frequency
        if self.world.spectral_overlap:
            # Intersect bands in TX coordinates before sampling on the RX grid.
            low = max(-.5, (-receiver.rate / 2 - offset) / self.rate)
            high = min(.5, (receiver.rate / 2 - offset) / self.rate)
            if high <= low:
                return np.zeros(count, dtype=complex)
            if high - low < 1:
                if self.rate == receiver.rate:
                    return self._sample_band(receiver, count, (low, high))
                return self._sample_sinc(receiver, count, (low, high))
        if self.rate != receiver.rate and self.world.resampling == "sinc":
            return self._sample_sinc(receiver, count)
        return self._sample_linear(receiver, count)

    def _sample_band(self, receiver, count, band):
        """Filter contiguous transmissions on a common clock, retaining exact silence."""
        radius = 64
        first = receiver._cursor
        taps = _band_kernel(np.arange(-radius, radius+1), band)
        low, high = band
        # Exact response to a constant envelope away from the transition band.
        if min(abs(low), abs(high)) > 2/radius:
            taps[radius] += float(low < 0 < high) - taps.sum()
        result = np.zeros(count, dtype=complex)

        def filter_span(start, chunks):
            data = np.concatenate(chunks)
            begin, end = max(first, start), min(first+count, start+len(data))
            if begin < end:
                filtered = np.convolve(np.pad(data, radius, mode="edge"), taps, mode="valid")
                result[begin-first:end-first] = filtered[begin-start:end-start]

        chunks = []
        for tick, data in self._bursts:
            if tick >= first+count+radius:
                break
            left = max(tick, first-radius)
            right = min(tick+len(data), first+count+radius)
            if right <= left:
                continue
            if chunks and left != previous_end:
                filter_span(start, chunks)
                chunks = []
            if not chunks:
                start = left
            chunks.append(data[left-tick:right-tick])
            previous_end = right
        if chunks:
            filter_span(start, chunks)
        offset = (self.frequency - receiver.frequency) / receiver.rate
        return result * np.exp(2j*np.pi*offset*np.arange(first, first+count))

    def _sample_sinc(self, receiver, count, band=None):
        from .streaming import _fractional_weights
        radius = 64
        result = np.zeros(count, dtype=complex)
        offset = self.frequency - receiver.frequency
        if band is None and abs(offset) >= receiver.rate / 2:
            return result
        ratio = self.rate / receiver.rate
        taps = np.arange(-radius, radius + 1)
        for begin in range(0, count, 2048):
            stop = min(count, begin + 2048)
            clocks = np.arange(receiver._cursor + begin, receiver._cursor + stop)
            positions = clocks * ratio
            base = np.rint(positions).astype(np.int64)
            if band is None:
                weights = _fractional_weights(np, positions-base, radius)
            else:
                weights = _band_kernel((positions-base)[:, None] - taps, band)
            # Most clock-drift windows advance by exactly one TX sample.
            # Build the zero-extended span once and view overlapping windows
            # directly, retaining the original weights and summation order.
            left, right = int(base[0])-radius, int(base[-1])+radius+1
            if np.all(np.diff(base) == 1):
                span = np.zeros(right-left, dtype=complex)
                for start, data in self._bursts:
                    if start >= right:
                        break
                    lo, hi = max(start, left), min(start+len(data), right)
                    if lo < hi:
                        span[lo-left:hi-left] = data[lo-start:hi-start]
                samples = np.lib.stride_tricks.sliding_window_view(span, len(taps))
            else:
                indices = base[:, None] + taps
                samples = np.zeros(indices.shape, dtype=complex)
                for start, data in self._bursts:
                    if start >= right:
                        break
                    if start + len(data) <= left:
                        continue
                    valid = (indices >= start) & (indices < start + len(data))
                    samples[valid] = data[indices[valid] - start]
            result[begin:stop] = np.einsum("ij,ij->i", samples, weights)
            if offset:
                result[begin:stop] *= np.exp(2j*np.pi*(offset/receiver.rate)*clocks)
        return result

    def _sample_linear(self, receiver, count):
        """Legacy v1 linear interpolation and zero-extended gaps."""
        result = np.zeros(count, dtype=complex)
        offset = self.frequency - receiver.frequency
        if abs(offset) >= receiver.rate / 2:
            return result
        ratio = self.rate / receiver.rate
        first = receiver._cursor
        for start, data in self._bursts:
            stop = start + len(data)
            if start >= (first + count - 1) * ratio + 1:
                break
            if stop <= first * ratio:
                continue
            if ratio == 1:
                lo, hi = max(start, first), min(stop, first + count)
                result[lo-first:hi-first] = data[lo-start:hi-start]
            else:
                lo = max(first, math.floor(start / ratio) - 1)
                hi = min(first + count, math.ceil(stop / ratio) + 1)
                x = np.arange(lo, hi) * ratio - start
                # Linear interpolation with zero extension, including the
                # adjacent sample from the next contiguous burst if present.
                valid = (x > -1) & (x < len(data))
                i = np.floor(x[valid]).astype(np.int64)
                frac = x[valid] - i
                values = np.where(i >= 0, data[i] * (1 - frac), 0j)
                right = i + 1 < len(data)
                values[right] += data[i[right] + 1] * frac[right]
                result[lo - first:hi - first][valid] += values
        if offset:
            result *= np.exp(2j * np.pi * (offset / receiver.rate) * np.arange(first, first + count))
        return result

    def receive(self, count):
        """Read the next count samples, including silence, and advance this clock."""
        count = _integer(count, "count", 1)
        world = self.world
        world._started = True
        start = self.time
        total = np.zeros(count, dtype=complex)
        for link in world._links:
            if link.rx is not self:
                continue
            source = link.tx._sample(self, count)
            if link.active_noise is None and isinstance(link.channel, (channels.AWGN, channels.Rayleigh)):
                link.channel.set_reference_power(link.tx._legacy_power)
            iq = np.asarray(link.channel.process(source, sample_rate=self.rate, time=start,
                                                 rng=link.rng), dtype=complex)
            if iq.shape != total.shape or not np.isfinite(iq).all():
                raise ValueError("Channel must return one finite complex value per input sample")
            total += iq
            world._trace(f"{link.tx.name} → {self.name} · path {link.index + 1}",
                         start, self.rate, iq, "√mW")
        if self._device.half_duplex:
            for tick, data in self._bursts:
                lo = max(0, tick - self._cursor)
                hi = min(count, tick + len(data) - self._cursor)
                if lo < hi:
                    total[lo:hi] = 0
        world._trace(f"{self.name} · RX input", start, self.rate, total, "√mW")
        result = self._device.receive(total, time=start, rng=self._rx_rng)
        world._trace(f"{self.name} · RX output", start, self.rate, result, "FS")
        self._cursor += count
        world._advance(self.time)
        return result


class World:
    """Virtual radios, directional links and independent deterministic clocks."""

    def __init__(self, seed=0, *, trace_samples=16384, realtime=False, resampling="sinc", spectral_overlap=True):
        self.seed = _integer(seed, "seed")
        self.trace_samples = _integer(trace_samples, "trace_samples")
        self.realtime = realtime
        if resampling not in ("sinc", "linear"):
            raise ValueError("resampling must be sinc or linear")
        self.resampling = resampling
        if not isinstance(spectral_overlap, bool):
            raise ValueError("spectral_overlap must be boolean")
        self.spectral_overlap = spectral_overlap
        self._radios = {}
        self._links = []
        self.reset()

    def reset(self):
        """Rewind to zero, keeping radio handles, configurations and wiring."""
        self.time = 0.0
        self._origin = None
        self._deadline = None
        self._started = False
        self._traces = {}
        for radio in self._radios.values():
            radio._reset()
        for link in self._links:
            link.reset()
        return self

    def fork(self):
        """Copy the simulation including queued bursts, filter histories and RNGs."""
        copy = deepcopy(self)
        copy._origin = None
        return copy

    def __getitem__(self, name):
        return self._radios[name]

    def _check_setup(self):
        if self._started:
            raise RuntimeError("Call world.reset() before changing the topology or radio settings")

    def add_radio(self, model="ideal", name=None, **settings):
        self._check_setup()
        index = len(self._radios)
        device = devices.Device(model).configure(**settings)
        if name is None:
            name = f"{device.model}-{index + 1}"
        if not isinstance(name, str) or not name.strip() or name in self._radios:
            raise ValueError("Each radio needs a unique nonempty name")
        radio = VirtualRadio(self, name, device, index)
        self._radios[name] = radio
        return radio

    def connect(self, tx, rx, channel=None):
        """Add a directed path. Multiple incoming paths sum before the RX front end."""
        self._check_setup()
        if not all(isinstance(r, VirtualRadio) and r.world is self for r in (tx, rx)):
            raise ValueError("Both endpoints must belong to this world")
        if not tx._device.can_tx or not rx._device.can_rx:
            raise ValueError("Unsupported radio direction")
        channel = channels.Ideal() if channel is None else channel
        if isinstance(channel, channels.MIMO):
            raise TypeError("Use connect_mimo with lists of transmitters and receivers")
        if not callable(getattr(channel, "process", None)):
            raise TypeError("Channel must implement process(iq, *, sample_rate, time, rng)")
        link = _Link(tx, rx, deepcopy(channel), len(self._links))
        link.reset()
        self._links.append(link)

    def connect_mimo(self, transmitters, receivers, matrix):
        """Wire scalar paths indexed by [receiver, transmitter]."""
        tx, rx = list(transmitters), list(receivers)
        model = matrix if isinstance(matrix, channels.MIMO) else channels.MIMO(matrix)
        links = model.links
        if len(rx) != len(links) or len(tx) != len(links[0]):
            raise ValueError("Expected one matrix row per RX and one column per TX")
        if not all(isinstance(r, VirtualRadio) and r.world is self for r in tx + rx):
            raise ValueError("All antennas must belong to this world")
        if not all(r._device.can_tx for r in tx):
            raise ValueError("Cannot transmit from an RX-only device")
        for receiver, row in zip(rx, links):
            for transmitter, channel in zip(tx, row):
                self.connect(transmitter, receiver, channel)

    def _advance(self, instant):
        # A receiver's next sample may fall just beyond a requested run
        # boundary. Do not accumulate that rounding error across run() calls.
        if self._deadline is not None:
            instant = min(instant, self._deadline)
        if self.realtime and instant > self.time:
            if self._origin is None:
                self._origin = time.monotonic() - self.time
            time.sleep(max(0, self._origin + instant - time.monotonic()))
        self.time = max(self.time, instant)
        # Keep a burst only while a subscribed receiver can still consume it.
        limits = {}
        for link in self._links:
            limits[link.tx] = min(limits.get(link.tx, self.time), link.rx.time)
        for tx in self._radios.values():
            limit = limits.get(tx, self.time)
            if tx._device.half_duplex and any(link.rx is tx for link in self._links):
                limit = min(limit, tx.time)
            while tx._bursts:
                start, data = tx._bursts[0]
                # Retain finite interpolation support behind each receiver.
                history = 64 if any(
                    link.tx is tx and ((self.resampling == "sinc" and link.rx.rate != tx.rate)
                                       or (self.spectral_overlap and
                                           (link.rx.frequency != tx.frequency or tx.rate > link.rx.rate)))
                    for link in self._links) else 0
                if start + len(data) + history > limit * tx.rate:
                    break
                tx._bursts.popleft()

    def run(self, duration=None):
        """Read all connected receivers up to one deadline, returning IQ by name."""
        end = (max((r._tx_end / r.rate for r in self._radios.values()), default=0)
               if duration is None else self.time + _seconds(duration))
        receivers = dict.fromkeys(link.rx for link in self._links)
        result = {}
        self._deadline = end
        try:
            for rx in receivers:
                count = _tick(end, rx.rate) - rx._cursor
                result[rx.name] = rx.receive(count) if count > 0 else np.empty(0, complex)
            if receivers and end > self.time:
                self._advance(end)
        finally:
            self._deadline = None
        return result

    def stream(self, block_size, *, blocks=None):
        """Yield synchronized blocks by name. Requires equal physical RX rates."""
        size = _integer(block_size, "block_size", 1)
        if blocks is not None:
            blocks = _integer(blocks, "blocks")
        receivers = dict.fromkeys(link.rx for link in self._links)
        if len({(rx.rate, rx.time) for rx in receivers}) != 1:
            raise ValueError("Expected connected receivers with aligned clocks")
        while blocks is None or blocks > 0:
            yield {rx.name: rx.receive(size) for rx in receivers}
            if blocks is not None:
                blocks -= 1

    def _trace(self, name, start, rate, iq, unit):
        if not self.trace_samples:
            return
        previous = self._traces.get(name)
        if previous and len(iq) < self.trace_samples:
            gap = round((start - previous["start"]) * rate) - len(previous["iq"])
            remaining = self.trace_samples - len(iq)
            if 0 <= gap < remaining:
                history = previous["iq"][-(remaining - gap):]
                start -= (len(history) + gap) / rate
                iq = np.concatenate((history, np.zeros(gap, complex), iq))
        cut = max(0, len(iq) - self.trace_samples)
        self._traces[name] = dict(name=name, start=start + cut / rate,
                                  sample_rate=rate, iq=iq[cut:].copy(), unit=unit)

    def inspect(self):
        """Return an independent snapshot with bounded IQ traces and model counters."""
        return dict(seed=self.seed, time=self.time,
                    radios=[dict(name=r.name, **r._device.to_dict(), stats=r.stats)
                            for r in self._radios.values()],
                    links=[dict(tx=l.tx.name, rx=l.rx.name, channel=type(l.template).__name__)
                           for l in self._links],
                    traces=deepcopy(list(self._traces.values())))

    def launch_gui(self, path="fluxbench-world.html", *, open_browser=True):
        """Write an offline, interactive capture. No local server is required."""
        from .world_view import render
        output = render(self.inspect(), path)
        if open_browser:
            import webbrowser
            webbrowser.open(output.resolve().as_uri())
        return output

    def live_gui(self):
        """Context manager for an opt-in, read-only loopback inspector."""
        from .world_view import monitor
        return monitor(self)

    def save(self, path):
        """Save the scenario configuration, excluding user code, samples and state."""
        links = []
        for link in self._links:
            model = link.template
            if isinstance(model, MovingLink):
                config = dict(type="MovingLink", **model.to_dict())
            elif type(model).__module__ == channels.__name__ and hasattr(model, "to_dict"):
                config = model.to_dict()
                if isinstance(model, channels.TappedDelayLine):
                    # Make the old linear default explicit on migration.
                    config["interpolation"] = model.interpolation
            else:
                raise ValueError("Only built-in propagation models can be saved")
            links.append(dict(tx=link.tx.name, rx=link.rx.name, channel=config))
        version = "fluxbench.world.v4"
        # Re-export existing v3 HDL scenarios byte for byte for manifest replay.
        if getattr(self, "_loaded_v3", False) and not any(
                link["channel"].get("snr_mode") == "active" for link in links):
            version = "fluxbench.world.v3"
        scenario = dict(format=version, seed=self.seed, resampling=self.resampling,
                        radios={r.name: r._device.to_dict() for r in self._radios.values()},
                        links=links)
        if self.spectral_overlap:
            scenario["spectral_overlap"] = True
        path = Path(path)
        path.write_text(json.dumps(scenario, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        return path

    @classmethod
    def load(cls, path, **options):
        """Construct a fresh world using only registered data-only model types."""
        return cls.from_dict(json.loads(Path(path).read_text(encoding="utf-8")), **options)

    @classmethod
    def from_dict(cls, data, **options):
        """Load an embedded World with the same version defaults as a saved file."""
        scenario = deepcopy(data)
        if scenario.get("format") not in ("fluxbench.world.v1", "fluxbench.world.v2", "fluxbench.world.v3", "fluxbench.world.v4"):
            raise ValueError("Unsupported RF World format")
        legacy = scenario["format"] == "fluxbench.world.v1"
        options.setdefault("resampling", scenario.get("resampling", "linear" if legacy else "sinc"))
        options.setdefault("spectral_overlap", scenario.get("spectral_overlap", False))
        world = cls(seed=scenario["seed"], **options)
        world._loaded_v3 = scenario["format"] == "fluxbench.world.v3"
        for name, config in scenario["radios"].items():
            if legacy:
                config.setdefault("carrier_ppm", 0)
            world.add_radio(name=name, **config)
        for link in scenario["links"]:
            payload = link["channel"]
            if payload["type"] == "MovingLink":
                payload.pop("type")
                model = MovingLink.from_dict(payload)
            else:
                if legacy or world._loaded_v3:
                    def legacy_noise(p):
                        if p["type"] in ("AWGN", "Rayleigh", "Rician"):
                            mode = "fixed" if p["type"] == "AWGN" else "average"
                            p.setdefault("snr_mode", "instantaneous" if legacy else mode)
                        if p["type"] == "MIMO":
                            for row in p["matrix"]:
                                for child in row:
                                    legacy_noise(child)
                    legacy_noise(payload)
                model = channels.from_dict(payload, legacy_defaults=scenario["format"] in ("fluxbench.world.v1", "fluxbench.world.v2"))
            world.connect(world[link["tx"]], world[link["rx"]], model)
        return world
