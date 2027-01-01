"""Streaming complex baseband propagation models for FluxBench."""

from collections import deque
from copy import deepcopy
import warnings
from math import ceil, isfinite
from typing import Any, Dict

import numpy as np


_LIGHT_SPEED = 299_792_458.0


def _finite(value, name, minimum=None):
    value = float(value)
    if not isfinite(value) or (minimum is not None and value < minimum):
        raise ValueError(f"{name} must be finite" + ("" if minimum is None else f" and >= {minimum}"))
    return value


def _positive(value, name):
    value = _finite(value, name)
    if value <= 0:
        raise ValueError(f"{name} must be positive")
    return value


def _input(iq, sample_rate, time):
    iq = np.asarray(iq, dtype=np.complex128)
    if iq.ndim != 1:
        raise ValueError("IQ must be a one-dimensional array")
    return iq, _positive(sample_rate, "sample_rate"), _finite(time, "time")


def _complex_normal(rng, shape):
    pairs = rng.standard_normal((*shape, 2))
    # NumPy draws fresh contiguous float64 I/Q pairs in sample order.
    # Other RNG providers may return borrowed or differently laid-out data.
    if type(rng) in (np.random.Generator, np.random.RandomState):
        noise = pairs.view(np.complex128).reshape(shape)
        noise /= np.sqrt(2.0)
        return noise
    return (pairs[..., 0] + 1j * pairs[..., 1]) / np.sqrt(2.0)


class _Channel:
    def to_dict(self) -> Dict[str, Any]:
        """Return JSON-compatible model parameters without streaming state."""
        return {"type": type(self).__name__, **deepcopy(self._config)}


class Ideal(_Channel):
    """Pass through complex samples as an independent array."""

    _config = {}

    def process(self, iq, *, sample_rate, time, rng):
        return _input(iq, sample_rate, time)[0].copy()


def _active_power(iq, source=None):
    """Mean output power at indices carrying nonzero input samples."""
    active = np.asarray(iq if source is None else source) != 0
    values = np.asarray(iq)[active]
    return float(np.mean(np.abs(values) ** 2)) if values.size else 0.0


def convert_snr(db, modulation, source, target, samples_per_symbol=1):
    """Convert dB between complex sample SNR, Es/N0 and modulation-bit Eb/N0.

    For OFDM use FFT size / number of active bins as samples_per_symbol,
    excluding CP and training overhead. Use log2(M) coded bits per symbol.
    """
    if (isinstance(modulation, bool) or not isinstance(modulation, (int, np.integer))
            or modulation < 2 or bin(int(modulation)).count("1") != 1):
        raise ValueError("modulation must be a power of two >= 2")
    factors = {"esn0": 1, "ebn0": int(modulation).bit_length() - 1,
               "snr": _positive(samples_per_symbol, "samples_per_symbol")}
    if source not in factors or target not in factors:
        raise ValueError("energy units must be snr, esn0 or ebn0")
    return _finite(db, "db") + 10 * np.log10(factors[source]) - 10 * np.log10(factors[target])


