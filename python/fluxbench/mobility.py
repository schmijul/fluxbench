"""Time-varying free-space propagation for complex baseband IQ."""
import numpy as np

_C = 299792458.0


class Trajectory:
    """Piecewise-linear 3D positions at timestamps in seconds."""
    def __init__(self, times, positions):
        self.times = np.asarray(times, dtype=float)
        self.positions = np.asarray(positions, dtype=float)
        if (self.times.ndim != 1 or len(self.times) == 0 or
                self.positions.shape != (len(self.times), 3) or
                not np.all(np.isfinite(self.times)) or
                not np.all(np.isfinite(self.positions)) or
                np.any(np.diff(self.times) <= 0)):
            raise ValueError('trajectory requires increasing finite times and matching 3D positions')

    def at(self, times):
        t = np.asarray(times, dtype=float)
        return np.stack([np.interp(t, self.times, self.positions[:, i]) for i in range(3)], axis=-1)

    def to_dict(self):
        return {'times': self.times.tolist(), 'positions': self.positions.tolist()}


class MovingLink:
    """Geometric LOS and optional flat-ground reflected propagation."""
    def __init__(self, tx, rx, carrier_frequency, *, tx_gain_db=0.0, rx_gain_db=0.0,
                 ground_bounce=False, reflection_coefficient=-1.0):
        self.tx = tx if isinstance(tx, Trajectory) else Trajectory(**tx)
        self.rx = rx if isinstance(rx, Trajectory) else Trajectory(**rx)
        self.carrier_frequency = float(carrier_frequency)
        self.tx_gain_db = float(tx_gain_db)
        self.rx_gain_db = float(rx_gain_db)
        self.ground_bounce = bool(ground_bounce)
        self.reflection_coefficient = float(reflection_coefficient)
        if (not np.isfinite(self.carrier_frequency) or self.carrier_frequency <= 0 or
                not np.all(np.isfinite([self.tx_gain_db, self.rx_gain_db, self.reflection_coefficient]))):
            raise ValueError('frequency must be positive and parameters finite')
        self._history = np.empty(0, dtype=complex)
        # A bounding box over both trajectories bounds every interpolated path,
        # including the mirrored transmitter used by ground reflection.
        points = np.concatenate((self.tx.positions, self.rx.positions))
        if self.ground_bounce:
            mirrored = self.tx.positions.copy()
            mirrored[:, 2] *= -1
            points = np.concatenate((points, mirrored))
        self._max_distance = float(np.linalg.norm(np.ptp(points, axis=0)))
        self._count = 0
        self._history_offset = 0
        self._start = 0
        self._next_time = None
        self._sample_rate = None

    def to_dict(self):
        return {'tx': self.tx.to_dict(), 'rx': self.rx.to_dict(),
                'carrier_frequency': self.carrier_frequency, 'tx_gain_db': self.tx_gain_db,
                'rx_gain_db': self.rx_gain_db, 'ground_bounce': self.ground_bounce,
                'reflection_coefficient': self.reflection_coefficient}

    @classmethod
    def from_dict(cls, config):
        return cls(**config)

    def process(self, iq, *, sample_rate, time, rng):
        x = np.asarray(iq, dtype=complex)
        rate, time = float(sample_rate), float(time)
        if x.ndim != 1 or not np.all(np.isfinite(x)) or not np.isfinite(rate) or rate <= 0 or not np.isfinite(time):
            raise ValueError('IQ must be 1D and sample rate positive and time finite')
        if self._next_time is not None and (rate != self._sample_rate or
                abs(time - self._next_time) > 1e-6 / rate):
            raise ValueError('blocks must be contiguous and use the same sample rate')
        if self._next_time is None:
            self._start = time
            self._sample_rate = rate
        offset = self._count
        self._history = np.concatenate((self._history, x))
        self._count += len(x)
        self._next_time = self._start + self._count / rate
        t = time + np.arange(len(x)) / rate
        tx, rx = self.tx.at(t), self.rx.at(t)
        gain = 10 ** ((self.tx_gain_db + self.rx_gain_db) / 20)
        wavelength = _C / self.carrier_frequency
        def path(distance, coefficient):
            if np.any(distance <= 0):
                raise ValueError('propagation path has zero distance')
            index = offset + np.arange(len(x)) - distance * rate / _C
            i = np.floor(index).astype(np.int64) - self._history_offset
            index = index - self._history_offset
            fraction = index - i
            def samples(indices):
                valid = (indices >= 0) & (indices < len(self._history))
                result = np.zeros(len(indices), dtype=complex)
                result[valid] = self._history[indices[valid]]
                return result
            delayed = samples(i) * (1 - fraction) + samples(i + 1) * fraction
            return coefficient * gain * wavelength / (4 * np.pi * distance) * np.exp(-2j * np.pi * distance / wavelength) * delayed
        result = path(np.linalg.norm(rx - tx, axis=-1), 1.0)
        if self.ground_bounce:
            image = tx.copy()
            image[:, 2] *= -1
            result += path(np.linalg.norm(rx - image, axis=-1), self.reflection_coefficient)
        keep = int(np.ceil(self._max_distance * rate / _C)) + 2
        if len(self._history) > keep:
            discard = len(self._history) - keep
            self._history = self._history[discard:].copy()
            self._history_offset += discard
        return result
