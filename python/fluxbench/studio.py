"""Local access to the Studio engines. No user-provided code crosses the bridge."""
from __future__ import annotations

from .runtime import runtime_root

import base64
import csv
import hashlib
import io
import itertools
import json
import math
import os
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
from typing import Any, Callable, Iterable, Mapping, Sequence, Union

from . import FluxBenchError, _check_rf_run_options, _read_project, run_project

_MAX_IQ = 4_200_000
Project = Union[Mapping[str, Any], str, os.PathLike[str]]


def _request(action, *, repo_root=None, node="node", timeout=60, **fields):
    _check_rf_run_options(node, timeout)
    root = runtime_root(repo_root)
    script = root / "cli" / ("radio-json.mjs" if action == "radio" else "studio-json.mjs")
    if not script.is_file():
        raise FluxBenchError("Studio checkout not found. Pass repo_root.")
    try:
        payload = json.dumps(dict(schemaVersion=1, action=action, **fields), allow_nan=False).encode()
    except (TypeError, ValueError, RecursionError) as exc:
        raise ValueError("Expected finite JSON settings") from exc
    if len(payload) > 46_000_000:
        raise ValueError("Request exceeds 46 MB")
    try:
        p = subprocess.run([node, str(script)], input=payload, cwd=root, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("Studio timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    try:
        message = json.loads(p.stderr if p.returncode else p.stdout)
        if p.returncode:
            raise FluxBenchError(message["error"])
        if message["schemaVersion"] == 1:
            return message["result"]
    except (KeyError, TypeError, ValueError):
        pass
    raise FluxBenchError("Invalid Studio response. Check Node.js 22+ and the local checkout.")


def _config(settings, key="signal"):
    obj = _read_project({} if settings is None else settings, limit=12_000_000)
    if "modules" not in obj:
        return obj
    if obj.get("version") not in (1, 2) or not isinstance(obj["modules"], dict) or not isinstance(obj["modules"].get(key), dict):
        raise ValueError(f"Expected a Studio v1 or v2 project containing {key}")
    return obj["modules"][key]


def _experiment(settings, path, *, network=None, capture=False):
    """Resolve the saved path before reducing a Studio project to its module settings."""
    project = _read_project({} if settings is None else settings, limit=12_000_000)
    config = _config(project)
    modules = project.get("modules", {})
    saved = {}
    if "modules" in project and project.get("version") == 2:
        saved = project.get("experiment")
        if not isinstance(saved, dict) or not isinstance(saved.get("path"), dict) or not saved.get("engine"):
            raise ValueError("Missing Studio v2 signal path or engine")
    fields = {}
    if path == "pinned":
        saved = saved.get("pinned")
        if not isinstance(saved, dict) or not isinstance(saved.get("config"), dict) or not saved.get("engine"):
            raise ValueError("No pinned experiment in this project")
        config = saved["config"]
        project = modules = saved
        path = saved.get("path")
        if not isinstance(path, dict):
            raise ValueError("Missing pinned signal path")
    if "engine" in saved:
        fields["engine"] = saved["engine"]
    if isinstance(path, str):
        path = {"kind": path}
    if path is None:
        if network is not None:
            path = {"kind": "network"}
        elif capture:
            # An explicit recording can replace a simulated path. A saved
            # recording, on the other hand, must be the same CF32 data.
            if saved.get("path", {}).get("kind") != "capture":
                return config, fields, None
            path = saved["path"]
        else:
            path = saved.get("path", {"kind": "baseband"})
    if not isinstance(path, Mapping) or path.get("kind") not in ("baseband", "lab", "network", "capture"):
        raise ValueError("Choose baseband, lab, network, capture or pinned")
    kind = path["kind"]
    if capture != (kind == "capture"):
        raise ValueError("Reattach the saved RX capture or select a simulated path without a recording")
    if network is not None and kind != "network":
        raise ValueError("Choose either a network or another path")
    if kind == "network":
        fields["network"] = modules.get("network") if network is None else _config(network, "network")
        if not isinstance(fields["network"], dict):
            raise ValueError("Missing RF network in this project")
    if kind == "lab":
        lab = project.get("lab")
        if not isinstance(lab, dict):
            raise ValueError("Expected Lab wiring in this project")
        fields["lab"] = {"parts": lab.get("parts"), "wires": lab.get("wires")}
    fields["path"] = dict(path)
    return config, fields, saved.get("snrs")


def _checked(values, limit=_MAX_IQ):
    for i, sample in enumerate(values):
        if i >= limit:
            raise ValueError(f"I/Q stream exceeds {limit} pairs")
        z = complex(sample)
        if not (math.isfinite(z.real) and math.isfinite(z.imag)):
            raise ValueError("Expected finite I/Q samples")
        yield z


def _pairs(values, limit=_MAX_IQ):
    for z in _checked(values, limit):
        a,b = round(z.real*32768), round(z.imag*32768)
        if not (-32768 <= a <= 32767 and -32768 <= b <= 32767):
            raise ValueError("SC16 overflow. Reduce the signal amplitude before export.")
        yield a,b


def _cf32(values):
    out = bytearray()
    for z in _checked(values):
        try:
            out.extend(struct.pack("<ff", z.real, z.imag))
        except OverflowError as exc:
            raise ValueError("Sample exceeds the CF32 range") from exc
    if not out:
        raise ValueError("Empty I/Q stream")
    return bytes(out)


def _decode(raw, sc16=False):
    width, code, scale = (4, "<hh", 32768) if sc16 else (8, "<ff", 1)
    if not raw or len(raw) % width:
        raise ValueError("Expected whole I/Q pairs")
    return list(_checked(complex(i,q)/scale for i,q in struct.iter_unpack(code, raw)))


def _sigmf_metadata(path):
    info = _read_project(path.with_suffix(".sigmf-meta"), limit=4_000_000)
    _validate_sigmf(info)
    return info


def _validate_sigmf(info, count=None):
    if not isinstance(info, Mapping):
        raise ValueError("Expected a SigMF metadata object")
    g = info.get("global")
    if not isinstance(g, dict):
        raise ValueError("Expected a global SigMF metadata object")
    rate = g.get("core:sample_rate")
    if "core:sample_rate" in g and (isinstance(rate, bool) or not isinstance(rate, (int,float))
                                   or not math.isfinite(rate) or rate <= 0):
        raise ValueError("Expected a positive SigMF sample rate")
    if g.get("core:num_channels",1) != 1 or g.get("core:offset",0) or g.get("core:trailing_bytes",0):
        raise ValueError("Only single-channel, contiguous SigMF is supported")
    if g.get("core:datatype") not in ("cf32_le", "ci16_le"):
        raise ValueError("Only cf32_le/ci16_le SigMF is supported")
    for section in ("captures", "annotations"):
        entries = info.get(section, [])
        if not isinstance(entries, list):
            raise ValueError(f"Expected SigMF {section} array")
        for entry in entries:
            if not isinstance(entry, dict) or entry.get("core:header_bytes",0):
                raise ValueError("SigMF headers or invalid segment objects are unsupported")
            start = entry.get("core:sample_start")
            size = entry.get("core:sample_count",0)
            if (type(start) is not int or start < 0 or type(size) is not int or size < 0
                    or (count is not None and (start >= count or start+size > count))):
                raise ValueError("SigMF segment coordinates exceed recording")
    return g


def _sigmf(path):
    return _sigmf_metadata(path)["global"]


def _read_binary_pairs(path, sc16):
    width, code, scale = (4,"<hh",32768) if sc16 else (8,"<ff",1)
    result = []
    digest = hashlib.sha512()
    with path.open("rb") as stream:
        while raw := stream.read(width*4096):
            if len(raw)%width:
                raise ValueError("Expected whole I/Q pairs")
            if len(result)+len(raw)//width > _MAX_IQ:
                raise ValueError(f"I/Q stream exceeds {_MAX_IQ} pairs")
            digest.update(raw)
            result.extend(_checked(complex(i,q)/scale for i,q in struct.iter_unpack(code,raw)))
    return result, digest.hexdigest()


def read_sigmf(path):
    """Read IQ plus the original full metadata. Binary input is block bounded."""
    path = Path(path)
    if path.suffix.lower() != ".sigmf-data" or not path.is_file() or path.stat().st_size > 80_000_000:
        raise ValueError("Expected a SigMF data file up to 80 MB")
    info = _sigmf_metadata(path)
    g = info["global"]
    samples, digest = _read_binary_pairs(path, g["core:datatype"]=="ci16_le")
    if not samples:
        raise ValueError("Empty I/Q stream")
    _validate_sigmf(info,len(samples))
    if "core:sha512" in g and g["core:sha512"] != digest:
        raise ValueError("SigMF data SHA-512 does not match metadata")
    return samples, info


def read_iq(path: str | os.PathLike[str]) -> list[complex]:
    """Read little-endian .sc16, .cf32, SigMF, normalized i,q CSV or a complex NumPy vector."""
    path = Path(path)
    ext = path.suffix.lower()
    if not path.is_file() or path.stat().st_size > (260_000_000 if ext == ".csv" else 80_000_000):
        raise ValueError("Expected a capture up to 80 MB or CSV up to 260 MB")
    if ext == ".npy":
        import numpy as np
        a = np.load(path, allow_pickle=False, mmap_mode="r")
        if a.ndim == 2 and a.shape[1] == 2 and a.dtype in (np.int16,np.float32) and a.size:
            scale = 32768 if a.dtype == np.int16 else 1
            return list(_checked(complex(i,q)/scale for i,q in a))
        if a.ndim != 1 or not np.iscomplexobj(a) or not a.size:
            raise ValueError("Expected a nonempty complex vector")
        return list(_checked(a))
    if ext == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as stream:
            rows = csv.reader(stream)
            first = next(rows, [])
            if [x.strip().lower() for x in first] != ["i","q"]:
                rows = itertools.chain([first],rows)
            result = []
            for i,q in rows:
                a,b = float(i), float(q)
                if len(result) >= _MAX_IQ or not (math.isfinite(a) and math.isfinite(b)):
                    raise ValueError("Expected finite CSV values within the sample limit")
                result.append(complex(a,b))
            if not result:
                raise ValueError("Empty CSV")
            return result
    if ext == ".sigmf-data":
        return read_sigmf(path)[0]
    if ext not in (".cf32",".sc16"):
        raise ValueError("Expected .sc16, .cf32, .npy, .csv or .sigmf-data (ci16_le/cf32_le)")
    samples, _ = _read_binary_pairs(path,ext==".sc16")
    if not samples:
        raise ValueError("Empty I/Q stream")
    return samples


def write_iq(path: str | os.PathLike[str], samples: Iterable[complex], *, sample_rate: float | None = None, sigmf_metadata: Mapping | None = None):
    """Create a capture; optional full, unchanged SigMF metadata for roundtrips."""
    path = Path(path)
    ext = path.suffix.lower()
    meta = None
    if sigmf_metadata is not None and ext != ".sigmf-data":
        raise ValueError("SigMF metadata requires a .sigmf-data destination")
    if ext in (".cf32",".sigmf-data"):
        raw = None
        if ext == ".sigmf-data":
            meta = path.with_suffix(".sigmf-meta")
            if meta.exists():
                raise FileExistsError(meta)
            if sigmf_metadata is None:
                if sample_rate is None or not math.isfinite(sample_rate) or sample_rate <= 0:
                    raise ValueError("SigMF requires a positive sample_rate")
                info = {"global":{"core:datatype":"cf32_le","core:version":"1.0.0","core:sample_rate":sample_rate},
                        "captures":[{"core:sample_start":0}], "annotations":[]}
            else:
                # Reject non-JSON, ambiguous sample rate or external layout;
                # preserve all namespaces, captures and annotations.
                info = json.loads(json.dumps(sigmf_metadata, allow_nan=False))
                g = _validate_sigmf(info)
                if sample_rate is not None and sample_rate != g.get("core:sample_rate"):
                    raise ValueError("SigMF sample rate mismatch")
                if g.get("core:dataset") not in (None, path.name):
                    raise ValueError("SigMF dataset name differs from destination")
                if g["core:datatype"] == "ci16_le":
                    raw = b"".join(struct.pack("<hh", a,b) for a,b in _pairs(samples))
            if raw is None:
                raw = _cf32(samples)
            g = _validate_sigmf(info, len(raw)//(4 if info["global"]["core:datatype"]=="ci16_le" else 8))
            if "core:sha512" in g and hashlib.sha512(raw).hexdigest() != g["core:sha512"]:
                raise ValueError("SigMF metadata digest would no longer describe these samples")
        else:
            raw = _cf32(samples)
    elif ext == ".sc16":
        data = bytearray()
        for a,b in _pairs(samples):
            data.extend(struct.pack("<hh", a,b))
        raw = bytes(data)
    elif ext == ".csv":
        buf = io.StringIO()
        csv.writer(buf).writerows((z.real,z.imag) for z in _checked(samples))
        raw = ("i,q\n"+buf.getvalue()).encode() if buf.tell() else b""
    elif ext == ".npy":
        import numpy as np
        v = np.frombuffer(_cf32(samples), dtype="<c8")
        if not v.size:
            raise ValueError("Empty I/Q stream")
        with path.open("xb") as f:
            np.save(f, v, allow_pickle=False)
        return
    else:
        raise ValueError("Expected .sc16, .cf32, .npy, .csv or .sigmf-data")
    if not raw:
        raise ValueError("Empty I/Q stream")
    with path.open("xb") as stream:
        stream.write(raw)
    if meta:
        with meta.open("x", encoding="utf-8") as stream:
            json.dump(info, stream, indent=2)


def run_ofdm(
    settings: Project | None = None, *, traces: bool = False,
    capture: Iterable[complex] | str | os.PathLike[str] | None = None,
    network: Project | None = None, path: str | Mapping | None = None,
    channel: Callable[[list[complex], dict], Iterable[complex]] | None = None,
    receiver: Callable[[list[complex], dict], Iterable[int]] | None = None,
    repo_root=None, node="node", timeout=60,
) -> dict[str, Any]:
    """Run the same seeded OFDM frame as Signal, optionally with a local channel or receiver.

    A Studio v2 project uses its saved signal path by default. Choose path="pinned"
    for the reference run, path="baseband" for a bypass, or supply a path descriptor.
    A capture replaces the channel. The transmitter settings and seed must match.
    Channel and receiver callbacks run in the calling Python process. The receiver
    receives samples plus configuration and returns one binary decision per TX bit.
    """
    if sum(x is not None for x in (capture, channel, network)) > 1:
        raise ValueError("Choose a capture, Python channel or network")
    opts = dict(repo_root=repo_root, node=node, timeout=timeout)
    if channel is not None and path is not None:
        raise ValueError("Choose either a Python channel or an experiment path")
    config, fields, _ = _experiment(settings, path, network=network, capture=capture is not None or channel is not None)
    if channel is not None:
        base = run_ofdm(config, traces=True, **opts)
        capture = channel(base["tx"], base["config"].copy())
        if capture is None or isinstance(capture, (str,os.PathLike)):
            raise ValueError("Python channel must return samples")
        del base
    if capture is not None:
        if isinstance(capture, (str,os.PathLike)):
            if Path(capture).suffix.lower() == ".sigmf-data":
                g = _sigmf(Path(capture))
                if g.get("core:sample_rate", config.get("sampleRate",20e6)) != config.get("sampleRate",20e6):
                    raise ValueError("SigMF sample rate does not match the frame")
            capture = read_iq(capture)
        raw = _cf32(capture)
        fields["capture"] = base64.b64encode(raw).decode("ascii")
    detail = traces or receiver is not None
    result = _request("ofdm", config=config, traces=detail, **fields, **opts)
    result["schemaVersion"] = 1
    if "capture" in fields:
        result["cf32Sha256"] = hashlib.sha256(raw).hexdigest()
    if channel is not None:
        result["source"] = "python"
    if detail:
        for key in ("tx","rx","txBits","rxBits"):
            data = base64.b64decode(result[key], validate=True)
            result[key] = data if key.endswith("Bits") else _decode(data)
    if receiver is not None:
        expected = result["txBits"]
        observed = bytes(itertools.islice(receiver(result["rx"].copy(), result["config"].copy()), len(expected)+1))
        if len(observed) != len(expected) or max(observed) > 1:
            raise ValueError(f"Receiver must return {len(expected)} binary decisions")
        errors = sum(a != b for a,b in zip(expected, observed))
        result["custom"] = dict(bits=len(expected), errors=errors, ber=errors/len(expected))
        if traces:
            result["customBits"] = observed
        else:
            result = {k:result[k] for k in ("schemaVersion","source","path","engine","config","metrics","custom","cf32Sha256") if k in result}
    return result


def sweep_ofdm(
    settings: Project | None = None, *, grid: Mapping[str, Iterable[Any]] | None = None,
    path: str | Mapping | None = None, network: Project | None = None,
    repo_root=None, node="node", timeout=60,
) -> list[dict[str,Any]]:
    """Sweep 1–512 frames through one path. Omit grid to replay a saved SNR sweep."""
    base, fields, snrs = _experiment(settings, path, network=network)
    if grid is None and snrs:
        grid = {"snr": snrs}
    if not isinstance(grid, Mapping) or not grid:
        raise ValueError("Pass at least one sweep axis")
    axes = []
    for key, axis in grid.items():
        if isinstance(axis, (str,bytes)) or not isinstance(key, str):
            raise ValueError("Expected named axes with iterable values")
        axes.append(list(itertools.islice(axis,513)))
        if not axes[-1] or math.prod(map(len,axes)) > 512:
            raise ValueError("Expected 1–512 sweep cases")
    configs = [{**base, **dict(zip(grid,row))} for row in itertools.product(*axes)]
    return _request("sweep", configs=configs, **fields, repo_root=repo_root, node=node, timeout=timeout)


def compare_hardware(
    requirements: Project, devices: Sequence[Mapping] | None = None, *,
    repo_root=None, node="node", timeout=60,
) -> list[dict]:
    """Check declared limits. Missing data can never qualify a device."""
    req = _config(requirements, "hardware")
    if "requirements" in req:
        if devices is None:
            devices = req.get("devices")
        req = req["requirements"]
    fields = {} if devices is None else {"devices":list(devices)}
    return _request("compare", requirements=req, repo_root=repo_root, node=node, timeout=timeout, **fields)


def run_circuit(settings: Project, *, ngspice=False, repo_root=None, node="node", timeout=60):
    """Run the browser MNA solver on a Studio project or settings with parts or netlist."""
    project = _read_project(settings, limit=12_000_000)
    config = _config(project, "circuit")
    if config.get("mode") == "gpio" and "modules" in project:
        config = {**config, "lab": project.get("lab")}
    return _request("circuit", ngspice=ngspice, config=config, repo_root=repo_root, node=node, timeout=timeout)


def compare_capture(settings: Project, capture: Iterable[complex] | str | os.PathLike[str], **runtime):
    """Measure deviations from the same frame through the configured channel."""
    reference = run_ofdm(settings, traces=True, **runtime)
    measured = run_ofdm(settings, traces=True, capture=capture, **runtime)
    def aligned(result):
        offset = result["metrics"]["timing"]
        return result["rx"][offset:offset+len(reference["tx"])]
    x,y = aligned(reference),aligned(measured)
    if len(x) != len(y) or len(x) != len(reference["tx"]):
        raise ValueError("Capture must contain the full frame after synchronization")
    power = sum(abs(z)**2 for z in x)
    if not power:
        raise ValueError("Reference contains no energy")
    gain = sum(a.conjugate()*b for a,b in zip(x,y))/power
    residual = sum(abs(gain*a-b)**2 for a,b in zip(x,y))
    return dict(schemaVersion=1, config=reference["config"], cf32Sha256=measured["cf32Sha256"],
                reference=reference["metrics"], measured=measured["metrics"],
                alignedSamples=len(x), gain=[gain.real,gain.imag],
                rmsResidualPct=100*math.sqrt(residual/power)/abs(gain) if gain else None)


def run_fpga_iq(
    project: Project, samples: Iterable[complex], *, output_dir: str | os.PathLike,
    sample_rate: int | None = None, repo_root=None, node="node", timeout=300,
) -> dict:
    """Feed a trusted exported HDL project with Q1.15 samples. Runs local Verilator."""
    obj = _read_project(project, limit=12_000_000)
    if "modules" in obj:
        obj = obj.get("lab", {})
    sources = [p for p in obj.get("parts",[]) if p.get("type") == "iqSource"]
    boards = [p for p in obj.get("parts",[]) if p.get("type") == "fpga"]
    if len(sources) != 1 or len(boards) != 1:
        raise ValueError("Expected one I/Q source and one FPGA")
    pairs = list(_pairs(samples,8192))
    if not pairs:
        raise ValueError("Empty FPGA input")
    obj = dict(obj, parts=[dict(p, samples=pairs) if p is sources[0] else
               dict(p, props=dict(p.get("props",{}), clockHz=sample_rate)) if p is boards[0] and sample_rate is not None
               else p for p in obj["parts"]])
    with TemporaryDirectory() as work:
        path = Path(work)/"stream.fluxbench.json"
        path.write_text(json.dumps(obj,allow_nan=False),encoding="utf-8")
        run = run_project(path, workspace=work, output_dir=output_dir, repo_root=repo_root, node=node, timeout=timeout)
    report = run["report"]
    if run["status"] not in ("passed","completed","failed"):
        raise FluxBenchError("FPGA execution failed. "+" ".join(report["diagnostics"]))
    ins = [c for c in report["trace"] if c["input"] is not None]
    outs = [c for c in report["trace"] if c["output"] is not None]
    if [tuple(c["input"]) for c in ins] != pairs:
        raise FluxBenchError("FPGA did not receive all input samples. Check the wiring.")
    run["samples"] = [complex(*c["output"])/32768 for c in outs]
    run["cycles"] = [c["cycle"] for c in outs]
    run["latencyCycles"] = outs[0]["cycle"]-ins[0]["cycle"] if outs else None
    return run


def touchstone_network(path: str | os.PathLike[str], *, start_mhz: float,
                       stop_mhz: float, marker_mhz: float, count: int = 201) -> dict[str, Any]:
    """Build a Studio network for a local two-port Touchstone file (50 Ω sweep)."""
    source = Path(path)
    if source.suffix.lower() != ".s2p" or not source.is_file():
        raise ValueError("Choose a local .s2p file")
    with source.open("rb") as stream:
        raw = stream.read(600_001)
    if len(raw) > 600_000:
        raise ValueError("Touchstone limit is 600 kB per file")
    try:
        data = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError("Expected UTF-8 Touchstone data") from exc
    return dict(start=start_mhz, stop=stop_mhz, marker=marker_mhz, count=count, z0=50,
                stages=[dict(type="file", name=source.name, data=data)])


def run_network(settings: Project | None = None, *, repo_root=None, node="node", timeout=60):
    """Sweep the Studio RF chain. Input frequencies MHz, output Hz. Delay in ns."""
    return _request("network", config=_config(settings,"network"), repo_root=repo_root, node=node, timeout=timeout)


def run_stream(nodes: Sequence[Mapping], sources: Mapping[str,Iterable[complex]], probe: str,
               *, repo_root=None, node="node", timeout=60):
    """Collect all samples at a Studio stream graph probe. Power and peak in dBFS."""
    inputs = {k:base64.b64encode(_cf32(v)).decode("ascii") for k,v in sources.items()}
    result = _request("stream", nodes=list(nodes), sources=inputs, probe=probe,
                      repo_root=repo_root, node=node, timeout=timeout)
    result["samples"] = _decode(base64.b64decode(result["samples"], validate=True))
    return result
