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

_ALIGNMENT_FIELDS = frozenset(("delay", "cfo", "phase", "gain"))


def align_recordings(recorded, simulated, *, max_delay_samples, max_cfo_hz, corrections=()):
    """Opt-in bounded offline alignment diagnostic, never a hardware pass.

    Positive delay means recorded arrives later than simulated. The fit models
    recorded[n] = gain * exp(j*(phase + 2*pi*CFO*n/rate)) * simulated[n-delay].
    Only explicitly selected corrections are applied to the comparison. Raw
    mismatch is retained, edges are excluded and reported, and no CI pass
    is produced by fitting both recordings to each other.
    """
    import numpy as np

    if type(max_delay_samples) is not int or not 1 <= max_delay_samples <= 64:
        raise ValueError("Choose an integer delay search bound from 1 to 64 samples")
    max_cfo_hz = _finite(max_cfo_hz, "CFO bound")
    if not 0 < max_cfo_hz < recorded.rate / 2:
        raise ValueError("Choose a positive CFO search bound below Nyquist")
    chosen = set(corrections)
    if not chosen <= _ALIGNMENT_FIELDS:
        raise ValueError("Unknown alignment correction")
    receiver_info(recorded)
    receiver_info(simulated)
    if (recorded.rate, recorded.frequency) != (simulated.rate, simulated.frequency):
        raise ValueError("Recordings must have matching nominal sample rates and center frequencies")
    if len(recorded.samples) != len(simulated.samples) or not 1024 <= len(recorded.samples) <= 32768:
        raise ValueError("Alignment requires equal captures of 1,024 to 32,768 samples; choose an explicit window")
    actual, reference = _samples(recorded, "recorded"), _samples(simulated, "simulated")

    # Guard the common comparison interval against all tested delays and the
    # finite fractional-delay interpolation kernel. No circular edge wrap.
    half = 48
    guard = max_delay_samples + half + 2
    indices = np.arange(guard, len(actual)-guard)
    observed = actual[indices]
    actual_scale = float(np.max(np.abs(observed)))
    reference_scale = float(np.max(np.abs(reference)))
    if not actual_scale or not reference_scale:
        raise ValueError("Alignment requires nonzero energy")
    observed = observed / actual_scale
    ref = reference / reference_scale
    actual_energy = float(np.vdot(observed, observed).real)
    offsets = np.arange(-half, half+1)
    window = np.kaiser(len(offsets), 10.)

    def shifted(delay):
        integer = int(round(delay))
        fraction = delay-integer
        if abs(fraction) < 1e-14:
            return ref[indices-integer]
        kernel = np.sinc(offsets-fraction)*window
        kernel /= kernel.sum()
        return np.convolve(ref, kernel, mode="same")[indices-integer]

    def fit(delay):
        predicted = shifted(delay)
        power = float(np.vdot(predicted, predicted).real)
        if not power: return (-1., 0., 0j)
        cross = observed * predicted.conj()
        # The FFT frequency finder gives the strongest candidate over Nyquist;
        # refuse out-of-range rather than silently clipping to the search bound.
        cfo = _residual_frequency(cross, recorded.rate)
        if abs(cfo) >= max_cfo_hz: return (-1., cfo, 0j)
        rotation = np.exp(2j*np.pi*cfo*indices/recorded.rate)
        correlation = np.vdot(rotation, cross)
        return (float(abs(correlation)/math.sqrt(actual_energy*power)), cfo, correlation/power)

    grid = list(range(-max_delay_samples,max_delay_samples+1))
    scores = [fit(delay)[0] for delay in grid]
    # Compare local maxima, refining each independently to avoid accepting
    # aliases of repetitive signals or a narrowband tone.
    peaks = [i for i in range(len(grid)) if scores[i] >= (scores[i-1] if i else -2)
             and scores[i] >= (scores[i+1] if i+1 < len(grid) else -2)]
    ordered = sorted(peaks, key=lambda i:scores[i], reverse=True)
    if not ordered or scores[ordered[0]] < .5:
        raise ValueError("Alignment ambiguous: no sufficiently coherent peak inside search bounds")
    if len(ordered)>12 and scores[ordered[12]] >= scores[ordered[0]]-.05:
        raise ValueError("Alignment ambiguous: too many comparable delay peaks")
    candidates = []
    for i in ordered[:12]:
        lo, hi = max(-max_delay_samples,grid[i]-1.), min(max_delay_samples,grid[i]+1.)
        # Golden-section maximization on a bounded one-sample neighborhood.
        for _ in range(25):
            a = hi-(hi-lo)/1.618033988749895
            b = lo+(hi-lo)/1.618033988749895
            if fit(a)[0] < fit(b)[0]: lo = a
            else: hi = b
        delay = (lo+hi)/2
        score, cfo, coefficient = fit(delay)
        candidates.append((score,delay,cfo,coefficient))
    score, delay, cfo, coefficient = max(candidates, key=lambda item:item[0])
    if (score < .75 or abs(delay) > max_delay_samples-.02
        or any(other[0] >= score-.02 and abs(other[1]-delay)>1.5 for other in candidates)):
        raise ValueError("Alignment ambiguous: insufficiently distinct interior correlation peak")
    # Require sustained overlap across the window, not a few isolated cross
    # products that cannot distinguish a frequency from a constant phase.
    shifted_ref = shifted(delay)
    cross = observed*shifted_ref.conj()
    mass = abs(cross)
    if (not mass.sum() or any(block.sum()<.03*mass.sum() for block in np.array_split(mass,4))):
        raise ValueError("Alignment ambiguous: insufficient distributed overlapping energy")
    # Ensure several separated windows support the same correction. A fit that
    # only explains one region may be a genuine change in the modem waveform.
    # Distinct CFO aliases are not identified even if delay is unique:
    # spaced pulses can yield identical correlations at multiple frequencies.
    bins = 1 << (4*len(cross)-1).bit_length()
    magnitudes = abs(np.fft.fft(cross,n=bins))
    frequencies = np.fft.fftfreq(bins,1/recorded.rate)
    competitors = ((abs(frequencies)<max_cfo_hz)
                   & (abs(frequencies-cfo)>2*recorded.rate/len(cross)))
    if np.any(competitors) and magnitudes[competitors].max() >= .98*abs(np.vdot(
            np.exp(2j*np.pi*cfo*indices/recorded.rate),cross)):
        raise ValueError("Alignment ambiguous: multiple comparable CFO peaks")
    rot = np.exp(2j*np.pi*cfo*indices/recorded.rate)
    for oa, pa in zip(np.array_split(observed,4),np.array_split(shifted_ref*rot,4)):
        norm = np.linalg.norm(oa)*np.linalg.norm(pa)
        if not norm or abs(np.vdot(pa,oa))/norm < .5:
            raise ValueError("Alignment ambiguous: inconsistent correlation across window")

    coefficient *= actual_scale/reference_scale
    gain, phase = abs(coefficient), float(np.angle(coefficient))
    raw_prediction = reference[indices]
    applied = shifted(delay)*reference_scale if "delay" in chosen else raw_prediction.copy()
    if "cfo" in chosen:
        applied *= np.exp(2j*np.pi*cfo*indices/recorded.rate)
    if "phase" in chosen:
        applied *= np.exp(1j*phase)
    if "gain" in chosen:
        applied *= gain
    def evm(prediction):
        return float(100*np.linalg.norm(actual[indices]-prediction)/np.linalg.norm(prediction))
    return dict(format="fluxbench.recording-alignment.v1", passed=None, hardware_validated=False,
                estimated=dict(delay_samples=float(delay),cfo_hz=float(cfo),
                               phase_deg=float(np.rad2deg(phase)),gain_db=float(20*np.log10(gain))),
                removed={key:key in chosen for key in sorted(_ALIGNMENT_FIELDS)},
                raw_evm_pct=evm(raw_prediction), corrected_evm_pct=evm(applied),
                coherence=float(score), sample_count=len(indices),
                comparison_start_sample=guard, comparison_end_sample_exclusive=len(actual)-guard,
                clip_level=.99, recorded_clip_fraction=_clip_stats(actual,.99)[1],
                simulated_clip_fraction=_clip_stats(reference,.99)[1])


