"""Finite-frame RF power-wave simulation with explicit dBm reference planes."""
from __future__ import annotations

from bisect import bisect_right
import cmath
import csv
from dataclasses import asdict, dataclass
import io
import math
from pathlib import Path
import random

from .calibration import level_dbfs, receiver_info
from .studio import _checked, run_ofdm

_K = 1.380649e-23
_T0 = 290.0


def _number(value, label, lo=-300, hi=300):
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not lo <= value <= hi):
        raise ValueError(f"{label} must be between {lo} and {hi}")
    return float(value)


def _amplitude(db):
    return 10 ** (db / 20)


def _db(power):
    return 10 * math.log10(power) if power else None


def noise_power_dbm(bandwidth_hz, noise_figure_db, source_k=290):
    """Available input noise in dBm, including receiver noise referred to input."""
    bandwidth = _number(bandwidth_hz, "Noise bandwidth", 1e-9, 1e12)
    factor = 10 ** (_number(noise_figure_db, "Noise figure", 0, 100) / 10)
    temp = _number(source_k, "Source temperature", 1e-6, 1e6)
    return _db(1000 * _K * bandwidth * (temp + (factor - 1) * _T0))


def cascade(stages):
    """Friis gain and noise budget from ordered (power gain dB, NF dB) pairs.

    Use available power gains and a common matched impedance. For passive
    loss L dB at 290 K the pair is (-L, L).
    """
    gain_db = 0.0
    factor = 1.0
    budget = []
    for gain, nf in stages:
        if len(budget) >= 128:
            raise ValueError("Use up to 128 receiver stages")
        gain = _number(gain, "Power gain")
        nf = _number(nf, "Noise figure", 0, 100)
        excess = math.expm1(nf * math.log(10) / 10) / 10 ** (gain_db / 10)
        factor += excess
        gain_db = _number(gain_db + gain, "Cumulative gain")
        budget.append(dict(gainDb=gain, noiseFigureDb=nf, cumulativeGainDb=gain_db,
                           cumulativeNoiseFigureDb=_db(factor)))
    if not budget:
        raise ValueError("Provide at least one receiver stage")
    return dict(gainDb=gain_db, noiseFigureDb=_db(factor), stages=budget)


def noise_figure_y_factor(hot_dbm, cold_dbm, enr_db, *, cold_k=290):
    """Receiver NF at 290 K from same-gain readings and ENR=(Thot−Tcold)/290 K."""
    difference = _number(hot_dbm, "Hot reading") - _number(cold_dbm, "Cold reading")
    if difference <= 0:
        raise ValueError("Hot power must exceed cold power at fixed gain")
    excess = 10 ** (_number(enr_db, "Excess noise ratio", -60, 100) / 10)
    cold = _number(cold_k, "Cold temperature", 1e-6, 1e6)
    ratio_minus_one = math.expm1(difference * math.log(10) / 10)
    if not ratio_minus_one:
        raise ValueError("Insufficient reading separation")
    factor = excess / ratio_minus_one + 1 - cold / _T0
    if factor < 1 - 1e-12 or not math.isfinite(factor):
        raise ValueError("Negative receiver temperature. Check readings, gain and ENR.")
    return _db(max(1, factor))


