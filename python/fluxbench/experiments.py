"""Reproducible packet error sweeps over virtual radios and channels."""
from __future__ import annotations

from dataclasses import asdict, dataclass
from html import escape
from itertools import product
import json
import hashlib
import inspect
import pickle
import math
from numbers import Integral, Real
from pathlib import Path
from statistics import NormalDist

from .report_provenance import ReportProvenance, capture_report_provenance


SNR_REFERENCE = "mean_active_signal_power"


def _bpsk(bits):
    return 0.5 - bits


def _hard_decision(samples):
    return samples.real < 0


def _positive_int(name, value):
    if isinstance(value, bool) or not isinstance(value, Integral) or value < 1:
        raise ValueError(f"{name} must be a positive integer")
    return int(value)


def _axis(name, value, convert):
    if isinstance(value, (str, Real)) or callable(value) or hasattr(value, "to_dict"):
        value = (value,)
    try:
        values = tuple(convert(item) for item in value)
    except TypeError as exc:
        raise ValueError(f"{name} must be a value or iterable of values") from exc
    if not values:
        raise ValueError(f"{name} must have at least one value")
    return values


def _finite(value):
    if isinstance(value, bool) or not isinstance(value, Real) or not math.isfinite(value):
        raise ValueError("sweep values must be finite numbers")
    return float(value)


def _name(value, supported):
    if not isinstance(value, str) or value not in supported:
        raise ValueError(f"expected one of {', '.join(supported)}, got {value!r}")
    return value


def _seed(value):
    if isinstance(value, bool) or not isinstance(value, Integral) or value < 0:
        raise ValueError("seed must be a nonnegative integer")
    return int(value)


def _wilson(errors, count, z):
    if not count:
        return None
    observed = errors / count
    scale = z * z / count
    center = (observed + scale / 2) / (1 + scale)
    radius = z * math.sqrt((observed * (1 - observed) + scale / 4) / count) / (1 + scale)
    low = 0.0 if errors == 0 else max(0.0, center - radius)
    high = 1.0 if errors == count else min(1.0, center + radius)
    return low, high


def _evm(reference, measured):
    """EVM after fitting one complex gain, without timing recovery."""
    import numpy as np

    with np.errstate(over="ignore", invalid="ignore", divide="ignore"):
        power = np.vdot(reference, reference).real
        if not np.isfinite(power) or power <= 0:
            return None
        gain = np.vdot(reference, measured) / power
        if not np.isfinite(gain) or abs(gain) < 1e-12:
            return None
        fitted = gain * reference
        residual = measured - fitted
        ratio = np.linalg.norm(residual) / np.linalg.norm(fitted)
    return float(ratio) if np.isfinite(ratio) else None


@dataclass(frozen=True)
class SweepPoint:
    radio: str
    channel: str
    snr_db: float
    clock_offset_ppm: float
    carrier_offset_hz: float = 0.0
    doppler_hz: float | None = None
    channel_config: str = ""
    random_start_s: float = 0.0


@dataclass(frozen=True)
class TrialResult:
    point: SweepPoint
    trial: int
    seed: int
    bit_errors: int | None
    bit_count: int
    error: str | None = None
    evm: float | None = None
    rx_samples: int = 0
    rx_clipped: int = 0
    filter_latency_samples: int | None = None

    @property
    def saturation_fraction(self):
        return self.rx_clipped / self.rx_samples if self.rx_samples else None

    @property
    def failed(self):
        return self.error is not None or bool(self.bit_errors)


@dataclass(frozen=True)
class SweepResult:
    point: SweepPoint
    trials: int
    bit_errors: int
    compared_bits: int
    packet_errors: int
    trial_errors: int
    ber: float | None
    per: float
    ber_interval: tuple[float, float] | None
    per_interval: tuple[float, float]
    evm: float | None = None
    saturation_fraction: float | None = None
    rx_samples: int = 0
    rx_clipped: int = 0


