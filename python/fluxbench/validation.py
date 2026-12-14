"""Waveform agreement metrics for aligned hardware and simulation recordings."""

import math

from .calibration import _finite, receiver_info


_LIMITS = {
    "gain_error_db", "residual_cfo_hz", "phase_error_deg", "evm_pct",
    "recorded_clip_fraction", "simulated_clip_fraction", "clip_fraction_delta",
}


def _residual_frequency(cross, rate):
    """Fit the frequency of a complex tone to the cross-products."""
    import numpy as np

    count = len(cross)
    bins = 1 << (2 * count - 1).bit_length()
    peak = int(np.argmax(np.abs(np.fft.fft(cross, n=bins))))
    cycles = (peak if peak < bins // 2 else peak - bins) * count / bins

    # Refine the FFT-grid estimate by maximizing the continuous correlation
    # near its peak. Centering reduces cancellation in its derivatives.
    position = (np.arange(count) - (count - 1) / 2) / count
    slope = -2j * np.pi * position
    for _ in range(3):
        rotated = cross * np.exp(slope * cycles)
        value = rotated.sum()
        derivative = (rotated * slope).sum()
        curvature = abs(derivative) ** 2 + (value.conjugate() * (rotated * slope**2).sum()).real
        if curvature >= 0:
            break
        step = (value.conjugate() * derivative).real / curvature
        cycles -= float(np.clip(step, -0.5 * count / bins, 0.5 * count / bins))
    return ((cycles / count + 0.5) % 1 - 0.5) * rate


def _samples(recording, name):
    import numpy as np

    data = np.asarray(recording.samples, dtype=np.complex128)
    if data.ndim != 1 or len(data) < 3 or not np.isfinite(data).all():
        raise ValueError(f"{name} must contain at least three finite one-dimensional IQ samples")
    return data


def _clip_stats(samples, threshold):
    import numpy as np

    count = int(np.count_nonzero(np.maximum(abs(samples.real), abs(samples.imag)) >= threshold))
    return count, count / len(samples)


def compare_recordings(recorded, simulated, *, tolerances=None, recorded_clip_level=0.99,
                       simulated_clip_level=0.99):
    """Compare two aligned full-scale IQ recordings at matching rate and frequency.

    Return JSON-compatible waveform metrics and optional maximum-error checks.
    """
    import numpy as np

    limits = {} if tolerances is None else dict(tolerances)
    for name in limits:
        if name not in _LIMITS:
            raise ValueError(f"Unknown validation tolerance {name!r}")
        limits[name] = _finite(limits[name], name)
        if limits[name] < 0:
            raise ValueError(f"{name} tolerance must be nonnegative")
    recorded_clip_level = _finite(recorded_clip_level, "recorded clip level")
    simulated_clip_level = _finite(simulated_clip_level, "simulated clip level")
    if min(recorded_clip_level, simulated_clip_level) <= 0:
        raise ValueError("Clip levels must be positive")

    real_info, sim_info = receiver_info(recorded), receiver_info(simulated)
    if (recorded.rate, recorded.frequency) != (simulated.rate, simulated.frequency):
        raise ValueError("Recordings must have matching nominal sample rates and center frequencies")
    real_iq, sim_iq = _samples(recorded, "recorded"), _samples(simulated, "simulated")
    if len(real_iq) != len(sim_iq):
        raise ValueError("Aligned recordings must have equal sample counts")

    # Normalize before correlation to keep power calculations well conditioned.
    real_scale = float(max(abs(real_iq.real).max(), abs(real_iq.imag).max()))
    sim_scale = float(max(abs(sim_iq.real).max(), abs(sim_iq.imag).max()))
    if not real_scale or not sim_scale:
        raise ValueError("Both recordings must have nonzero energy")
    real_scaled, sim_scaled = real_iq / real_scale, sim_iq / sim_scale
    cross = real_scaled * sim_scaled.conj()
    if np.count_nonzero(cross) < 3:
        raise ValueError("Recordings must have at least three samples with overlapping signal energy")
    cfo = _residual_frequency(cross, recorded.rate)
    rotation = np.exp(2j * np.pi * (cfo / recorded.rate) * np.arange(len(cross)))
    energy = float(np.vdot(sim_scaled, sim_scaled).real)
    coefficient = np.vdot(rotation, cross) / energy
    magnitude = abs(coefficient)
    if not magnitude:
        raise ValueError("Recording gain and phase fit is undefined")
    error = real_scaled - coefficient * rotation * sim_scaled
    evm = 100 * np.linalg.norm(error) / (magnitude * math.sqrt(energy))

    real_clips, real_fraction = _clip_stats(real_iq, recorded_clip_level)
    sim_clips, sim_fraction = _clip_stats(sim_iq, simulated_clip_level)
    metrics = dict(
        gain_error_db=20 * (math.log10(magnitude) + math.log10(real_scale) - math.log10(sim_scale)),
        residual_cfo_hz=float(cfo),
        phase_error_deg=float(np.angle(coefficient, deg=True)),
        evm_pct=float(evm),
        recorded_clip_fraction=real_fraction,
        simulated_clip_fraction=sim_fraction,
        clip_fraction_delta=real_fraction - sim_fraction,
    )
    checks = {
        name: dict(value=metrics[name], max_abs=limit, passed=abs(metrics[name]) <= limit)
        for name, limit in limits.items()
    }
    return dict(
        **metrics, sample_count=len(cross), recorded_clipped=real_clips, simulated_clipped=sim_clips,
        recorded_clip_level=recorded_clip_level, simulated_clip_level=simulated_clip_level,
        recorded_receiver=real_info, simulated_receiver=sim_info, checks=checks,
        passed=all(check["passed"] for check in checks.values()) if checks else None,
    )