def measure_noise_figure(hot, cold, *, enr_db, reference, cold_k=290,
                         enr_u_db, ratio_u_db, cold_u_k):
    """Y-factor measurement from matched recordings and independent standard uncertainties.

    ratio_u_db is the uncertainty of the measured hot/cold power ratio in dB.
    A common level offset cancels. Propagation uses a first-order approximation.
    """
    settings = receiver_info(hot)
    if receiver_info(cold) != settings:
        raise ValueError("Use the same receiver, rate, frequency and fixed gain")
    if not isinstance(reference, str) or not reference.strip() or len(reference) > 500:
        raise ValueError("Provide the calibrated noise source and setup reference")
    hot_dbfs = level_dbfs(hot.samples)
    cold_dbfs = level_dbfs(cold.samples)
    nf = noise_figure_y_factor(hot_dbfs, cold_dbfs, enr_db, cold_k=cold_k)
    factor = 10 ** (nf / 10)
    ratio_db = hot_dbfs - cold_dbfs
    scale = (factor - 1 + cold_k / _T0) / factor
    u_enr = scale * _number(enr_u_db, "ENR uncertainty", 0, 100)
    u_ratio = (scale * _number(ratio_u_db, "Ratio uncertainty", 0, 100)
               / -math.expm1(-ratio_db * math.log(10) / 10))
    u_temp = (10 / math.log(10) * _number(cold_u_k, "Cold temperature uncertainty", 0, 1e6)
              / (_T0 * factor))
    return dict(noiseFigureDb=nf, standardUncertaintyDb=math.hypot(u_enr, u_ratio, u_temp),
                ratioDb=ratio_db, hotDbfs=hot_dbfs, coldDbfs=cold_dbfs, coldK=cold_k,
                enrDb=enr_db, receiver=settings, reference=reference)


@dataclass(frozen=True)
class PACurve:
    """Measured CW response. Entries are input dBm, output dBm, phase shift in degrees."""
    points: tuple
    reference: str

    def __post_init__(self):
        if not isinstance(self.reference, str) or not self.reference.strip() or len(self.reference) > 500:
            raise ValueError("Provide the PA measurement reference and conditions")
        rows = []
        for x, y, angle in self.points:
            x = _number(x, "PA input")
            y = _number(y, "PA output")
            angle = _number(angle, "PA phase", -36000, 36000)
            if rows and x <= rows[-1][0]:
                raise ValueError("PA input powers must increase strictly")
            if len(rows) >= 4096:
                raise ValueError("Use up to 4096 PA points")
            rows.append((x, y, angle))
        if len(rows) < 2:
            raise ValueError("Supply at least two PA points")
        object.__setattr__(self, "points", tuple(rows))

    @classmethod
    def from_csv(cls, path, *, reference):
        """Read a bounded UTF-8 table. The first row contains the required units."""
        with Path(path).open("rb") as stream:
            raw = stream.read(524289)
        if len(raw) > 524288:
            raise ValueError("Use a PA curve of at most 512 KiB")
        rows = csv.reader(io.StringIO(raw.decode("utf-8-sig")))
        if next(rows, []) != ["input_dbm", "output_dbm", "phase_deg"]:
            raise ValueError("Expected input_dbm,output_dbm,phase_deg")
        return cls((tuple(map(float, row)) for row in rows if row), reference)

    def transfer(self, input_dbm):
        """Complex voltage ratio. Constant small-signal gain below the first point."""
        if not math.isfinite(input_dbm) or input_dbm > self.points[-1][0] + 1e-10:
            raise ValueError("Peak exceeds the PA table. Increase back-off or extend measurements.")
        i = bisect_right(self.points, (input_dbm, math.inf))
        if 0 < i < len(self.points):
            a, out_a, angle_a = self.points[i - 1]
            b, out_b, angle_b = self.points[i]
            fraction = (input_dbm - a) / (b - a)
            gain = out_a + fraction * (out_b - out_a) - input_dbm
            angle = angle_a + fraction * math.remainder(angle_b - angle_a, 360)
        else:
            x, y, angle = self.points[0 if i == 0 else -1]
            gain = y - x
        return cmath.rect(_amplitude(gain), math.radians(angle))


@dataclass(frozen=True)
class Blocker:
    """Continuous wave at an offset from the tuned center, at receiver input."""
    offset_hz: float
    power_dbm: float
    phase_deg: float = 0

    def __post_init__(self):
        _number(self.offset_hz, "Offset", -1e12, 1e12)
        _number(self.power_dbm, "Blocker power")
        _number(self.phase_deg, "Blocker phase", -36000, 36000)