class AWGN(_Channel):
    """Add circular complex Gaussian noise with the requested complex sample power SNR."""

    def __init__(self, snr_db=30.0, *, signal_power=None, snr_mode="active"):
        self.snr_db = _finite(snr_db, "snr_db")
        self.signal_power = None if signal_power is None else _finite(signal_power, "signal_power", 0)
        if snr_mode not in ("active", "fixed", "average", "instantaneous"):
            raise ValueError("snr_mode must be active, fixed, average or instantaneous")
        if snr_mode != "active" and self.signal_power is None:
            warnings.warn(f"Legacy snr_mode={snr_mode!r} can change payload SNR. "
                          "Use active mode or specify signal_power.", stacklevel=2)
        self.snr_mode = snr_mode
        self._scheduled_by_world = False
        self._changes = deque()
        self._power = 0.0
        self._reference_power = None
        self._config = {"snr_db": self.snr_db, "signal_power": self.signal_power, "snr_mode": snr_mode}

    def _schedule(self, tick, power):
        if power > 0:
            self._changes.append((tick, power))

    def _window(self, start, count):
        """Apply burst changes on the RX clock, independent of read boundaries."""
        while self._changes and self._changes[0][0] <= start:
            _, self._power = self._changes.popleft()
        if not self._changes or self._changes[0][0] >= start + count:
            return self._power
        powers = np.empty(count)
        pos = 0
        while self._changes and self._changes[0][0] < start + count:
            tick, power = self._changes.popleft()
            powers[pos:tick-start] = self._power
            pos, self._power = tick-start, power
        powers[pos:] = self._power
        return powers

    def set_reference_power(self, power):
        """Freeze the average signal-reference power once for a link."""
        if self._reference_power is None and power is not None and power > 0:
            self._reference_power = _finite(power, "reference power", 0)

    def process(self, iq, *, sample_rate, time, rng):
        return self._add_noise(iq, sample_rate=sample_rate, time=time, rng=rng, source=iq)

    def _add_noise(self, iq, *, sample_rate, time, rng, source, gain=1.0, latency=0):
        iq, sample_rate, time = _input(iq, sample_rate, time)
        if not iq.size:
            return iq.copy()
        power = self.signal_power
        if power is None and self.snr_mode == "active":
            start = round(time * sample_rate)
            if not self._scheduled_by_world:
                self._schedule(start + latency, _active_power(source))
            power = self._window(start, iq.size) * gain
        if power is None and self.snr_mode == "fixed":
            power = 1.0
        if power is None:
            power = self._reference_power if self.snr_mode == "average" else None
        if power is None:
            power = np.mean(np.abs(iq) ** 2)
            if self.snr_mode == "average":
                self.set_reference_power(power)
        noise = _complex_normal(rng, iq.shape)
        noise *= np.sqrt(power) * 10.0 ** (-self.snr_db / 20)
        return np.add(iq, noise, out=noise)


class _DelayHistory:
    def __init__(self):
        self.samples = np.empty(0, dtype=np.complex128)
        self.sample_rate = None
        self.end_time = None

    def prepare(self, iq, sample_rate, time, max_delay):
        if self.sample_rate == sample_rate and self.end_time is not None:
            gap = (time - self.end_time) * sample_rate
            # Keep delay state for adjacent blocks. Fill idle sample times with zero.
            if gap < -0.5 or gap >= max_delay > 0:
                self.samples = self.samples[:0]
            elif gap >= 0.5 and max_delay:
                self.samples = np.concatenate((self.samples, np.zeros(round(gap), dtype=np.complex128)))
        else:
            self.samples = self.samples[:0]
        offset = len(self.samples)
        combined = np.concatenate((self.samples, iq))
        self.samples = combined[-max_delay:].copy() if max_delay else combined[:0].copy()
        self.sample_rate = sample_rate
        self.end_time = time + len(iq) / sample_rate
        return combined, np.arange(offset, offset + len(iq))

    @staticmethod
    def read(samples, indices, delay):
        whole = int(delay)
        fraction = delay - whole
        indices = indices - whole
        newer = np.where(indices >= 0, samples[np.maximum(indices, 0)], 0)
        if not fraction:
            return newer
        previous = np.where(indices > 0, samples[np.maximum(indices - 1, 0)], 0)
        return (1 - fraction) * newer + fraction * previous

    @staticmethod
    def read_bandlimited(samples, indices, delay, radius):
        """Read a causal finite sinc with a common delay of radius samples."""
        from .streaming import _fractional_weights
        whole = int(delay)
        fraction = delay - whole
        if not fraction:
            return _DelayHistory.read(samples, indices, whole + radius)
        taps = np.arange(-radius, radius+1)
        weights = _fractional_weights(np, [-fraction], radius)[0]
        result = np.empty(len(indices), dtype=np.complex128)
        # Bound temporary matrix size independent of input block size.
        for begin in range(0,len(indices),2048):
            end = min(begin+2048,len(indices))
            points = indices[begin:end,None] - whole - radius + taps
            values = np.where(points >= 0, samples[np.maximum(points,0)], 0)
            result[begin:end] = np.einsum("ij,j->i",values,weights)
        return result


