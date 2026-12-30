"""Checked import and fixed-IS, fixed-RS forward DC regression."""
from decimal import Decimal
from datetime import datetime, timezone
from math import hypot, log1p, sqrt
from statistics import mean, stdev
import re

from .bench import COOL_S, REPEATS, SETTLE_S, WIRING, check_pair, require, within
from .prediction import COMMIT, COMMITTED, DIGEST, verify


def timestamp(text):
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def validate(run, frozen, protocol=None):
    digest, committed, wiring, version, minimum = (
        (protocol.DIGEST, protocol.COMMITTED, protocol.WIRING, "fluxbench.forward.v2", 18)
        if protocol else (DIGEST, COMMITTED, WIRING, "fluxbench.forward.v1", 26))
    require(run["freeze_sha256"] == digest and
            timestamp(committed) < timestamp(run["started_utc"]) <= datetime.now(timezone.utc),
            "Need earlier frozen prediction and UTC acquisition time")
    require(run["format"] == version and run["part"] == frozen["part"]
            and run["origin"] in ("synthetic", "measurement"), "Unexpected sample")
    require(run["setup"] == wiring and within(run["temperature_C"], minimum, 28)
            and within(run["input_ohm"], 1e6, 1e12)
            and within(run["settle_s"], SETTLE_S, 3) and within(run["cool_s"], COOL_S, 3600),
            "Outside protocol")
    fields = [run["sample"], run["photo"]]
    for name in ("supply", "ammeter", "voltmeter"):
        device = run["instruments"][name]
        fields.extend([device["id"], device["calibration"]])
    require(all(isinstance(x, str) and x.strip() for x in fields), "Missing provenance")
    if run["origin"] == "measurement":
        require(not any(re.search("mock|synthetic", x, re.I) for x in fields)
                and re.fullmatch(r".+#sha256=[0-9a-f]{64}", run["photo"]),
                "Real run requires own provenance and photo reference")
    for field in ("accuracy_A", "accuracy_V", "setup_A", "setup_V"):
        require(within(run["bounds"][field], 1e-15, 1), "Missing absolute bound")
    require(isinstance(run["points"], list) and len(run["points"]) == len(frozen["points"]),
            "Incomplete sweep")


def uncertainty(samples, accuracy, setup):
    # Independent rectangular half-widths and standard uncertainty of mean.
    return hypot(stdev(samples) / sqrt(len(samples)), accuracy / sqrt(3), setup / sqrt(3))


def summarize(point, prediction, resistance, bounds, protocol, temp):
    target = prediction["target_A"]
    require(point["target_A"] == target, "Wrong target or order")
    amps, volts = point["raw_A"], point["raw_V"]
    require(all(isinstance(x, list) and len(x) == REPEATS for x in (amps, volts)),
            "Need three pairs")
    if protocol:
        corrected = protocol.check(point, prediction, resistance, temp)
        predicted = protocol.interpolate(prediction, temp, mean(corrected))
    else:
        corrected = [check_pair(a, v, target, resistance) for a, v in zip(amps, volts)]
        predicted = prediction["V"]
    u_v = uncertainty(volts, bounds["accuracy_V"], bounds["setup_V"])
    u_a = uncertainty(corrected, bounds["accuracy_A"], bounds["setup_A"])
    return dict(target_A=target, diode_A=mean(corrected), observed_V=mean(volts), u_V=u_v,
                u_A=hypot(u_a, hypot(bounds["accuracy_V"], bounds["setup_V"]) / (sqrt(3) * resistance)),
                predicted_V=predicted, prediction_u_V=prediction.get("u_V"),
                error_V=mean(volts) - predicted, split=prediction["split"])


def forward(fit, amps):
    return fit["slope_V"] * log1p(amps / fit["IS_A"]) + fit["RS_ohm"] * amps


def analyze(run):
    from . import manual
    protocol = manual if isinstance(run, dict) and run.get("format") == "fluxbench.forward.v2" else None
    frozen = protocol.verify() if protocol else verify()
    try:
        validate(run, frozen, protocol)
        rows = [summarize(p, q, run["input_ohm"], run["bounds"], protocol, run["temperature_C"])
                for p, q in zip(run["points"], frozen["points"])]
    except (TypeError, KeyError, IndexError, OverflowError) as error:
        raise ValueError("Malformed passport record") from error

    decision = {}
    if protocol:
        # Compare decimal meter values without cancellation at the inclusive limit.
        peak = max(abs(Decimal(str(row["observed_V"])) - Decimal(str(row["predicted_V"]))) for row in rows)
        decision = dict(verdict="passed" if peak <= Decimal(str(frozen["max_error_V"])) else "failed",
                        peak_error_V=float(peak), limit_V=frozen["max_error_V"],
                        model_half_width_V=frozen["model_half_width_V"])
    train = [i for i, row in enumerate(rows) if row["split"] == "train"]
    held = [i for i, row in enumerate(rows) if row["split"] == "held_out"]
    saturation, rs = frozen["diode"]["value"], frozen["diode"]["rs"]
    x = [log1p(rows[i]["diode_A"] / saturation) for i in train]
    y = [rows[i]["observed_V"] - rs * rows[i]["diode_A"] for i in train]
    slope = sum(a*b for a, b in zip(x, y)) / sum(a*a for a in x)
    fit = dict(slope_V=slope, IS_A=saturation, RS_ohm=rs)
    for row in rows:
        row["fit_error_V"] = row["observed_V"] - forward(fit, row["diode_A"])
    return dict(origin=run["origin"], part=frozen["part"], trust="V2", fit=fit,
                freeze_sha256=run["freeze_sha256"], freeze_commit=protocol.COMMIT if protocol else COMMIT,
                **decision, train=train, held_out=held,
                validation_rmse_V=sqrt(mean(rows[i]["fit_error_V"]**2 for i in held)),
                validity=dict(min_A=rows[0]["diode_A"], max_A=rows[-1]["diode_A"],
                              temperature_C=run["temperature_C"], mode="forward DC"),
                points=rows, raw=run)


def evaluate(result, current_A, temperature_C):
    require(within(current_A, 0, 1e6) and within(temperature_C, -273, 1e6), "Invalid query")
    domain = result["validity"]
    inside = (domain["min_A"] <= current_A <= domain["max_A"]
              and temperature_C == domain["temperature_C"])
    return dict(origin=result["origin"], trust="V2" if inside else "V0",
                warning=None if inside else "Outside fitted forward DC range",
                fit_V=forward(result["fit"], current_A) if inside else None)