def main(argv=None):
    """Bounded diagnostic CLI for explicit CF32 windows; no pass/fail claim."""
    import argparse
    import hashlib
    import json
    from pathlib import Path
    import sys
    import numpy as np
    from .instruments import Recording

    parser = argparse.ArgumentParser(description=main.__doc__)
    parser.add_argument("recorded", type=Path)
    parser.add_argument("simulated", type=Path)
    parser.add_argument("--sample-rate", type=float, required=True)
    parser.add_argument("--center-frequency", type=float, required=True)
    parser.add_argument("--start", type=int, required=True, help="first sample index, both files")
    parser.add_argument("--count", type=int, required=True, help="number of samples, both files")
    parser.add_argument("--max-delay", type=int, required=True)
    parser.add_argument("--max-cfo", type=float, required=True)
    parser.add_argument("--remove", nargs="*", choices=sorted(_ALIGNMENT_FIELDS), default=[])
    args = parser.parse_args(argv)
    try:
        if not 1024 <= args.count <= 32768 or args.start < 0:
            raise ValueError("Choose a nonnegative start and 1,024 to 32,768 sample window")
        def read_window(path):
            if path.suffix.lower() != ".cf32" or path.stat().st_size%8:
                raise ValueError("Expected complete little-endian CF32 pairs")
            with path.open("rb") as stream:
                stream.seek(args.start*8)
                raw = stream.read(args.count*8)
            if len(raw) != args.count*8:
                raise ValueError("Explicit window exceeds recording")
            return Recording(np.frombuffer(raw,dtype="<c8"), args.sample_rate,args.center_frequency,
                             0., "operator-supplied nominal settings"), hashlib.sha256(raw).hexdigest()
        actual, real_hash=read_window(args.recorded)
        reference, sim_hash=read_window(args.simulated)
        report=align_recordings(actual, reference,max_delay_samples=args.max_delay,max_cfo_hz=args.max_cfo,
                               corrections=args.remove)
        report["input_window"] = dict(start_sample=args.start,sample_count=args.count,
                                      recorded_sha256=real_hash,simulated_sha256=sim_hash,
                                      nominal_rate_hz=args.sample_rate,nominal_frequency_hz=args.center_frequency)
        print(json.dumps(report,indent=2,sort_keys=True,allow_nan=False))
    except (ValueError,OSError,OverflowError) as exc:
        print(f"Alignment diagnostic error: {exc}",file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
