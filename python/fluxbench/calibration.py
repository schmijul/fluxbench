"""Receive-only, setup-specific power calibration with explicit uncertainty."""
from __future__ import annotations

from dataclasses import dataclass
import math
from statistics import StatisticsError, mean, stdev


def _finite(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"Expected a finite {label}")
    return float(value)


def _identity(value, label):
    if not isinstance(value, str) or not value.strip() or len(value) > 500:
        raise ValueError(f"Provide {label} (up to 500 characters)")
    return value.strip()


def receiver_info(recording):
    """Report the configured receiver settings, rejecting invalid readback."""
    rate = _finite(recording.rate, "sample rate")
    center = _finite(recording.frequency, "center frequency")
    if min(rate, center) <= 0:
        raise ValueError("Receiver frequency and sample rate must be positive")
    return dict(sampleRate=rate, frequencyHz=center, gainDb=_finite(recording.gain, "gain"),
                backend=_identity(recording.backend, "receiver backend"))


def level_dbfs(samples):
    """Complex RMS level relative to a unit-amplitude complex sinusoid."""
    def powers():
        for sample in samples:
            z = complex(sample)
            if not (math.isfinite(z.real) and math.isfinite(z.imag)):
                raise ValueError("Invalid I/Q sample")
            if max(abs(z.real), abs(z.imag)) >= 1:
                raise ValueError("Full-scale component detected. Check for clipping.")
            yield z.real*z.real + z.imag*z.imag
    try:
        power = mean(powers())
    except StatisticsError as exc:
        raise ValueError("Empty recording") from exc
    if not power:
        raise ValueError("No energy in recording")
    return 10 * math.log10(power)


@dataclass(frozen=True)
class LevelCalibration:
    serial: str
    reference: str
    receiver: dict
    min_dbfs: float
    max_dbfs: float
    offset_db: float
    scatter_db: float
    reference_standard_db: float
    count: int
    worst_residual_db: float

    def apply(self, recording, *, serial):
        """Predict one new input level. No extrapolation across setups or levels."""
        if serial != self.serial or receiver_info(recording) != self.receiver:
            raise ValueError("Calibration differs from receiver settings or serial")
        level = level_dbfs(recording.samples)
        if not self.min_dbfs <= level <= self.max_dbfs:
            raise ValueError("Outside calibrated level range")
        # A new reading adds a fresh repeatability term. A common reference
        # uncertainty does not shrink with repeated observations.
        u = math.hypot(self.reference_standard_db, self.scatter_db * math.sqrt(1 + 1/self.count))
        return dict(levelDbfs=level, inputDbm=level+self.offset_db, expandedDb=2*u,
                    coverageFactor=2, reference=self.reference)


def fit_level(pairs, *, serial, reference, reference_standard_db, max_residual_db):
    """Fit dBm = dBFS + offset to (Recording, reference dBm) pairs at fixed gain.

    Supply a reference-plane power reading for each recording. The residual
    threshold is a user-defined bound on nonlinearity and repeatability.
    """
    serial = _identity(serial, "receiver serial")
    reference = _identity(reference, "meter ID, setup and date")
    u = _finite(reference_standard_db, "reference standard uncertainty")
    limit = _finite(max_residual_db, "residual limit")
    if min(u, limit) < 0:
        raise ValueError("Uncertainties and limits must be non-negative")
    receiver = None
    offsets, levels, readings = [], [], []
    for recording, dbm in pairs:
        settings = receiver_info(recording)
        if receiver is not None and settings != receiver:
            raise ValueError("Receiver settings changed during calibration")
        receiver = settings
        levels.append(level_dbfs(recording.samples))
        readings.append(_finite(dbm, "reference level"))
        offsets.append(readings[-1] - levels[-1])
    if len(offsets) < 3 or len(set(levels)) < 2 or len(set(readings)) < 2:
        raise ValueError("Need at least three readings spanning multiple levels")
    offset = mean(offsets)
    worst = max(abs(x-offset) for x in offsets)
    if worst > limit:
        raise ValueError("Calibration residual exceeds the selected tolerance")
    return LevelCalibration(serial, reference, receiver, min(levels), max(levels), offset,
                            stdev(offsets), u, len(offsets), worst)