@dataclass(frozen=True)
class ExperimentResults:
    """Summary rows and replayable trial records from a completed sweep."""

    seed: int
    packet_bits: int
    sample_rate: float
    frequency: float
    gain: float
    confidence: float
    rows: tuple[SweepResult, ...]
    trials: tuple[TrialResult, ...]
    requested_trials: int | None = None
    stop_after_errors: int | None = None
    provenance: ReportProvenance | None = None
    signal_power: float | None = None

    @property
    def failures(self):
        """Packets with bit errors or without a valid decoded result."""
        return tuple(trial for trial in self.trials if trial.failed)

    def to_dict(self):
        """Return a versioned, JSON-compatible result."""
        report = asdict(self)
        report["schemaVersion"] = 6
        report.pop("provenance")
        if self.provenance is not None:
            report.update(self.provenance.to_dict())
        else:
            report.update(tools=None, modemSourceSha256=None, modemSourceSha256Scope="unavailable")
        report["snrReference"] = SNR_REFERENCE if self.signal_power is None else "explicit_received_power"
        report["rows"] = list(report["rows"])
        report["trials"] = [
            {**record, "failed": trial.failed, "saturation_fraction": trial.saturation_fraction}
            for record, trial in zip(report["trials"], self.trials)
        ]
        return report

    def to_json(self, path=None):
        """Serialize results and optionally write the JSON to a file."""
        report = json.dumps(self.to_dict(), indent=2, allow_nan=False)
        if path is not None:
            Path(path).write_text(report + "\n", encoding="utf-8")
        return report

    def dashboard(self, path="fluxbench-sweep.html"):
        """Write a standalone HTML dashboard and return its path."""
        output = Path(path)
        output.write_text(_dashboard(self), encoding="utf-8")
        return output


def _seed_config(config):
    # Keep the pre-v6 RNG stream so padding corrections can be compared
    # using identical bits, fading and Gaussian draws.
    if config.get("snr_mode") == "active":
        return dict(config, snr_mode="average")
    return config


def _sweep_channel(model, snr, doppler):
    from . import channels
    if isinstance(model, str):
        models = {"awgn": channels.AWGN, "rayleigh": channels.Rayleigh,
                  "rician": channels.Rician, "nakagami": channels.Nakagami}
        if model in models:
            model = models[model]()
        elif model.upper() in ("TDL-A", "TDL-B", "TDL-C", "TDL-D", "TDL-E"):
            model = channels.TDLProfile(model)
        else:
            raise ValueError(f"Unknown sweep channel {model!r}")
    elif callable(model):
        signature = inspect.signature(model)
        try:
            signature.bind(snr_db=snr, doppler_hz=doppler)
        except TypeError:
            signature.bind()
            model = model()
        else:
            model = model(snr_db=snr, doppler_hz=doppler)
    supported = (channels.AWGN, channels.Rayleigh, channels.Rician, channels.Nakagami,
                 channels.TDLProfile, channels.Ideal)
    if type(model) not in supported:
        raise TypeError("Unsupported sweep channel: use a registered normalized scalar channel object or factory")
    config = model.to_dict()
    kind = config["type"]
    if doppler is not None:
        if "doppler_hz" not in config and doppler != 0:
            raise ValueError(f"Doppler unsupported by {kind}")
        if "doppler_hz" in config:
            config["doppler_hz"] = doppler
    if kind in ("AWGN", "Rayleigh", "Rician"):
        config.update(snr_db=snr, snr_mode="active")
    channels.from_dict(config)
    identity = {k:v for k,v in config.items() if k not in ("snr_db", "doppler_hz")}
    default = {"AWGN": channels.AWGN, "Rayleigh": channels.Rayleigh,
               "Rician": channels.Rician, "Nakagami": channels.Nakagami, "Ideal": channels.Ideal}
    label = config.get("profile", kind.lower())
    if kind in default:
        original = {k:v for k,v in default[kind]().to_dict().items() if k not in ("snr_db", "doppler_hz")}
    else:
        original = {k:v for k,v in channels.TDLProfile(config["profile"]).to_dict().items() if k not in ("snr_db","doppler_hz")}
    if identity != original:
        label += ":"+hashlib.sha256(json.dumps(_seed_config(identity),sort_keys=True).encode()).hexdigest()[:10]
    return label, config