class _DiffuseFading:
    """Gaussian fading approximating the classical Doppler spectrum."""

    def __init__(self):
        self.weights = None
        self.start_time = None

    def values(self, times, path_count, doppler_hz, rng):
        if self.weights is None:
            self.weights = _complex_normal(rng, (path_count, 16)) / 4
            self.start_time = times[0]
        if not doppler_hz:
            return self.weights.sum(axis=1)[:, None]
        offsets = doppler_hz * np.cos((np.arange(16) + 0.5) * np.pi / 16)
        phase = np.exp(2j * np.pi * offsets[:, None] * (times - self.start_time))
        return self.weights @ phase


class TappedDelayLine(_Channel):
    """Sum complex weighted, optionally Rayleigh-faded, delayed paths."""

    def __init__(self, delays, gains, *, path_loss_db=0.0, doppler_hz=None, interpolation=None):
        self.delays = np.asarray(delays, dtype=np.float64).copy()
        self.gains = np.asarray(gains, dtype=np.complex128).copy()
        if self.delays.ndim != 1 or not self.delays.size or self.gains.shape != self.delays.shape:
            raise ValueError("delays and gains must be nonempty one-dimensional arrays of equal length")
        if not np.all(np.isfinite(self.delays)) or np.any(self.delays < 0):
            raise ValueError("delays must be finite and nonnegative")
        if not np.all(np.isfinite(self.gains)):
            raise ValueError("gains must be finite")
        self.path_loss_db = _finite(path_loss_db, "path_loss_db")
        self.doppler_hz = None if doppler_hz is None else _finite(doppler_hz, "doppler_hz", 0)
        if interpolation is None:
            interpolation = "bandlimited" if np.any(self.delays) else "linear"
        if interpolation not in ("linear", "bandlimited"):
            raise ValueError("interpolation must be linear or bandlimited")
        self.interpolation = interpolation
        self._history = _DelayHistory()
        self._fading = _DiffuseFading()
        self._config = {
            "delays": self.delays.tolist(),
            "gains": [[gain.real, gain.imag] for gain in self.gains],
            "path_loss_db": self.path_loss_db,
            "doppler_hz": self.doppler_hz,
        }
        if self.interpolation != "linear":
            self._config["interpolation"] = self.interpolation

    @property
    def latency_samples(self):
        """Added deterministic algorithmic delay; all paths share it."""
        return 64 if self.interpolation == "bandlimited" else 0

    def tail_samples(self, sample_rate):
        """Feed this many consecutive zero samples after the final input to drain all taps."""
        sample_rate = _positive(sample_rate, "sample_rate")
        return ceil(float(self.delays.max()) * sample_rate) + 2*self.latency_samples

    def _coefficients(self, times, rng):
        gains = self.gains[:, None]
        if self.doppler_hz is None:
            return gains
        return gains * self._fading.values(times, len(gains), self.doppler_hz, rng)

    def process(self, iq, *, sample_rate, time, rng):
        iq, sample_rate, time = _input(iq, sample_rate, time)
        if not iq.size:
            return iq.copy()
        delays = self.delays * sample_rate
        samples, indices = self._history.prepare(iq, sample_rate, time, self.tail_samples(sample_rate))
        times = time + np.arange(len(iq)) / sample_rate
        coefficients = self._coefficients(times, rng)
        output = np.zeros_like(iq)
        for delay, coefficient in zip(delays, coefficients):
            delayed = (self._history.read_bandlimited(samples, indices, delay, self.latency_samples)
                       if self.latency_samples else self._history.read(samples, indices, delay))
            output += coefficient * delayed
        return output * 10.0 ** (-self.path_loss_db / 20)


