"""Packet round-trip ranging between virtual USRPs in a tunnel."""

from dataclasses import dataclass
from math import cos, hypot, isfinite, pi, sin
from typing import Optional

import numpy as np

from .channels import AWGN, TappedDelayLine
from .devices import Device


LIGHT_SPEED = 299_792_458.0


@dataclass(frozen=True)
class TunnelPath:
    """One propagation path at a given vehicle position."""

    kind: str
    length_m: float
    coefficient: complex

    @property
    def delay_s(self):
        return self.length_m / LIGHT_SPEED


@dataclass(frozen=True)
class Tunnel:
    """Centered antennas at equal height in a straight or circular tunnel."""

    width_m: float = 6.0
    height_m: float = 4.5
    antenna_height_m: float = 1.5
    bend_radius_m: Optional[float] = None
    wall_reflection: float = -0.65
    nlos_loss_db: float = 18.0

    def __post_init__(self):
        if not (isfinite(self.width_m) and self.width_m > 0):
            raise ValueError("width_m must be finite and positive")
        if not (isfinite(self.height_m) and 0 < self.antenna_height_m < self.height_m):
            raise ValueError("antenna height must be between the floor and ceiling")
        if self.bend_radius_m is not None and not (
            isfinite(self.bend_radius_m) and self.bend_radius_m > self.width_m / 2
        ):
            raise ValueError("bend_radius_m must be finite and greater than half the width")
        if not (-1 <= self.wall_reflection <= 1):
            raise ValueError("wall_reflection must be between -1 and 1")
        if not (isfinite(self.nlos_loss_db) and self.nlos_loss_db >= 0):
            raise ValueError("nlos_loss_db must be finite and nonnegative")

    def _separation(self, along_m):
        if not (isfinite(along_m) and along_m > 0):
            raise ValueError("along_m must be finite and positive")
        radius = self.bend_radius_m
        if radius is None:
            return along_m, True
        angle = along_m / radius
        if angle > pi:
            raise ValueError("the circular tunnel model supports bends up to 180 degrees")
        return 2 * radius * sin(angle / 2), radius * cos(angle / 2) >= radius - self.width_m / 2

    def paths(self, along_m, carrier_hz):
        """Return the snapshot's absolute path lengths and complex voltage gains."""
        if not (isfinite(carrier_hz) and carrier_hz > 0):
            raise ValueError("carrier_hz must be finite and positive")
        separation, los = self._separation(along_m)
        wall = self.wall_reflection
        if los:
            reflection_base = separation
            side_kind = "side wall pair"
            routes = [("direct", separation, 1.0)]
            if self.bend_radius_m is not None:
                # The outer-wall specular point is at the midpoint angle.
                radius = self.bend_radius_m
                half_angle = along_m / (2 * radius)
                side_length = 2 * hypot(separation / 2,
                                        self.width_m / 2 + 2 * radius * sin(half_angle / 2) ** 2)
                side_kind = "outer wall"
                side_gain = wall
            else:
                side_length = hypot(along_m, self.width_m)
                side_gain = 2 * wall
            routes.append((side_kind, side_length, side_gain))
            gain = 1.0
        else:
            # Guided energy follows the bend. The side echo represents an extra
            # wall traverse rather than an exact specular ray in the curved guide.
            reflection_base = along_m
            routes = [("bend", along_m, 1.0),
                      ("bend wall echo", along_m + self.width_m, wall)]
            gain = 10 ** (-self.nlos_loss_db / 20)

        routes.extend([
            ("floor", hypot(reflection_base, 2 * self.antenna_height_m), wall),
            ("ceiling", hypot(reflection_base, 2 * (self.height_m - self.antenna_height_m)), wall),
        ])
        wavelength = LIGHT_SPEED / carrier_hz
        return tuple(
            TunnelPath(kind, length, gain * reflection * wavelength / (4 * pi * length)
                       * np.exp(-2j * pi * (length / wavelength % 1)))
            for kind, length, reflection in routes if reflection
        )


