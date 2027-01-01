"""Behavioral complex-baseband SDR profiles for the virtual RF world."""

from dataclasses import dataclass, fields
import math
from typing import Optional


@dataclass(frozen=True)
class Profile:
    frequency_range: tuple
    max_sample_rate: float
    adc_bits: Optional[int]
    dac_bits: Optional[int]
    tx_full_scale_dbm: float = 0.0
    rx_full_scale_dbm: float = 0.0
    noise_figure_db: Optional[float] = None
    clock_ppm: float = 0.0
    half_duplex: bool = False
    can_tx: bool = True


# Frequency ranges and rates are nominal single-channel device envelopes.
# Full-scale power, noise figure and clock error are simulation assumptions.
PROFILES = {
    "ideal": Profile((0, math.inf), math.inf, None, None),
    "b200": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "b205mini": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "b206mini-i": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "b210": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "libresdr-b210-mini": Profile((325e6, 3.8e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "libresdr-b210-mini-extended": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "libresdr-b220-mini": Profile((70e6, 6e9), 61.44e6, 12, 12, 10, -15, 7, 1),
    "x310": Profile((10e6, 6e9), 200e6, 14, 16, 10, -15, 6, 1),
    "n310": Profile((10e6, 6e9), 125e6, 16, 14, 10, -15, 6, 1),
    "hackrf-one": Profile((1e6, 6e9), 20e6, 8, 8, 5, -20, 12, 10, True),
    "pluto": Profile((325e6, 3.8e9), 61.44e6, 12, 12, 7, -15, 8, 10),
    "limesdr": Profile((100e3, 3.8e9), 61.44e6, 12, 12, 8, -15, 8, 2),
    "limesdr-mini": Profile((10e6, 3.5e9), 30.72e6, 12, 12, 8, -15, 8, 2),
    "rtl-sdr": Profile((24e6, 1.766e9), 3.2e6, 8, None, 0, -25, 10, 20, can_tx=False),
    "bladerf": Profile((300e6, 3.8e9), 40e6, 12, 12, 6, -15, 8, 2),
    "bladerf-2": Profile((47e6, 6e9), 61.44e6, 12, 12, 8, -15, 8, 2),
}


def _key(name):
    return "".join(char for char in name.lower() if char.isalnum())


_ALIASES = {_key(name): name for name in PROFILES}
_ALIASES.update({_key("usrp " + name): name for name in ("b200", "b205mini", "b206mini-i", "b210", "x310", "n310")})
_ALIASES.update({
    "b206mini": "b206mini-i", "usrpb206mini": "b206mini-i",
    "hackrf": "hackrf-one", "adalmpluto": "pluto", "plutosdr": "pluto", "lime": "limesdr",
    "rtl2832u": "rtl-sdr", "rtlsdrv3": "rtl-sdr", "rtlsdrv4": "rtl-sdr",
    "bladerf2micro": "bladerf-2", "bladerf20micro": "bladerf-2",
})


@dataclass(frozen=True)
class Impairments:
    adc_bits: Optional[int]
    dac_bits: Optional[int]
    tx_full_scale_dbm: float
    rx_full_scale_dbm: float
    noise_figure_db: Optional[float]
    clock_ppm: float
    carrier_ppm: Optional[float] = None
    lo_offset_hz: float = 0.0
    phase_noise_std_rad: float = 0.0
    iq_gain_db: float = 0.0
    iq_phase_deg: float = 0.0
    dc_i: float = 0.0
    dc_q: float = 0.0
    bandwidth_hz: Optional[float] = None
    tx_compression: float = 0.0
    agc_target_dbfs: Optional[float] = None
    agc_time_constant_s: float = 0.001
    agc_max_gain_db: float = 40.0
    tx_memory_s: float = 0.0


_OPTIONS = {field.name for field in fields(Impairments)}


def models():
    """Return canonical model names."""
    return tuple(PROFILES)


def _number(name, value):
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a finite number")
    try:
        result = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a finite number") from None
    if not math.isfinite(result):
        raise ValueError(f"{name} must be a finite number")
    return result


class Device:
    """One configurable SDR front end with independent TX and RX state."""

    def __init__(self, model="ideal"):
        try:
            self.model = _ALIASES[_key(model)]
        except (AttributeError, KeyError):
            raise ValueError(f"unknown SDR model {model!r}; choose from {', '.join(models())}") from None
        self.profile = PROFILES[self.model]
        self.can_tx = self.profile.can_tx
        self.can_rx = True
        self.half_duplex = self.profile.half_duplex
        self.frequency = 915e6
        self.sample_rate = 1e6
        self.gain = 0.0
        self._options = Impairments(**{
            name: getattr(self.profile, name)
            for name in _OPTIONS
            if hasattr(self.profile, name)
        })
        self.reset()

    @property
    def clock_ppm(self):
        return self._options.clock_ppm

    def reset(self):
        """Clear filter and oscillator state and cumulative counters."""
        self.stats = dict(tx_samples=0, rx_samples=0, tx_clipped=0, rx_clipped=0)
        self._filter_state = {"tx": 0j, "rx": 0j}
        self._pa_rms = 0.0
        self._pa_end = None
        self._phase = {"tx": 0.0, "rx": 0.0}
        self._agc_power = None

    def configure(self, *, frequency=None, sample_rate=None, gain=None, **impairments):
        """Apply validated settings atomically and return this device."""
        frequency = self.frequency if frequency is None else _number("frequency", frequency)
        sample_rate = self.sample_rate if sample_rate is None else _number("sample_rate", sample_rate)
        gain = self.gain if gain is None else _number("gain", gain)
        low, high = self.profile.frequency_range
        if not low <= frequency <= high:
            raise ValueError(f"{self.model} frequency must be within [{low:g}, {high:g}] Hz")
        if not 0 < sample_rate <= self.profile.max_sample_rate:
            raise ValueError(f"{self.model} sample_rate must be positive and at most {self.profile.max_sample_rate:g} Hz")
        if not -200 <= gain <= 200:
            raise ValueError("gain must be within [-200, 200] dB")
        settings = vars(self._options).copy()
        for name, value in impairments.items():
            if name not in _OPTIONS:
                raise TypeError(f"unknown device setting {name!r}")
            if value is None and name in ("adc_bits", "dac_bits", "noise_figure_db", "bandwidth_hz", "agc_target_dbfs", "carrier_ppm"):
                settings[name] = None
                continue
            value = _number(name, value)
            if name in ("adc_bits", "dac_bits"):
                if int(value) != value or not 2 <= value <= 32:
                    raise ValueError(f"{name} must be an integer within [2, 32] or None")
                value = int(value)
            elif name in ("bandwidth_hz", "agc_time_constant_s") and value <= 0:
                raise ValueError(f"{name} must be positive")
            elif name == "agc_target_dbfs" and not -200 <= value <= 0:
                raise ValueError("agc_target_dbfs must be within [-200, 0] dBFS")
            elif name == "agc_max_gain_db" and not 0 <= value <= 200:
                raise ValueError("agc_max_gain_db must be within [0, 200] dB")
            elif name in ("phase_noise_std_rad", "tx_compression", "tx_memory_s") and value < 0:
                raise ValueError(f"{name} must be nonnegative")
            elif name in ("clock_ppm", "carrier_ppm") and value <= -1e6:
                raise ValueError(f"{name} must exceed -1000000")
            elif name in ("tx_full_scale_dbm", "rx_full_scale_dbm", "iq_gain_db", "noise_figure_db") and abs(value) > 400:
                raise ValueError(f"{name} must be within [-400, 400] dB")
            settings[name] = value
        options = Impairments(**settings)
        if (sample_rate, options.bandwidth_hz) != (self.sample_rate, self._options.bandwidth_hz):
            self._filter_state = {"tx": 0j, "rx": 0j}
        if options.agc_target_dbfs != self._options.agc_target_dbfs or gain != self.gain:
            self._agc_power = None
        if (sample_rate != self.sample_rate or options.clock_ppm != self.clock_ppm
                or options.tx_memory_s != self._options.tx_memory_s
                or options.tx_compression != self._options.tx_compression):
            self._pa_rms = 0.0
            self._pa_end = None
        self._options = options
        self.frequency, self.sample_rate, self.gain = frequency, sample_rate, gain
        return self

    def to_dict(self):
        """Return a JSON-compatible configuration without runtime state."""
        settings = vars(self._options).copy()
        if not settings["tx_memory_s"]:
            del settings["tx_memory_s"]  # Keep legacy scenario manifest hashes.
        return dict(model=self.model, frequency=self.frequency, sample_rate=self.sample_rate,
                    gain=self.gain, **settings)

    @staticmethod
    def _samples(iq):
        import numpy as np

        data = np.asarray(iq, dtype=np.complex128)
        if data.ndim != 1 or not np.isfinite(data).all():
            raise ValueError("iq must be a finite one-dimensional complex array")
        return data

    def _quantize(self, data, bits, direction):
        import numpy as np

        if bits is None:
            return data
        scale = 2 ** (bits - 1)
        high = 1 - 1 / scale
        real, imag = data.real, data.imag
        clipped = (real < -1) | (real > high) | (imag < -1) | (imag > high)
        self.stats[f"{direction}_clipped"] += int(np.count_nonzero(clipped))
        return (np.rint(np.clip(real, -1, high) * scale)
                + 1j * np.rint(np.clip(imag, -1, high) * scale)) / scale

    def _lowpass(self, data, direction):
        import numpy as np

        bandwidth = self._options.bandwidth_hz
        if bandwidth is None or not len(data):
            return data
        actual_rate = self.sample_rate * (1 + self.clock_ppm * 1e-6)
        feed = -math.expm1(-math.pi * bandwidth / actual_rate)
        result = np.empty_like(data)
        state = self._filter_state[direction]
        for index, sample in enumerate(data):
            state += feed * (sample - state)
            result[index] = state
        self._filter_state[direction] = state
        return result

    def _imbalance(self, data):
        import numpy as np

        options = self._options
        if options.iq_gain_db or options.iq_phase_deg:
            quadrature = (10 ** (options.iq_gain_db / 20) * data.imag
                          * np.exp(1j * math.radians(options.iq_phase_deg)))
            data = data.real + 1j * quadrature
        if options.dc_i or options.dc_q:
            data = data + complex(options.dc_i, options.dc_q)
        return data

    def _oscillator(self, data, time, direction, phase_steps):
        import numpy as np

        carrier_ppm = self._options.carrier_ppm
        if carrier_ppm is None:
            carrier_ppm = self.clock_ppm
        offset = self._options.lo_offset_hz + self.frequency * carrier_ppm * 1e-6
        if not offset and phase_steps is None:
            return data
        actual_rate = self.sample_rate * (1 + self.clock_ppm * 1e-6)
        phase = np.arange(len(data), dtype=np.float64)
        phase /= actual_rate
        phase += time
        phase *= 2 * math.pi * offset
        if phase_steps is not None and len(data):
            walk = np.cumsum(phase_steps) + self._phase[direction]
            self._phase[direction] = float(walk[-1] % (2 * math.pi))
            phase += walk
        # Reuse the exponential input, keeping the final multiplication
        # unchanged (an explicit out= can change rounding in NumPy).
        return data * _phasor((1j if direction == "tx" else -1j) * phase)

    def _agc(self, data):
        import numpy as np

        options = self._options
        if options.agc_target_dbfs is None or not len(data):
            return data
        actual_rate = self.sample_rate * (1 + self.clock_ppm * 1e-6)
        feed = -math.expm1(-1 / (actual_rate * options.agc_time_constant_s))
        target = 10 ** (options.agc_target_dbfs / 20)
        limit = 10 ** (options.agc_max_gain_db / 20)
        minimum_rms = target / limit
        power = self._agc_power
        result = np.empty_like(data)
        for index, sample in enumerate(data):
            sample_power = abs(sample) ** 2
            power = sample_power if power is None else power + feed * (sample_power - power)
            adjustment = target / max(math.sqrt(max(0, power)), minimum_rms)
            result[index] = sample * max(1 / limit, adjustment)
        self._agc_power = power
        return result

    def _compress(self, data, time):
        """One-pole envelope-power detector driving the soft limiter."""
        import numpy as np

        strength = math.sqrt(self._options.tx_compression)
        tau = self._options.tx_memory_s
        if not tau:
            return data / np.hypot(1, strength * np.abs(data))
        if not len(data):
            return data
        rate = self.sample_rate * (1 + self.clock_ppm * 1e-6)
        period = 1 / rate
        decay = math.exp(-.5 * period / tau)
        feed = math.sqrt(-math.expm1(-period / tau))
        rms = self._pa_rms
        if self._pa_end is not None:
            gap = time - self._pa_end
            if gap > 4 * math.ulp(time):
                rms *= math.exp(-.5 * gap / tau)
        output = np.empty_like(data)
        for i, sample in enumerate(data):
            # Track sqrt(power) to avoid squaring large input magnitudes.
            rms = math.hypot(decay * rms, feed * abs(sample))
            output[i] = sample / math.hypot(1, strength * rms)
        self._pa_rms = rms
        self._pa_end = time + len(data) / rate
        return output

    def transmit(self, iq, *, time, rng):
        """Convert full-scale IQ into complex square-root milliwatts."""
        import numpy as np

        if not self.can_tx:
            raise ValueError(f"{self.model} is receive-only")
        time = _number("time", time)
        options = self._options
        data = self._quantize(self._samples(iq), options.dac_bits, "tx")
        data = self._lowpass(data, "tx")
        if options.tx_compression:
            data = self._compress(data, time)
        steps = None
        if options.phase_noise_std_rad:
            steps = rng.normal(0, options.phase_noise_std_rad, len(data))
        data = self._oscillator(self._imbalance(data), time, "tx", steps)
        self.stats["tx_samples"] += len(data)
        return data * 10 ** ((self.gain + options.tx_full_scale_dbm) / 20)

    def receive(self, iq, *, time, rng):
        """Convert complex square-root milliwatts into full-scale IQ."""
        import numpy as np

        time = _number("time", time)
        options = self._options
        data = self._samples(iq)
        noise = options.noise_figure_db is not None
        jitter = bool(options.phase_noise_std_rad)
        # Draw one row per sample so both effects remain stable across block splits.
        random = rng.standard_normal((len(data), 2 * noise + jitter)) if noise or jitter else None
        if noise:
            power = self.sample_rate * 10 ** ((-174 + options.noise_figure_db) / 10)
            data = data + math.sqrt(power / 2) * (random[:, 0] + 1j * random[:, 1])
        steps = random[:, -1] * options.phase_noise_std_rad if jitter else None
        data = data * 10 ** ((self.gain - options.rx_full_scale_dbm) / 20)
        data = self._imbalance(self._oscillator(data, time, "rx", steps))
        data = self._agc(self._lowpass(data, "rx"))
        self.stats["rx_samples"] += len(data)
        return self._quantize(data, options.adc_bits, "rx")


def _phasor(exponent):
    import numpy as np

    return np.exp(exponent, out=exponent)


def from_dict(config):
    """Construct a fresh device from a saved configuration."""
    settings = dict(config)
    return Device(settings.pop("model", "ideal")).configure(**settings)