class Rayleigh(TappedDelayLine):
    """Unit mean-power diffuse fading with an optional two-path power profile."""

    def __init__(self, *, doppler_hz=0.0, delay_spread=0.0, path_loss_db=0.0, snr_db=None, signal_power=None, snr_mode="active", interpolation=None):
        self.delay_spread = _finite(delay_spread, "delay_spread", 0)
        delays = [0.0, 2 * self.delay_spread] if self.delay_spread else [0.0]
        gains = [1 / np.sqrt(len(delays))] * len(delays)
        super().__init__(delays, gains, doppler_hz=_finite(doppler_hz, "doppler_hz", 0),
                         path_loss_db=path_loss_db, interpolation=interpolation)
        self._noise = None if snr_db is None else AWGN(snr_db, signal_power=signal_power, snr_mode=snr_mode)
        self._config = {
            "doppler_hz": self.doppler_hz,
            "delay_spread": self.delay_spread,
            "path_loss_db": self.path_loss_db,
            "snr_db": None if self._noise is None else self._noise.snr_db,
            "signal_power": signal_power,
            "snr_mode": snr_mode,
        }
        if self.interpolation != "linear":
            self._config["interpolation"] = self.interpolation

    def set_reference_power(self, power):
        if self._noise is not None and power is not None:
            self._noise.set_reference_power(power * 10.0 ** (-self.path_loss_db / 10))

    def process(self, iq, *, sample_rate, time, rng):
        output = super().process(iq, sample_rate=sample_rate, time=time, rng=rng)
        if self._noise is not None:
            if self._noise.snr_mode == "average" and np.size(iq):
                self.set_reference_power(np.mean(np.abs(iq) ** 2))
            output = self._noise._add_noise(output, sample_rate=sample_rate, time=time, rng=rng,
                                         source=iq, gain=10.0 ** (-self.path_loss_db / 10),
                                         latency=self.latency_samples)
        return output


class Rician(Rayleigh):
    """Diffuse Gaussian fading plus a specular path at zero delay."""

    def __init__(self, k_factor_db=6.0, *, doppler_hz=0.0, delay_spread=0.0,
                 path_loss_db=0.0, snr_db=None, signal_power=None, snr_mode="active", interpolation=None):
        super().__init__(doppler_hz=doppler_hz, delay_spread=delay_spread,
                         path_loss_db=path_loss_db, snr_db=snr_db, signal_power=signal_power, snr_mode=snr_mode, interpolation=interpolation)
        self.k_factor_db = _finite(k_factor_db, "k_factor_db")
        # Logistic split, computed without exponentiating a positive value.
        ratio = 10.0 ** (-abs(self.k_factor_db) / 10)
        diffuse_power = (ratio if self.k_factor_db >= 0 else 1) / (1 + ratio)
        self._diffuse_amplitude = np.sqrt(diffuse_power)
        self._los_amplitude = np.sqrt(1 - diffuse_power)
        self._config["k_factor_db"] = self.k_factor_db

    def _coefficients(self, times, rng):
        coefficients = self._diffuse_amplitude * super()._coefficients(times, rng)
        coefficients[0] += self._los_amplitude
        return coefficients


class Nakagami(_Channel):
    """Nakagami-m amplitude with uniform phase and discrete coherence intervals."""

    def __init__(self, m=1.0, *, omega=1.0, doppler_hz=0.0, path_loss_db=0.0):
        self.m = _finite(m, "m", 0.5)
        self.omega = _positive(omega, "omega")
        self.doppler_hz = _finite(doppler_hz, "doppler_hz", 0)
        self.path_loss_db = _finite(path_loss_db, "path_loss_db")
        self._interval = None
        self._coefficient = None
        self._config = {"m": self.m, "omega": self.omega, "doppler_hz": self.doppler_hz,
                        "path_loss_db": self.path_loss_db}

    def process(self, iq, *, sample_rate, time, rng):
        iq, sample_rate, time = _input(iq, sample_rate, time)
        if not iq.size:
            return iq.copy()
        times = time + np.arange(len(iq)) / sample_rate
        intervals = np.floor(times * (2 * self.doppler_hz))
        bounds = np.r_[0, np.flatnonzero(np.diff(intervals)) + 1, len(iq)]
        output = np.empty_like(iq)
        for start, stop in zip(bounds[:-1], bounds[1:]):
            if self._interval != intervals[start]:
                amplitude = np.sqrt(rng.gamma(self.m, self.omega / self.m))
                self._coefficient = amplitude * np.exp(2j * np.pi * rng.random())
                self._interval = intervals[start]
            output[start:stop] = iq[start:stop] * self._coefficient
        return output * 10.0 ** (-self.path_loss_db / 20)