@dataclass(frozen=True)
class RTTMeasurement:
    time_s: float
    along_m: float
    separation_m: float
    line_of_sight: bool
    outbound_s: float
    inbound_s: float
    turnaround_s: float

    @property
    def measured_rtt_s(self):
        return self.outbound_s + self.turnaround_s + self.inbound_s

    @property
    def geometric_rtt_s(self):
        return self.turnaround_s + 2 * self.separation_m / LIGHT_SPEED

    @property
    def estimated_range_m(self):
        return (self.measured_rtt_s - self.turnaround_s) * LIGHT_SPEED / 2

    @property
    def range_bias_m(self):
        return self.estimated_range_m - self.separation_m


def _arrival_delay(probe, paths, tx, rx, noise, rng, time):
    sample_rate = tx.sample_rate
    delays = [path.delay_s for path in paths]
    channel = TappedDelayLine(delays, [path.coefficient for path in paths])
    tail_samples = channel.tail_samples(sample_rate) + 2
    # Include a leading guard so the zero-delay peak also has two neighbors.
    waveform = np.pad(probe, (1, tail_samples))
    waveform = tx.transmit(waveform, time=time, rng=rng)
    received = channel.process(waveform, sample_rate=sample_rate, time=time, rng=rng)
    if noise is not None:
        received = noise.process(received, sample_rate=sample_rate, time=time, rng=rng)
    received = rx.receive(received, time=time, rng=rng)
    if not received.any():
        raise ValueError("No signal at the ADC. Check the link budget or increase RX gain.")
    correlation = np.abs(np.correlate(received, probe, mode="valid"))
    peak = int(np.argmax(correlation))
    if 0 < peak < len(correlation) - 1:
        left, middle, right = correlation[peak - 1:peak + 2]
        curvature = 2 * (left - 2 * middle + right)
        if curvature:
            peak += (left - right) / curvature
    return max(0.0, (peak - 1 - channel.latency_samples) / sample_rate)


def simulate_approach(tunnel, *, start_m=110.0, end_m=10.0, speed_m_s=12.0,
                      snapshots=11, carrier_hz=2.45e9, sample_rate=100e6,
                      turnaround_s=20e-6, snr_db=30.0, seed=42, model="x310",
                      rx_full_scale_dbm=-46.0):
    """Range from independent request and reply correlations at frozen positions."""
    if not (isfinite(speed_m_s) and speed_m_s > 0):
        raise ValueError("speed_m_s must be finite and positive")
    if not (isfinite(sample_rate) and sample_rate > 0):
        raise ValueError("sample_rate must be finite and positive")
    if not (isfinite(turnaround_s) and turnaround_s >= 0):
        raise ValueError("turnaround_s must be finite and nonnegative")
    if not isinstance(snapshots, (int, np.integer)) or snapshots < 2:
        raise ValueError("snapshots must be an integer of at least two")
    if not start_m > end_m:
        raise ValueError("start_m must exceed end_m for an approach")
    tunnel._separation(start_m)
    tunnel._separation(end_m)

    if not (isfinite(carrier_hz) and carrier_hz > 0):
        raise ValueError("carrier_hz must be finite and positive")

    # Use the same calibrated reference levels at both ends. Channel AWGN
    # supplies the noise budget, so do not add device thermal noise again.
    settings = dict(frequency=carrier_hz, sample_rate=sample_rate, clock_ppm=0,
                    tx_full_scale_dbm=0, rx_full_scale_dbm=rx_full_scale_dbm,
                    noise_figure_db=None)
    mobile = Device(model).configure(**settings)
    fixed = Device(model).configure(**settings)
    rng = np.random.default_rng(seed)
    symbols = rng.integers(0, 4, size=(2, 255))
    request, reply = np.exp(0.5j * pi * symbols)
    # Set the same absolute noise floor for both geometries at a given start.
    reference_gain = LIGHT_SPEED / (4 * pi * start_m * carrier_hz)
    noise = None if snr_db is None else AWGN(snr_db, signal_power=reference_gain ** 2)
    measurements = []
    for along_m in np.linspace(start_m, end_m, snapshots):
        separation, los = tunnel._separation(along_m)
        paths = tunnel.paths(along_m, carrier_hz)
        time = (start_m - along_m) / speed_m_s
        outbound = _arrival_delay(request, paths, mobile, fixed, noise, rng, time)
        inbound = _arrival_delay(reply, paths, fixed, mobile, noise, rng,
                                 time + outbound + turnaround_s)
        measurements.append(RTTMeasurement(
            time, along_m, separation, los,
            outbound, inbound, turnaround_s,
        ))
    return tuple(measurements)
