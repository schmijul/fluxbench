"""Complex baseband samples through a Workbench RF project (local Node bridge)."""
from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
from typing import Any, Mapping, Sequence

from . import FluxBenchError, _rf_project_bytes
from .runtime import runtime_root

_MAX_SAMPLES = 4_194_304
_MAX_BATCH_SAMPLES = 8_388_608
_MAX_CASES = 512
_MAX_HEADER = 16_000_000
_MAX_TIMEOUT = 300.0


def run_rf_iq_project(
    project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any],
    samples: Any, *, sample_rate: float, tx_id: str, rx_id: str, seed: int = 1,
    noise: bool = True, unit_power_dbm: float | None = None, delay: bool = False,
    phase_deg: float = 0.0, cfo_hz: float = 0.0, sc16: bool = False,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 60,
) -> dict[str, Any]:
    """Send complex TX samples through a Workbench project; return the RX samples.

    One complex gain from the project's power budget (cables, antenna gains,
    free-space loss), seeded white receiver noise from the RX `noiseFigureDb`,
    optional whole-sample path delay, carrier phase and frequency offset, and
    optional SC16 codes scaled by the RX `rxFullScaleDbm`. `unit_power_dbm` is
    the dBm a mean |x|² of 1.0 stands for; by default the input's mean power is
    the TX `txPower`. The output uses the same units as the input.
    """
    return run_rf_iq_many([project_path_or_dict], samples, sample_rate=sample_rate, tx_id=tx_id,
                          rx_id=rx_id, seed=seed, noise=noise, unit_power_dbm=unit_power_dbm,
                          delay=delay, phase_deg=phase_deg, cfo_hz=cfo_hz, sc16=sc16,
                          repo_root=repo_root, node=node, timeout=timeout, _single=True)[0]