class MeasuredImpulse(_Channel):
    """Convolve with a uniformly sampled complex impulse response."""

    def __init__(self, impulse_response, *, sample_rate=None):
        impulse = np.asarray(impulse_response, dtype=np.complex128).copy()
        if impulse.ndim != 1 or not impulse.size or not np.all(np.isfinite(impulse)):
            raise ValueError("impulse_response must be a nonempty one-dimensional finite array")
        self.impulse_response = impulse
        self.sample_rate = None if sample_rate is None else _positive(sample_rate, "sample_rate")
        self._history = _DelayHistory()
        self._config = {
            "impulse_response": [[tap.real, tap.imag] for tap in impulse],
            "sample_rate": self.sample_rate,
        }

    def process(self, iq, *, sample_rate, time, rng):
        iq, sample_rate, time = _input(iq, sample_rate, time)
        if self.sample_rate is not None and self.sample_rate != sample_rate:
            raise ValueError("IQ sample rate must match the measured impulse sample rate")
        if not iq.size:
            return iq.copy()
        samples, indices = self._history.prepare(iq, sample_rate, time, len(self.impulse_response) - 1)
        return np.convolve(samples, self.impulse_response)[indices]


class FreeSpace(TappedDelayLine):
    """Fixed-distance free-space path using the Friis amplitude and carrier phase."""

    def __init__(self, distance_m, carrier_hz, *, tx_gain_db=0.0, rx_gain_db=0.0, interpolation=None):
        self.distance_m = _positive(distance_m, "distance_m")
        self.carrier_hz = _positive(carrier_hz, "carrier_hz")
        tx_gain_db = _finite(tx_gain_db, "tx_gain_db")
        rx_gain_db = _finite(rx_gain_db, "rx_gain_db")
        delay = self.distance_m / _LIGHT_SPEED
        wavelength = _LIGHT_SPEED / self.carrier_hz
        path_loss_db = 20 * np.log10(4 * np.pi * self.distance_m / wavelength)
        phase = np.exp(-2j * np.pi * (delay * self.carrier_hz % 1))
        super().__init__([delay], [phase], path_loss_db=path_loss_db - tx_gain_db - rx_gain_db, interpolation=interpolation)
        self._config = {"distance_m": self.distance_m, "carrier_hz": self.carrier_hz,
                        "tx_gain_db": tx_gain_db, "rx_gain_db": rx_gain_db}
        if self.interpolation != "linear":
            self._config["interpolation"] = self.interpolation

    @classmethod
    def from_positions(cls, tx_position, rx_position, carrier_hz, **kwargs):
        tx = np.asarray(tx_position, dtype=float)
        rx = np.asarray(rx_position, dtype=float)
        if tx.shape != (3,) or rx.shape != (3,):
            raise ValueError("positions must each be XYZ coordinates in meters")
        return cls(np.linalg.norm(tx - rx), carrier_hz, **kwargs)