@dataclass(frozen=True)
class FrontEnd:
    """Callable channel for run_ofdm. Complex amplitude squared represents mW internally."""
    drive_dbm: float
    path_loss_db: float
    gain_db: float
    full_scale_dbm: float
    noise_figure_db: float
    source_k: float = 290
    pa: PACurve | None = None
    blockers: tuple = ()
    noise_seed: int = 1
    clip: bool = True

    def __post_init__(self):
        _number(self.drive_dbm, "Mean drive")
        _number(self.path_loss_db, "Path loss", 0, 300)
        _number(self.gain_db, "Receiver gain")
        _number(self.full_scale_dbm, "ADC reference")
        noise_power_dbm(1, self.noise_figure_db, self.source_k)
        if self.pa is not None and not isinstance(self.pa, PACurve):
            raise ValueError("Expected a PACurve")
        if not isinstance(self.blockers, (tuple, list)) or len(self.blockers) > 32 or not all(
                isinstance(t, Blocker) for t in self.blockers):
            raise ValueError("Supply at most 32 Blocker tones")
        object.__setattr__(self, "blockers", tuple(self.blockers))
        if type(self.noise_seed) is not int or type(self.clip) is not bool:
            raise ValueError("Use an integer noise seed and boolean clip flag")

    def __call__(self, tx, config):
        return self.analyze(tx, config)["samples"]

    def analyze(self, tx, config):
        """Run one independent frame with a flat receiver over the sampled complex band."""
        rate = _number(config["sampleRate"], "Sample rate", 1, 1e12)
        noise = noise_power_dbm(rate, self.noise_figure_db, self.source_k)
        tones = []
        for t in self.blockers:
            if abs(t.offset_hz) >= rate / 2:
                raise ValueError("Keep blocker offsets strictly inside ±Fs/2")
            tones.append((_amplitude(t.power_dbm), math.radians(t.phase_deg),
                          math.tau * t.offset_hz / rate))
        samples = list(_checked(tx))
        count = len(samples)
        energy = math.fsum(z.real * z.real + z.imag * z.imag for z in samples)
        if energy < 1e-280 or not math.isfinite(energy):
            raise ValueError("Expected nonzero finite frame energy")
        drive = _amplitude(self.drive_dbm) * math.sqrt(count / energy)
        path = _amplitude(-self.path_loss_db)
        scale = _amplitude(self.gain_db - self.full_scale_dbm)
        sigma = _amplitude(noise) / math.sqrt(2)
        gaussian = random.Random(self.noise_seed).gauss
        below = overloads = 0
        output_energy = peak = 0.0
        for i, original in enumerate(samples):
            x = original * drive
            if self.pa and x:
                pin = 20 * math.log10(abs(x))
                below += pin < self.pa.points[0][0]
                x *= self.pa.transfer(pin)
            output_energy += abs(x) ** 2
            y = x * path
            for amplitude, phase, step in tones:
                y += cmath.rect(amplitude, phase + i * step)
            y += complex(gaussian(0, sigma), gaussian(0, sigma))
            y *= scale
            largest = max(abs(y.real), abs(y.imag))
            if not math.isfinite(largest):
                raise ValueError("Invalid output level")
            if largest > 1:
                overloads += 1
                if self.clip:
                    y = complex(max(-1, min(1, y.real)), max(-1, min(1, y.imag)))
            peak = max(peak, largest)
            samples[i] = y
        output = _db(output_energy / count)
        desired = output - self.path_loss_db
        return dict(samples=samples, paOutputDbm=output, desiredInputDbm=desired,
                    noiseInputDbm=noise, bandwidthHz=rate, thermalSnrDb=desired - noise,
                    noiseFigureDb=self.noise_figure_db, noiseSeed=self.noise_seed,
                    blockerCount=len(tones), adcOverloads=overloads, clip=self.clip,
                    peakComponentBeforeClip=peak, belowTableSamples=below,
                    paReference=self.pa.reference if self.pa else None)


def run_frontend(settings, model, **runtime):
    """Use the Studio decoder and attach the physical reference-plane budget."""
    if not isinstance(model, FrontEnd):
        raise ValueError("Expected a FrontEnd")
    report = {}

    def channel(samples, config):
        measured = model.analyze(samples, config)
        waveform = measured.pop("samples")
        report.update(measured)
        return waveform

    result = run_ofdm(settings, channel=channel, **runtime)
    report["model"] = asdict(model)
    result["frontEnd"] = report
    return result