def run_rf_iq_many(
    projects: Sequence[str | os.PathLike[str] | Mapping[str, Any]],
    samples: Any, *, sample_rate: float, tx_id: str, rx_id: str, seed: int = 1,
    noise: bool = True, unit_power_dbm: float | None = None, delay: bool = False,
    phase_deg: float = 0.0, cfo_hz: float = 0.0, sc16: bool = False,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 60, _single: bool = False,
) -> list[dict[str, Any]]:
    """Run the same samples through 1–512 projects in one Node process.

    Every case uses the same options and seed, so the noise sequence is the
    same in each case. Results keep the input order; a failing case fails the
    whole batch with its zero-based index.
    """
    try:
        import numpy as np
    except ImportError as exc:
        raise FluxBenchError("NumPy is required for I/Q runs: pip install numpy") from exc
    if isinstance(projects, (str, bytes, bytearray)) or not isinstance(projects, Sequence):
        raise ValueError("projects must be a sequence of project files or mappings")
    if not 1 <= len(projects) <= _MAX_CASES:
        raise ValueError("projects must contain 1–512 cases")
    data = np.asarray(samples)
    if data.ndim != 1 or not (np.issubdtype(data.dtype, np.complexfloating)
                              or np.issubdtype(data.dtype, np.floating)
                              or np.issubdtype(data.dtype, np.integer)):
        raise ValueError("samples must be a 1-D numeric (complex) array")
    data = data.astype(np.complex128)
    if not 1 <= data.size <= _MAX_SAMPLES:
        raise ValueError(f"samples must contain 1–{_MAX_SAMPLES} values")
    if len(projects) * data.size > _MAX_BATCH_SAMPLES:
        raise ValueError(f"cases × samples must not exceed {_MAX_BATCH_SAMPLES}")
    if not np.isfinite(data).all():
        raise ValueError("samples must be finite")
    if unit_power_dbm is None and not data.any():
        raise ValueError("samples are all zero; pass unit_power_dbm to set their scale")
    options = {"txId": tx_id, "rxId": rx_id, "sampleRate": _real(sample_rate, "sample_rate", 1, 1e11),
               "seed": seed, "noise": noise, "unitPowerDbm": None if unit_power_dbm is None else
               _real(unit_power_dbm, "unit_power_dbm", -300, 300), "delay": delay,
               "phaseDeg": _real(phase_deg, "phase_deg", -36000, 36000),
               "cfoHz": _real(cfo_hz, "cfo_hz", -sample_rate / 2, sample_rate / 2), "sc16": sc16}
    for name, value in (("tx_id", tx_id), ("rx_id", rx_id)):
        if not isinstance(value, str) or not value:
            raise ValueError(f"{name} must be a non-empty part ID")
    if type(seed) is not int or not 0 <= seed <= 0xFFFFFFFF:
        raise ValueError("seed must be an integer from 0 to 4294967295")
    for name, value in (("noise", noise), ("delay", delay), ("sc16", sc16)):
        if type(value) is not bool:
            raise ValueError(f"{name} must be True or False")
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= _MAX_TIMEOUT:
        raise ValueError("timeout must be greater than zero and at most 300 seconds")
    if not isinstance(node, str) or not node:
        raise ValueError("node must be a non-empty executable name")

    parts = []
    for index, project in enumerate(projects):
        try:
            parts.append(_rf_project_bytes(project))
        except ValueError as exc:
            raise ValueError(str(exc) if _single else f"projects[{index}]: {exc}") from exc
    key = b'"project":' + parts[0] if _single else b'"projects":[' + b",".join(parts) + b"]"
    header = (b'{"schemaVersion":1,' + key + b',"options":'
              + json.dumps(options, separators=(",", ":"), allow_nan=False).encode()
              + b',"sampleCount":' + str(data.size).encode() + b"}")
    if len(header) > _MAX_HEADER:
        raise ValueError(f"request header exceeds {_MAX_HEADER} bytes")
    payload = struct.pack("<I", len(header)) + header + data.view(np.float64).astype("<f8").tobytes()

    root = runtime_root(repo_root)
    bridge = root / "cli" / "rf-iq-json.mjs"
    if not bridge.is_file() or not (root / "dist" / "rf-link" / "iq-channel.mjs").is_file():
        raise FluxBenchError("FluxBench RF I/Q bridge not found; pass repo_root pointing to the repository")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run([executable, str(bridge)], input=payload, capture_output=True,
                                   timeout=float(timeout), check=False, cwd=root)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("FluxBench RF I/Q run timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        try:
            reason = json.loads(completed.stderr).get("error", "bridge failed")
        except (ValueError, AttributeError):
            reason = completed.stderr.decode("utf-8", errors="replace").strip()[:500] or "bridge failed"
        raise FluxBenchError(f"FluxBench RF I/Q run failed: {reason}")
    return _parse_response(completed.stdout, data.size, len(parts), sc16, np)


def _real(value: Any, name: str, lo: float, hi: float) -> float:
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or not lo <= value <= hi):
        raise ValueError(f"{name} must be a finite number from {lo:g} to {hi:g}")
    return float(value)


def _parse_response(raw: bytes, count: int, cases: int, sc16: bool, np: Any) -> list[dict[str, Any]]:
    invalid = FluxBenchError("FluxBench RF I/Q bridge returned invalid data")
    try:
        (size,) = struct.unpack_from("<I", raw, 0)
        header = json.loads(raw[4:4 + size].decode("utf-8"))
        infos = header["results"]
        if header.get("schemaVersion") != 1 or not isinstance(infos, list) or len(infos) != cases:
            raise ValueError("bad header")
    except (struct.error, ValueError, KeyError, TypeError, UnicodeError) as exc:
        raise invalid from exc
    block = count * 16 + (count * 4 if sc16 else 0)
    offset = 4 + size
    if len(raw) != offset + cases * block:
        raise invalid
    results = []
    for info in infos:
        if not isinstance(info, dict) or info.get("schemaVersion") != 1 or info.get("sampleCount") != count:
            raise invalid
        result = dict(info)
        result["samples"] = np.frombuffer(raw, dtype="<f8", count=2 * count, offset=offset).copy().view(np.complex128)
        offset += count * 16
        result["sc16"] = None
        if sc16:
            result["sc16"] = np.frombuffer(raw, dtype="<i2", count=2 * count, offset=offset).copy().reshape(count, 2)
            offset += count * 4
        results.append(result)
    return results