# Normalized excess delays and per-tap powers in dB from 3GPP TR 38.901 §7.7.2.
_TDL_PROFILES = {
    "TDL-A": (
        (0.0, 0.3819, 0.4025, 0.5868, 0.4610, 0.5375, 0.6708, 0.5750,
         0.7618, 1.5375, 1.8978, 2.2242, 2.1718, 2.4942, 2.5119, 3.0582,
         4.0810, 4.4579, 4.5695, 4.7966, 5.0066, 5.3043, 9.6586),
        (-13.4, 0.0, -2.2, -4.0, -6.0, -8.2, -9.9, -10.5, -7.5, -15.9,
         -6.6, -16.7, -12.4, -15.2, -10.8, -11.3, -12.7, -16.2, -18.3,
         -18.9, -16.6, -19.9, -29.7),
    ),
    "TDL-B": (
        (0.0, 0.1072, 0.2155, 0.2095, 0.2870, 0.2986, 0.3752, 0.5055,
         0.3681, 0.3697, 0.5700, 0.5283, 1.1021, 1.2756, 1.5474, 1.7842,
         2.0169, 2.8294, 3.0219, 3.6187, 4.1067, 4.2790, 4.7834),
        (0.0, -2.2, -4.0, -3.2, -9.8, -1.2, -3.4, -5.2, -7.6, -3.0,
         -8.9, -9.0, -4.8, -5.7, -7.5, -1.9, -7.6, -12.2, -9.8,
         -11.4, -14.9, -9.2, -11.3),
    ),
    "TDL-C": (
        (0.0, 0.2099, 0.2219, 0.2329, 0.2176, 0.6366, 0.6448, 0.6560,
         0.6584, 0.7935, 0.8213, 0.9336, 1.2285, 1.3083, 2.1704, 2.7105,
         4.2589, 4.6003, 5.4902, 5.6077, 6.3065, 6.6374, 7.0427, 8.6523),
        (-4.4, -1.2, -3.5, -5.2, -2.5, 0.0, -2.2, -3.9, -7.4, -7.1,
         -10.7, -11.1, -5.1, -6.8, -8.7, -13.2, -13.9, -13.9, -15.8,
         -17.1, -16.0, -15.7, -21.6, -22.8),
    ),
    "TDL-D": (
        (0.0, 0.0, 0.035, 0.612, 1.363, 1.405, 1.804, 2.596,
         1.775, 4.042, 7.937, 9.424, 9.708, 12.525),
        (-0.2, -13.5, -18.8, -21.0, -22.8, -17.9, -20.1, -21.9,
         -22.9, -27.8, -23.6, -24.8, -30.0, -27.7),
    ),
    "TDL-E": (
        (0.0, 0.0, 0.5133, 0.5440, 0.5630, 0.5440, 0.7112, 1.9092,
         1.9293, 1.9589, 2.6426, 3.7136, 5.4524, 12.0034, 20.6519),
        (-0.03, -22.03, -15.8, -18.1, -19.8, -22.9, -22.4, -18.6,
         -20.8, -22.6, -22.3, -25.6, -20.2, -29.8, -29.2),
    ),
}


class TDLProfile(TappedDelayLine):
    """Apply a 3GPP TR 38.901 TDL-A through TDL-E power-delay profile."""

    def __init__(self, profile="TDL-A", *, delay_spread=100e-9, doppler_hz=0.0, path_loss_db=0.0, interpolation=None):
        profile = profile.upper()
        if profile in ("A", "B", "C", "D", "E"):
            profile = "TDL-" + profile
        if profile not in _TDL_PROFILES:
            raise ValueError("profile must be TDL-A through TDL-E")
        self.profile = profile
        self.delay_spread = _finite(delay_spread, "delay_spread", 0)
        delays, power_db = _TDL_PROFILES[profile]
        powers = np.power(10.0, np.asarray(power_db) / 10)
        super().__init__(np.asarray(delays) * self.delay_spread, np.sqrt(powers / powers.sum()),
                         doppler_hz=_finite(doppler_hz, "doppler_hz", 0), path_loss_db=path_loss_db, interpolation=interpolation)
        self._config = {"profile": profile, "delay_spread": self.delay_spread,
                        "doppler_hz": self.doppler_hz, "path_loss_db": self.path_loss_db}
        if self.interpolation != "linear":
            self._config["interpolation"] = self.interpolation
        self._specular = profile in ("TDL-D", "TDL-E")

    def _coefficients(self, times, rng):
        if not self._specular:
            return super()._coefficients(times, rng)
        scattered = self.gains[1:, None] * self._fading.values(
            times, len(self.gains) - 1, self.doppler_hz, rng
        )
        elapsed = times - self._fading.start_time
        specular = self.gains[0] * np.exp(2j * np.pi * 0.7 * self.doppler_hz * elapsed)
        return np.concatenate((specular[None, :], np.broadcast_to(
            scattered, (len(self.gains) - 1, len(times))
        )))