class _NoisyPropagation:
    """Normalized propagation followed by a burst-referenced AWGN stage."""
    def __init__(self, model, snr, mean_gain):
        from .channels import AWGN
        self.model, self._noise = model, AWGN(snr)
        self.latency_samples = getattr(model, "latency_samples", 0)
        self.mean_gain = mean_gain

    def process(self, iq, *, sample_rate, time, rng):
        output = self.model.process(iq, sample_rate=sample_rate,time=time,rng=rng)
        return self._noise._add_noise(output, sample_rate=sample_rate, time=time, rng=rng,
                                   source=iq, gain=self.mean_gain, latency=self.latency_samples)


def _channel_for_point(point):
    from . import channels
    if point.channel_config:
        config = json.loads(point.channel_config)
    else:
        _, config = _sweep_channel(point.channel, point.snr_db, point.doppler_hz)
    model = channels.from_dict(config)
    if isinstance(model, (channels.AWGN, channels.Rayleigh)):
        return model
    gain = config.get("omega", 1) * 10**(-config.get("path_loss_db",0)/10)
    return _NoisyPropagation(model, point.snr_db, gain)

class Experiment:
    """Sweep a packet modulator and demodulator through virtual RF conditions.

    The transmitter accepts a 1-D binary NumPy array and returns 1-D IQ
    samples. The receiver accepts complex samples and returns one binary
    value per original bit. With no callbacks, use hard-decision BPSK.
    """

    def __init__(
        self, *, transmitter=None, receiver=None, seed=0, packet_bits=256,
        sample_rate=2_000_000, frequency=915_000_000, gain=0, confidence=0.95,
        signal_power=None, require_unambiguous_power=False,
    ):
        for name, callback in (("transmitter", transmitter), ("receiver", receiver)):
            if callback is not None and not callable(callback):
                raise TypeError(f"{name} must be callable")
        self.transmitter = _bpsk if transmitter is None else transmitter
        self.receiver = _hard_decision if receiver is None else receiver
        self.seed = _seed(seed)
        self.packet_bits = _positive_int("packet_bits", packet_bits)
        self.sample_rate = _finite(sample_rate)
        self.frequency = _finite(frequency)
        self.gain = _finite(gain)
        self.signal_power = None if signal_power is None else _finite(signal_power)
        if self.signal_power is not None and self.signal_power <= 0:
            raise ValueError("signal_power must be positive")
        self.require_unambiguous_power = require_unambiguous_power
        self.confidence = _finite(confidence)
        if self.sample_rate <= 0 or self.frequency <= 0:
            raise ValueError("sample_rate and frequency must be positive")
        if not 0 < self.confidence < 1:
            raise ValueError("confidence must be between zero and one")
        self.sweep()

    def sweep(self, *, radio="ideal", channel="awgn", snr_db=(0, 5, 10),
              clock_offset_ppm=0, carrier_offset_hz=0, doppler_hz=None,
              random_start_s=0, trials=10, stop_after_errors=None):
        """Set a Cartesian grid and the number of independent trials per point."""
        from .devices import Device

        def radio_model(value):
            if not Device(value).can_tx:
                raise ValueError(f"{value!r} is receive-only and cannot be swept as a radio pair")
            return value

        radios = _axis("radio", radio, radio_model)
        models = _axis("channel", channel, lambda v: v)
        snrs = _axis("snr_db", snr_db, _finite)
        offsets = _axis("clock_offset_ppm", clock_offset_ppm, _finite)
        carriers = _axis("carrier_offset_hz", carrier_offset_hz, _finite)
        dopplers = _axis("doppler_hz", (None,) if doppler_hz is None else doppler_hz,
                         lambda v: None if v is None else _finite(v))
        if any(offset <= -1_000_000 for offset in offsets):
            raise ValueError("clock_offset_ppm must exceed -1000000")
        if any(d is not None and d < 0 for d in dopplers):
            raise ValueError("doppler_hz must be nonnegative")
        max_start = _finite(random_start_s)
        if max_start < 0 or max_start*self.sample_rate > 1_000_000:
            raise ValueError("random_start_s must be nonnegative and at most one million samples")
        count = _positive_int("trials", trials)
        stop = None if stop_after_errors is None else _positive_int("stop_after_errors", stop_after_errors)
        points = []
        for radio, model, snr, ppm, cfo, doppler in product(radios, models, snrs, offsets, carriers, dopplers):
            label, config = _sweep_channel(model, snr, doppler)
            canonical = json.dumps(config, sort_keys=True, separators=(",", ":"), allow_nan=False)
            points.append(SweepPoint(radio,label,snr,ppm,cfo,config.get("doppler_hz"),canonical,max_start))
        if len(set(points)) != len(points):
            raise ValueError("Duplicate sweep conditions")
        self._points = tuple(points)
        self._trial_count = count
        self._stop_after_errors = stop
        return self

    def _trial(self, point, trial, seed):
        import numpy as np

        from .world import World

        payload_seed, world_seed, start_seed = np.random.SeedSequence(seed).spawn(3)
        rng = np.random.default_rng(payload_seed)
        bits = rng.integers(0, 2, self.packet_bits, dtype=np.uint8)
        world = World(seed=int(world_seed.generate_state(1, dtype=np.uint64)[0]), trace_samples=0)
        tx = world.add_radio(point.radio)
        rx = world.add_radio(point.radio)
        config = dict(sample_rate=self.sample_rate, frequency=self.frequency)
        # Match the two full-scale references before applying user RX gain.
        reference_gain = rx.profile.rx_full_scale_dbm - tx.profile.tx_full_scale_dbm
        tx.configure(**config, clock_ppm=0)
        rx.configure(**config, gain=reference_gain + self.gain, clock_ppm=point.clock_offset_ppm,
                     lo_offset_hz=-point.carrier_offset_hz)
        model = _channel_for_point(point)
        try:
            iq = np.asarray(self.transmitter(bits.copy()), dtype=np.complex128)
            if iq.ndim != 1 or not iq.size or not np.isfinite(iq).all():
                raise ValueError("transmitter must return nonempty finite 1-D IQ")
        except Exception as exc:
            return TrialResult(point, trial, seed, None, 0, f"Transmitter: {type(exc).__name__}: {exc}")
        try:
            if point.random_start_s:
                max_ticks = int(point.random_start_s * rx.rate)
                if max_ticks > 1_000_000:
                    raise ValueError("Random start exceeds one million receiver ticks")
                ticks = int(np.random.default_rng(start_seed).integers(max_ticks + 1))
            else:
                ticks = 0
            noise = getattr(model, "_noise", model)
            if self.signal_power is not None:
                noise.signal_power = self.signal_power
            elif self.require_unambiguous_power:
                magnitudes = np.abs(iq[iq != 0])
                if magnitudes.size and not np.allclose(magnitudes, magnitudes[0], rtol=1e-12, atol=0):
                    return TrialResult(point, trial, seed, None, 0,
                                       "Variable envelope or idle leakage requires signal_power")
            world.connect(tx, rx, model)
            tx.send(iq, at=ticks/rx.rate)
            linked = world._links[-1].channel
            # Align the RX window with the packet after the causal filter.
            # Physical tap delays and sampling offsets remain observable.
            latency = getattr(linked, "latency_samples", 0)
            if ticks + latency:
                rx.receive(ticks + latency)
            before = rx.stats
            samples = rx.receive(iq.size)
        except Exception as exc:
            return TrialResult(point, trial, seed, None, 0, f"Simulation: {type(exc).__name__}: {exc}")

        measurements = dict(
            filter_latency_samples=latency,
            evm=_evm(iq, samples),
            rx_samples=rx.stats["rx_samples"] - before["rx_samples"],
            rx_clipped=rx.stats["rx_clipped"] - before["rx_clipped"],
        )
        if not np.any(iq):
            return TrialResult(point, trial, seed, None, 0,
                               "No active signal for SNR verification", **measurements)
        try:
            decoded = np.asarray(self.receiver(samples))
            if decoded.shape != bits.shape or not np.isin(decoded, [0, 1]).all():
                raise ValueError(f"receiver must return exactly {bits.size} binary values")
        except Exception as exc:
            return TrialResult(
                point, trial, seed, None, 0, f"Receiver: {type(exc).__name__}: {exc}", **measurements,
            )
        errors = int(np.count_nonzero(decoded != bits))
        return TrialResult(point, trial, seed, errors, int(bits.size), **measurements)

    def replay(self, trial):
        """Rerun a TrialResult with its exact payload and world seeds."""
        if not isinstance(trial, TrialResult):
            raise TypeError("replay expects a TrialResult")
        return self._trial(trial.point, trial.trial, trial.seed)

    def _point_trials(self, point):
        import numpy as np
        key_fields = asdict(point)
        if point.channel_config:
            config = _seed_config(json.loads(point.channel_config))
            key_fields["channel_config"] = json.dumps(config, sort_keys=True, separators=(",", ":"))
        digest = hashlib.sha256(json.dumps(key_fields, sort_keys=True,
                                            separators=(",", ":")).encode()).digest()
        key = tuple(int.from_bytes(digest[i:i+4], "little") for i in range(0, 32, 4))
        trials = []
        errors = 0
        for index in range(self._trial_count):
            sequence = np.random.SeedSequence(self.seed, spawn_key=(*key, index))
            seed = int(sequence.generate_state(1, dtype=np.uint64)[0])
            record = self._trial(point, index, seed)
            trials.append(record)
            errors += record.bit_errors or 0
            if self._stop_after_errors is not None and errors >= self._stop_after_errors:
                break
        return trials

    def run(self, *, processes=1):
        """Evaluate points deterministically; parallelism is between points."""
        from concurrent.futures import ProcessPoolExecutor
        import multiprocessing
        provenance = capture_report_provenance(self.transmitter, self.receiver)
        workers = _positive_int("processes", processes)
        if workers > 32:
            raise ValueError("processes must be at most 32")
        if workers == 1:
            batches = [self._point_trials(point) for point in self._points]
        else:
            try:
                pickle.dumps(self)
            except Exception as exc:
                raise ValueError("Parallel execution requires picklable top-level callbacks") from exc
            with ProcessPoolExecutor(max_workers=workers,
                                     mp_context=multiprocessing.get_context("spawn")) as executor:
                batches = list(executor.map(self._point_trials, self._points))
        rows = []
        all_trials = []
        z = -NormalDist().inv_cdf((1 - self.confidence) / 2)
        for point, trials in zip(self._points, batches):
            compared_bits = sum(record.bit_count for record in trials)
            bit_errors = sum(record.bit_errors or 0 for record in trials)
            packet_errors = sum(record.failed for record in trials)
            rx_samples = sum(record.rx_samples for record in trials)
            rx_clipped = sum(record.rx_clipped for record in trials)
            evm_trials = [record for record in trials if record.evm is not None]
            evm_samples = sum(record.rx_samples for record in evm_trials)
            evm = None
            if evm_samples:
                weighted = (math.sqrt(record.rx_samples / evm_samples) * record.evm for record in evm_trials)
                evm = math.hypot(*weighted)
            rows.append(SweepResult(
                point, len(trials), bit_errors, compared_bits,
                packet_errors, sum(record.error is not None for record in trials),
                bit_errors / compared_bits if compared_bits else None,
                packet_errors / len(trials),
                _wilson(bit_errors, compared_bits, z), _wilson(packet_errors, len(trials), z),
                evm, rx_clipped / rx_samples if rx_samples else None, rx_samples, rx_clipped,
            ))
            all_trials.extend(trials)
        return ExperimentResults(
            self.seed, self.packet_bits, self.sample_rate, self.frequency, self.gain,
            self.confidence, tuple(rows), tuple(all_trials), self._trial_count, self._stop_after_errors,
            provenance, self.signal_power,
        )


def _dashboard(results):
    def percent(rate):
        return "—" if rate is None else f"{100 * rate:.3g}%"

    def cell(rate, interval):
        if rate is None:
            return '<td><span class="muted">Unavailable</span></td>'
        low, high = map(percent, interval)
        return (
            f"<td><strong>{percent(rate)}</strong>"
            f'<small>{low} – {high}</small>'
            f'<meter min="0" max="1" value="{rate}" aria-label="{percent(rate)}"></meter></td>'
        )

    def point_attrs(point):
        return (f'data-radio="{escape(point.radio, quote=True)}" data-channel="{escape(point.channel, quote=True)}"'
                f' data-cfo="{point.carrier_offset_hz}" data-doppler="{point.doppler_hz}"')

    def point_cells(point):
        return (
            f"<td>{escape(point.radio)}</td><td>{escape(point.channel)}</td>"
            f"<td>{point.snr_db:g}</td><td>{point.clock_offset_ppm:g}</td>"
            f'<td>{point.carrier_offset_hz:g}</td><td>{point.doppler_hz}</td>'
        )

    rows = "".join(
        f'<tr {point_attrs(row.point)} data-snr="{row.point.snr_db}" '
        f'data-clock="{row.point.clock_offset_ppm}" data-ber="{row.ber if row.ber is not None else ""}">'
        f'{point_cells(row.point)}'
        f'<td>{row.trials:,}</td>{cell(row.ber, row.ber_interval)}'
        f'{cell(row.per, row.per_interval)}<td>{percent(row.evm)}</td>'
        f'<td>{percent(row.saturation_fraction)}</td><td>{row.trial_errors:,}</td></tr>'
        for row in results.rows
    )
    failures = results.failures
    failure_rows = "".join(
        f'<tr {point_attrs(trial.point)}>{point_cells(trial.point)}'
        f'<td>{trial.trial}</td><td><code>{trial.seed}</code></td>'
        f'<td>{percent(trial.evm)}</td><td>{percent(trial.saturation_fraction)}</td>'
        f'<td>{escape(trial.error) if trial.error else f"{trial.bit_errors:,} bit errors"}</td></tr>'
        for trial in failures
    )

    def filters(axis):
        values = sorted({getattr(row.point, axis) for row in results.rows})
        options = "".join(
            f'<option value="{escape(value, quote=True)}">{escape(value)}</option>' for value in values
        )
        return f'<label>{axis.title()} <select data-axis="{axis}"><option value="">All</option>{options}</select></label>'

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FluxBench · Experiment sweep</title>
<style>
:root {{ color-scheme: dark; font-family: system-ui, sans-serif; color: #ebf2f8;
  background: #101923; font-variant-numeric: tabular-nums; }}
body {{ margin: 0; }}
main {{ max-width: 76rem; margin: auto; padding: 3rem clamp(1rem, 5vw, 4rem); }}
header {{ border-top: 3px solid #6be4bf; padding-top: 1.5rem; }}
.brand {{ color: #6be4bf; font: 700 .85rem ui-monospace, monospace; letter-spacing: .12em; }}
h1 {{ font-size: clamp(2.1rem, 5vw, 3.8rem); margin: .4rem 0; letter-spacing: -.05em; }}
h2 {{ margin: 0; font-size: 1.25rem; }}
.meta, .muted, td small {{ color: #afc0cf; }}
dl {{ display: grid; grid-template-columns: repeat(auto-fit,minmax(9rem, 1fr)); gap: .75rem; margin: 2rem 0; }}
dl div {{ padding: 1rem; border: 1px solid #354759; border-radius: .65rem; background: #172534; }}
dt {{ color: #afc0cf; font-size: .9rem; }}
dd {{ margin: .2rem 0 0; font-size: 1.55rem; font-weight: 650; }}
section, details {{ background: #172534; border: 1px solid #354759; border-radius: .65rem; margin: 1rem 0; }}
.toolbar {{ display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding: 1rem; }}
.toolbar h2 {{ flex: 1 1 12rem; }}
label {{ color: #c3d1db; }}
select {{ background: #101923; border: 1px solid #536a7d; border-radius: .3rem; padding: .35rem; color: inherit; }}
:focus-visible {{ outline: 2px solid #6be4bf; outline-offset: 3px; }}
.scroll {{ overflow: auto; }}
figure {{ margin: 0 1rem 1rem; }}
canvas {{ display: block; width: 100%; height: 220px; }}
figcaption {{ margin-top: .5rem; color: #afc0cf; font-size: .82rem; }}
table {{ border-collapse: collapse; width: 100%; text-align: left; }}
th, td {{ border-top: 1px solid #354759; padding: .7rem 1rem; }}
th {{ color: #c2d4e5; background: #111f2c; font-size: .85rem; }}
td small {{ display: block; white-space: nowrap; }}
meter {{ display: block; width: 7rem; height: .45rem; margin-top: .25rem; }}
meter::-webkit-meter-optimum-value {{ background: #6be4bf; }}
meter::-moz-meter-bar {{ background: #6be4bf; }}
summary {{ cursor: pointer; padding: 1rem; font-weight: 650; }}
.note {{ padding: 0 1rem; color: #afc0cf; font-size: .88rem; }}
</style>
</head>
<body><main>
<header>
<div class="brand">FLUXBENCH</div>
<h1>Experiment sweep</h1>
<p class="meta">Seed <code>{results.seed}</code> · {results.packet_bits:,} bits per packet ·
{results.sample_rate / 1e6:g} MS/s · {results.frequency / 1e6:g} MHz · {results.gain:g} dB additional RX gain</p>
</header>
<dl>
<div><dt>Sweep points</dt><dd>{len(results.rows):,}</dd></div>
<div><dt>Packet trials</dt><dd>{len(results.trials):,}</dd></div>
<div><dt>Packet errors</dt><dd>{len(failures):,}</dd></div>
<div><dt>Callback errors</dt><dd>{sum(row.trial_errors for row in results.rows):,}</dd></div>
</dl>
<section aria-labelledby="results">
<div class="toolbar"><h2 id="results">Error rates by condition</h2>{filters("radio")}{filters("channel")}</div>
<p class="note">BER uses packets with a valid bit count. PER includes callback errors.
Ranges show {100 * results.confidence:g}% Wilson intervals (nominal for correlated bit errors or adaptive early stopping).
Raw EVM compensates for one complex gain per packet. RX saturation counts clipped ADC samples.</p>
<p id="selection" class="note" role="status"></p>
<figure id="curve" hidden>
<canvas id="ber-chart" role="img" aria-label="BER versus SNR by radio, channel and clock offset">
See the error rates table for the chart data.
</canvas>
<figcaption id="series-key"></figcaption>
</figure>
<div class="scroll" tabindex="0" aria-label="Sweep results"><table aria-labelledby="results"><thead><tr>
<th scope="col">Radio</th><th scope="col">Channel</th><th scope="col">SNR (dB)</th>
<th scope="col">RX clock (ppm)</th><th scope="col">CFO (Hz)</th><th scope="col">Doppler (Hz)</th><th scope="col">Trials</th><th scope="col">BER</th>
<th scope="col">PER</th><th scope="col">Raw EVM</th><th scope="col">RX saturation</th><th scope="col">Callback errors</th>
</tr></thead><tbody id="points">{rows}</tbody></table></div>
</section>
<details>
<summary>Packet failures and replay seeds ({len(failures):,})</summary>
<div class="scroll" tabindex="0" aria-label="Failure details"><table aria-label="Packet failures"><thead><tr>
<th scope="col">Radio</th><th scope="col">Channel</th><th scope="col">SNR (dB)</th>
<th scope="col">RX clock (ppm)</th><th scope="col">CFO (Hz)</th><th scope="col">Doppler (Hz)</th><th scope="col">Trial index</th><th scope="col">Seed</th><th scope="col">Raw EVM</th><th scope="col">RX saturation</th><th scope="col">Outcome</th>
</tr></thead><tbody>{failure_rows}</tbody></table></div>
</details>
</main>
<script>
const filters = [...document.querySelectorAll('select[data-axis]')];
const pointRows = [...document.querySelectorAll('#points tr')];
const rows = [...document.querySelectorAll('tr[data-radio]')];
const selection = document.querySelector('#selection');
{_CURVE_JS}
function update() {{
  let count = 0;
  for (const row of rows) {{
    row.hidden = !filters.every(filter => !filter.value || row.dataset[filter.dataset.axis] === filter.value);
    if (!row.hidden && row.parentElement.id === 'points') count++;
  }}
  selection.textContent = count + ' of {len(results.rows)} sweep points shown';
  drawCurve();
}}
for (const filter of filters) filter.addEventListener('change', update);
update();
window.addEventListener('resize', drawCurve);
</script>
</body></html>
"""


_CURVE_JS = """
const curve = document.querySelector('#curve');
const chart = document.querySelector('#ber-chart');
const seriesKey = document.querySelector('#series-key');
const palette = ['#6be4bf', '#92b7ff', '#ffd07d', '#f7a3d8', '#e3b8ff', '#ff9d90'];
const context = chart.getContext('2d');

function drawCurve() {
  if (!context) return;
  const series = new Map();
  let first = Infinity, last = -Infinity, lowest = 1;
  let hasZero = false;
  for (const row of pointRows) {
    if (row.hidden || row.dataset.ber === '') continue;
    const {radio, channel, clock, cfo, doppler, snr, ber} = row.dataset;
    const key = radio + ' / ' + channel + ' / ' + clock + ' ppm / CFO ' + cfo + ' Hz / Doppler ' + doppler;
    if (!series.has(key)) series.set(key, []);
    const x = Number(snr), y = Number(ber);
    series.get(key).push([x, y]);
    first = Math.min(first, x);
    last = Math.max(last, x);
    if (y > 0) lowest = Math.min(lowest, y);
    else hasZero = true;
  }
  curve.hidden = series.size === 0;
  if (curve.hidden) return;
  const dpr = window.devicePixelRatio || 1;
  const width = chart.clientWidth, height = chart.clientHeight;
  chart.width = width * dpr;
  chart.height = height * dpr;
  context.scale(dpr, dpr);
  const left = 75, right = width - 18, top = 14, bottom = height - 38;
  const lowestDecade = Math.min(-2, Math.floor(Math.log10(lowest)));
  const zeroBin = lowestDecade - (hasZero ? 1 : 0);
  const x = value => first === last ? (left + right) / 2 :
    left + ((value - first) / (last - first)) * (right - left);
  const y = value => top + (bottom - top) * ((value ? Math.log10(value) : zeroBin) / zeroBin);
  context.font = '12px system-ui, sans-serif';
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  context.fillStyle = '#afc0cf';
  context.strokeStyle = '#354759';
  const ticks = [];
  for (let decade = 0; decade >= lowestDecade; decade -= Math.ceil(-lowestDecade / 5)) {
    ticks.push([10 ** decade, decade >= -4 ? Number((100 * 10 ** decade).toPrecision(1)) + '%' : '1e' + (decade + 2) + '%']);
  }
  if (hasZero) ticks.push([0, '0']);
  for (const [value, label] of ticks) {
    context.beginPath();
    context.moveTo(left, y(value));
    context.lineTo(right, y(value));
    context.stroke();
    context.fillText(label, left - 7, y(value));
  }
  context.textAlign = 'center';
  context.save();
  context.translate(10, (top + bottom) / 2);
  context.rotate(-Math.PI / 2);
  context.fillText('BER', 0, 0);
  context.restore();
  context.fillText('SNR (dB)', (left + right) / 2, height - 5);
  const tickCount = first === last ? 1 : (width >= 420 ? 5 : 3);
  for (let i = 0; i < tickCount; i++) {
    const fraction = i / Math.max(1, tickCount - 1);
    const tick = (1 - fraction) * first + fraction * last;
    context.fillText(Number(tick.toPrecision(4)), x(tick), bottom + 12);
  }
  seriesKey.replaceChildren();
  let index = 0;
  for (const [label, points] of series) {
    const color = palette[index % palette.length];
    const dash = [[], [6, 3], [2, 3]][Math.floor(index / palette.length) % 3];
    context.strokeStyle = context.fillStyle = color;
    context.setLineDash(dash);
    points.sort((a, b) => a[0] - b[0]);
    context.beginPath();
    for (const [snr, rate] of points) context.lineTo(x(snr), y(rate));
    context.stroke();
    for (const [snr, rate] of points) {
      context.beginPath();
      context.arc(x(snr), y(rate), 2.4, 0, 2 * Math.PI);
      context.fill();
    }
    if (index < palette.length) {
      const entry = document.createElement('span');
      entry.style.color = color;
      entry.textContent = (index ? ' · ' : '') + label;
      seriesKey.append(entry);
    }
    index++;
  }
  if (series.size > palette.length) seriesKey.append(' · +' + (series.size - palette.length) + ' more series');
  if (hasZero) seriesKey.append(' · Zero observed BER is shown on its own baseline.');
}
"""