class MIMO(_Channel):
    """Map [transmit antenna, sample] IQ to [receive antenna, sample] IQ."""

    def __init__(self, matrix):
        matrix = np.asarray(matrix, dtype=object)
        if matrix.ndim != 2 or not matrix.size:
            raise ValueError("matrix must be a nonempty two-dimensional array")
        self._shape = matrix.shape
        self._links = []
        self._rngs = None
        for item in matrix.flat:
            if isinstance(item, MIMO):
                raise ValueError("matrix entries must be scalar channels or complex coefficients")
            if isinstance(item, _Channel):
                self._links.append(deepcopy(item))
            else:
                self._links.append(TappedDelayLine([0], [complex(item)]))

    @property
    def links(self):
        """Return independent scalar links indexed by receive and transmit antenna."""
        nrx, ntx = self._shape
        return [deepcopy(self._links[rx * ntx:(rx + 1) * ntx]) for rx in range(nrx)]

    def to_dict(self):
        nrx, ntx = self._shape
        return {"type": "MIMO", "matrix": [
            [self._links[rx * ntx + tx].to_dict() for tx in range(ntx)] for rx in range(nrx)
        ]}

    def process(self, iq, *, sample_rate, time, rng):
        iq = np.asarray(iq, dtype=np.complex128)
        nrx, ntx = self._shape
        if iq.ndim != 2 or iq.shape[0] != ntx:
            raise ValueError("IQ shape must be [transmit antenna, sample]")
        sample_rate = _positive(sample_rate, "sample_rate")
        time = _finite(time, "time")
        output = np.zeros((nrx, iq.shape[-1]), dtype=np.complex128)
        if not iq.shape[-1]:
            return output
        if self._rngs is None:
            seeds = rng.integers(0, np.iinfo(np.uint64).max, size=len(self._links), dtype=np.uint64)
            self._rngs = [np.random.default_rng(seed) for seed in seeds]
        for index, (link, link_rng) in enumerate(zip(self._links, self._rngs)):
            rx, tx = divmod(index, ntx)
            output[rx] += link.process(iq[tx], sample_rate=sample_rate, time=time, rng=link_rng)
        return output


def estimate_impulse_response(transmitted, received, tap_count):
    """Estimate FIR coefficients by least squares from a known sounding sequence."""
    tx, _, _ = _input(transmitted, 1, 0)
    rx, _, _ = _input(received, 1, 0)
    if not isinstance(tap_count, (int, np.integer)) or not 1 <= tap_count <= len(rx):
        raise ValueError("tap_count must be a positive integer no larger than the received length")
    if len(tx) != len(rx):
        raise ValueError("transmitted and received arrays must be the same length")
    delayed = np.arange(len(tx))[:, None] - np.arange(tap_count)
    design = np.where(delayed >= 0, tx[np.maximum(delayed, 0)], 0)
    estimate, _, rank, _ = np.linalg.lstsq(design, rx, rcond=None)
    if rank != tap_count:
        raise ValueError("sounding sequence does not identify all requested taps")
    return estimate


_MODEL_TYPES = {model.__name__: model for model in (
    Ideal, AWGN, Rayleigh, Rician, Nakagami, TappedDelayLine, MeasuredImpulse, FreeSpace,
    TDLProfile, MIMO,
)}


def from_dict(config, *, legacy_defaults=True):
    """Load unversioned/v1/v2 parameters, or use modern defaults for new worlds."""
    params = dict(config)
    kind = params.pop("type", None)
    if kind not in _MODEL_TYPES:
        raise ValueError(f"unknown propagation model: {kind!r}")
    if legacy_defaults and kind in ("TappedDelayLine", "Rayleigh", "Rician", "FreeSpace", "TDLProfile"):
        params.setdefault("interpolation", "linear")
    if legacy_defaults and kind in ("AWGN", "Rayleigh", "Rician"):
        params.setdefault("snr_mode", "average")
    if kind == "MIMO":
        params["matrix"] = [[from_dict(link, legacy_defaults=legacy_defaults) for link in row]
                            for row in params["matrix"]]
    if kind in ("TappedDelayLine", "MeasuredImpulse"):
        field = "gains" if kind == "TappedDelayLine" else "impulse_response"
        params[field] = [complex(*pair) for pair in params[field]]
    return _MODEL_TYPES[kind](**params)
