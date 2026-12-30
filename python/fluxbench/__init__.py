"""Local Python API for FluxBench projects and experiments."""
from __future__ import annotations

from .runtime import runtime_root

import json
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any, Mapping, Sequence

__all__ = ["FluxBenchError", "run_breadboard", "run_project", "verify_suite",
           "run_digital_project", "run_wired_circuit", "run_rf_link", "run_rf_power_project", "run_many"]
__version__ = "0.9.0.dev2"
_MAX_REQUEST = 65_536
_MAX_ACTIONS = 256
_MAX_TIMEOUT = 60.0
_MAX_PROJECT_BYTES = 5_000_000
_MAX_RF_BATCH_BYTES = 16_000_000
_MAX_RF_BATCH_CASES = 512


class FluxBenchError(RuntimeError):
    """The local FluxBench bridge could not execute an experiment."""


def run_breadboard(
    actions: Sequence[Mapping[str, Any]], *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node",
    timeout: float = 15,
) -> list[dict[str, Any]]:
    """Run ordered actions in a fresh session; return each versioned state.

    Actions: {'action':'press', 'pressed':bool},
    {'action':'move_ground', 'hole':'GND1'..'GND14'}, or {'action':'read'}.
    Results come from the shared FluxBench session; calls do not share state.
    """
    if isinstance(actions, (str, bytes)) or not isinstance(actions, Sequence):
        raise ValueError("actions must be a sequence of action objects")
    if len(actions) > _MAX_ACTIONS:
        raise ValueError("at most 256 actions are allowed")
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= _MAX_TIMEOUT:
        raise ValueError("timeout must be greater than zero and at most 60 seconds")
    try:
        payload = json.dumps({"version": 1, "actions": list(actions)}, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError("actions must contain JSON-serializable values") from exc
    if len(payload.encode("utf-8")) > _MAX_REQUEST:
        raise ValueError("request exceeds 65536 bytes")
    root = runtime_root(repo_root)
    bridge = root / "cli" / "breadboard-json.mjs"
    if not bridge.is_file() or not (root / "dist" / "breadboard" / "experiment.mjs").is_file():
        raise FluxBenchError("FluxBench checkout not found; pass repo_root pointing to the repository")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run(
            [executable, str(bridge)], input=payload, text=True, capture_output=True,
            timeout=float(timeout), check=False, cwd=root,
        )
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("FluxBench experiment timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        try:
            reason = json.loads(completed.stderr).get("error", "bridge failed")
        except (json.JSONDecodeError, AttributeError):
            reason = completed.stderr.strip()[:500] or "bridge failed"
        raise FluxBenchError(f"FluxBench experiment failed: {reason}")
    try:
        result = json.loads(completed.stdout)
        if result.get("version") != 1 or not isinstance(result.get("states"), list):
            raise ValueError("invalid version or states")
        if len(result["states"]) != len(actions) or not all(isinstance(s, dict) for s in result["states"]):
            raise ValueError("invalid results")
        return [dict(s, schemaVersion=1) for s in result["states"]]
    except (json.JSONDecodeError, ValueError, AttributeError, TypeError) as exc:
        raise FluxBenchError("FluxBench bridge returned invalid JSON") from exc


def _run_cli(
    command: str, source_path: str | os.PathLike[str], *,
    output_dir: str | os.PathLike[str],
    workspace: str | os.PathLike[str] | None = None,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node",
    timeout: float = 300,
    backend: str | None = None,
) -> dict[str, Any]:
    """Invoke a local CLI command with an explicit input root and empty output."""
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= 900:
        raise ValueError("timeout must be greater than zero and at most 900 seconds")
    root = runtime_root(repo_root)
    cli = root / "cli" / "fluxbench.mjs"
    if not cli.is_file():
        raise FluxBenchError("FluxBench checkout not found; pass repo_root pointing to the repository")
    workspace_root = Path(workspace).expanduser().resolve() if workspace is not None else root
    if not workspace_root.is_dir():
        raise ValueError("workspace must be an existing directory")
    source = Path(source_path).expanduser()
    source = (workspace_root / source).resolve() if not source.is_absolute() else source.resolve()
    try:
        source.relative_to(workspace_root)
    except ValueError as exc:
        raise ValueError("input must be inside workspace") from exc
    if not source.is_file():
        raise ValueError("input must be an existing file")
    output = Path(output_dir).expanduser().resolve()
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError("output_dir must be absent or an empty directory")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    env = None
    if backend == "shared":
        import sys
        env = dict(os.environ, FLUXBENCH_PYTHON=sys.executable)
    argv = [executable, str(cli), command, str(source), "--workspace", str(workspace_root), "--out", str(output)]
    if backend is not None:
        argv.extend(["--backend", backend])
    try:
        completed = subprocess.run(argv, text=True, capture_output=True, timeout=float(timeout), check=False, cwd=root, env=env)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError(f"FluxBench {command} timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    report_path = output / "report.json"
    report = None
    if report_path.is_file():
        try:
            report = json.loads(report_path.read_text(encoding="utf-8"))
            if not isinstance(report, dict):
                raise ValueError("expected report object")
        except (OSError, ValueError) as exc:
            raise FluxBenchError("FluxBench report could not be read") from exc
    if report is None and completed.returncode != 0:
        raise FluxBenchError(f"FluxBench {command} failed before writing a report: {completed.stderr.strip()[:500]}")
    if report is None:
        raise FluxBenchError("FluxBench did not produce a report")
    return {"schemaVersion": 1, "exitCode": completed.returncode, "status": report.get("status"),
            "report": report, "reportPath": str(report_path),
            "stdout": completed.stdout, "stderr": completed.stderr}


def run_project(
    project_path: str | os.PathLike[str], *, backend: str = "fpga",
    output_dir: str | os.PathLike[str],
    workspace: str | os.PathLike[str] | None = None,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 300,
) -> dict[str, Any]:
    """Run a trusted project locally through the shared, FPGA or Uno SIL backend."""
    if backend not in ("fpga", "sil", "shared"):
        raise ValueError("backend must be 'fpga', 'sil' or 'shared'; lab is not exposed")
    return _run_cli("run", project_path, output_dir=output_dir, workspace=workspace,
                    repo_root=repo_root, node=node, timeout=timeout, backend=backend)


def verify_suite(
    suite_path: str | os.PathLike[str], *, output_dir: str | os.PathLike[str],
    workspace: str | os.PathLike[str] | None = None,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 300,
) -> dict[str, Any]:
    """Run a trusted FPGA/SIL suite; lab execution is not supported."""
    return _run_cli("verify", suite_path, output_dir=output_dir, workspace=workspace,
                    repo_root=repo_root, node=node, timeout=timeout)


def _read_project(project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any], *, limit: int = _MAX_PROJECT_BYTES) -> dict[str, Any]:
    if isinstance(project_path_or_dict, Mapping):
        project = dict(project_path_or_dict)
    elif isinstance(project_path_or_dict, (str, os.PathLike)):
        path = Path(project_path_or_dict).expanduser().resolve()
        try:
            if not path.is_file():
                raise ValueError("project must be a readable JSON file")
            if path.stat().st_size > limit:
                raise ValueError(f"project exceeds {limit} bytes")
            with path.open("rb") as stream:
                raw = stream.read(limit + 1)
            if len(raw) > limit:
                raise ValueError(f"project exceeds {limit} bytes")
            project = json.loads(raw.decode("utf-8-sig"))
        except (OSError, UnicodeError, json.JSONDecodeError, RecursionError) as exc:
            raise ValueError("project must be a readable JSON file") from exc
    else:
        raise ValueError("project must be a JSON object or a path")
    if not isinstance(project, dict):
        raise ValueError("project must be a JSON object")
    return project


def run_wired_circuit(
    project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any], *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 15,
) -> dict[str, Any]:
    """Solve the Workbench project's wired DC operating point with the browser solver."""
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= _MAX_TIMEOUT:
        raise ValueError("timeout must be greater than zero and at most 60 seconds")
    project = _read_project(project_path_or_dict)
    try:
        payload = json.dumps(project, separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError("project must contain JSON-serializable values") from exc
    if len(payload.encode("utf-8")) > _MAX_PROJECT_BYTES:
        raise ValueError("project exceeds 5000000 bytes")
    root = runtime_root(repo_root)
    bridge = root / "cli" / "wired-circuit-json.mjs"
    if not bridge.is_file():
        raise FluxBenchError("Wired circuit bridge not found; pass repo_root pointing to the repository")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run([executable, str(bridge)], input=payload, text=True,
                                   capture_output=True, timeout=float(timeout), check=False, cwd=root)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("Wired circuit solve timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        raise FluxBenchError(completed.stderr.strip() or "Wired circuit solve failed")
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError as exc:
        raise FluxBenchError("Wired circuit solver returned invalid JSON") from exc


def run_digital_project(
    project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any],
    steps: Sequence[Mapping[str, Any]], *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 30,
) -> dict[str, Any]:
    """Run a portable digital circuit through the shared JS runtime locally.

    Each step takes `advanceMs` and optional `buttons` and `sensors` maps.
    Use sensor part IDs as keys with property updates such as
    `{"sensors": {"temp": {"temperatureC": 34}}}`. Inputs persist across
    steps within a run. Step results include GPIO outputs, sensor readings,
    and sketch Serial entries by board ID.
    """
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= 60:
        raise ValueError("timeout must be greater than zero and at most 60 seconds")
    if isinstance(steps, (str, bytes)) or not isinstance(steps, Sequence):
        raise ValueError("steps must be a sequence")
    if len(steps) > 128:
        raise ValueError("at most 128 steps are allowed")
    project = _read_project(project_path_or_dict)
    try:
        project_json = json.dumps(project, separators=(",", ":"), allow_nan=False)
        if len(project_json.encode("utf-8")) > _MAX_PROJECT_BYTES:
            raise ValueError("project exceeds 5000000 bytes")
        payload = json.dumps({"schemaVersion": 1, "project": project, "steps": list(steps)},
                             separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError("project and steps must contain JSON-serializable values within size limits") from exc
    if len(payload.encode("utf-8")) > 5_200_000:
        raise ValueError("digital request exceeds 5200000 bytes")
    root = runtime_root(repo_root)
    bridge = root / "cli" / "digital-json.mjs"
    if not bridge.is_file():
        raise FluxBenchError("FluxBench digital bridge not found; pass repo_root pointing to the repository")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run([executable, str(bridge)], input=payload, text=True,
                                   capture_output=True, timeout=float(timeout), check=False, cwd=root)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("FluxBench digital experiment timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        try:
            reason = json.loads(completed.stderr).get("error", "bridge failed")
        except (json.JSONDecodeError, AttributeError):
            reason = completed.stderr.strip()[:500] or "bridge failed"
        raise FluxBenchError(f"FluxBench digital experiment failed: {reason}")
    try:
        result = json.loads(completed.stdout)
        if result.get("schemaVersion") != 1 or not isinstance(result.get("states"), list):
            raise ValueError("invalid version or states")
        if len(result["states"]) != len(steps) or not all(isinstance(s, dict) for s in result["states"]):
            raise ValueError("invalid results")
        return result
    except (json.JSONDecodeError, ValueError, AttributeError, TypeError) as exc:
        raise FluxBenchError("FluxBench digital bridge returned invalid JSON") from exc


def run_rf_link(
    options: Mapping[str, Any] | None = None, *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str | None = None, timeout: float = 30,
) -> dict[str, Any]:
    """Simulate a packet and return ACK on the local, idealized RF link.

    Uses the exact model used by the RF Link browser experiment. Options are
    validated by that model. It does not access or emulate physical hardware.
    """
    if options is None:
        options = {}
    if not isinstance(options, Mapping):
        raise ValueError("options must be a mapping")
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= _MAX_TIMEOUT:
        raise ValueError("timeout must be greater than zero and at most 60 seconds")
    if node is not None and (not isinstance(node, str) or not node):
        raise ValueError("node must be a non-empty executable name")
    try:
        payload = json.dumps({"schemaVersion": 1, "options": dict(options)},
                             separators=(",", ":"), allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError("options must contain JSON-serializable values") from exc
    if len(payload.encode("utf-8")) > _MAX_REQUEST:
        raise ValueError("request exceeds 65536 bytes")
    root = runtime_root(repo_root)
    bridge = root / "cli" / "rf-link-json.mjs"
    if not bridge.is_file() or not (root / "dist" / "rf-link" / "model.mjs").is_file():
        raise FluxBenchError("FluxBench RF link not found; pass repo_root pointing to the repository")
    executable = shutil.which(node or "node")
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run([executable, str(bridge)], input=payload, text=True,
                                   capture_output=True, timeout=float(timeout), check=False, cwd=root)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("FluxBench RF link timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        try:
            reason = json.loads(completed.stderr).get("error", "bridge failed")
        except (json.JSONDecodeError, AttributeError):
            reason = completed.stderr.strip()[:500] or "bridge failed"
        raise FluxBenchError(f"FluxBench RF link failed: {reason}")
    try:
        result = json.loads(completed.stdout)
        if (not isinstance(result, dict) or result.get("schemaVersion") != 1 or
                not isinstance(result.get("forward"), dict) or
                not isinstance(result.get("ackReceived"), bool) or
                not isinstance(result.get("settings"), dict) or
                (result.get("reverse") is not None and not isinstance(result["reverse"], dict))):
            raise ValueError("invalid RF result")
        return result
    except (json.JSONDecodeError, ValueError, TypeError) as exc:
        raise FluxBenchError("FluxBench RF bridge returned invalid JSON") from exc


def run_rf_power_project(
    project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any], *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 30,
) -> dict[str, Any]:
    """Solve a portable workbench project's static RF power budget locally.

    Reports modeled RF values only. Project scripts, samples and backend
    metadata are inert; no firmware, host code or hardware is run.
    """
    _check_rf_run_options(node, timeout)
    payload = b'{"schemaVersion":1,"project":' + _rf_project_bytes(project_path_or_dict) + b'}'
    result = _rf_power_request(payload, repo_root=repo_root, node=node, timeout=timeout)
    if not _is_rf_power_result(result):
        raise FluxBenchError("FluxBench RF power bridge returned invalid JSON")
    return result


def run_many(
    projects: Sequence[str | os.PathLike[str] | Mapping[str, Any]], *,
    repo_root: str | os.PathLike[str] | None = None,
    node: str = "node", timeout: float = 30,
) -> list[dict[str, Any]]:
    """Run 1–512 static Workbench RF projects in one local Node process.

    Results preserve input order and use the exact single-project schema.
    Each case is parsed and solved independently; errors identify a zero-
    based case index where possible and no partial results are returned.
    The timeout applies to the whole Node run, not to each project.
    """
    _check_rf_run_options(node, timeout)
    if isinstance(projects, (str, bytes, bytearray)) or not isinstance(projects, Sequence):
        raise ValueError("projects must be a sequence of project files or mappings")
    if not 1 <= len(projects) <= _MAX_RF_BATCH_CASES:
        raise ValueError("projects must contain 1–512 cases")
    prefix = b'{"schemaVersion":1,"projects":['
    parts = []
    size = len(prefix) + 2
    for index, project in enumerate(projects):
        try:
            part = _rf_project_bytes(project)
        except ValueError as exc:
            raise ValueError(f"projects[{index}]: {exc}") from exc
        size += len(part) + bool(index)
        if size > _MAX_RF_BATCH_BYTES:
            raise ValueError("batch request exceeds 16000000 bytes")
        parts.append(part)
    result = _rf_power_request(prefix + b','.join(parts) + b']}', repo_root=repo_root,
                               node=node, timeout=timeout)
    if (not isinstance(result, dict) or result.get("schemaVersion") != 1
            or not isinstance(result.get("results"), list) or len(result["results"]) != len(parts)
            or not all(_is_rf_power_result(case) for case in result["results"])):
        raise FluxBenchError("FluxBench RF power bridge returned invalid JSON")
    return result["results"]


def _check_rf_run_options(node: str, timeout: float) -> None:
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or not 0 < timeout <= _MAX_TIMEOUT:
        raise ValueError("timeout must be greater than zero and at most 60 seconds")
    if not isinstance(node, str) or not node:
        raise ValueError("node must be a non-empty executable name")


def _rf_project_bytes(project_path_or_dict: str | os.PathLike[str] | Mapping[str, Any]) -> bytes:
    project = _read_project(project_path_or_dict)
    try:
        project_bytes = json.dumps(project, separators=(",", ":"), ensure_ascii=False,
                                   allow_nan=False).encode("utf-8")
    except (TypeError, ValueError, RecursionError) as exc:
        raise ValueError("project must contain JSON-serializable values") from exc
    if len(project_bytes) > _MAX_PROJECT_BYTES:
        raise ValueError("project exceeds 5000000 bytes")
    return project_bytes


def _is_rf_power_result(result: Any) -> bool:
    return (isinstance(result, dict) and result.get("schemaVersion") == 1
            and all(isinstance(result.get(key), dict)
                    for key in ("received", "filterInputs", "rfAirPaths", "rfWireSignals"))
            and isinstance(result.get("warnings"), list))


def _rf_power_request(
    payload: bytes, *, repo_root: str | os.PathLike[str] | None,
    node: str, timeout: float,
) -> Any:
    root = runtime_root(repo_root)
    bridge = root / "cli" / "rf-power-json.mjs"
    if not bridge.is_file() or not (root / "dist" / "data.js").is_file():
        raise FluxBenchError("FluxBench RF power bridge not found; pass repo_root pointing to the repository")
    executable = shutil.which(node)
    if not executable:
        raise FluxBenchError("Node.js 22 or later is required; executable not found")
    try:
        completed = subprocess.run([executable, str(bridge)], input=payload, capture_output=True,
                                   timeout=float(timeout), check=False, cwd=root)
    except subprocess.TimeoutExpired as exc:
        raise FluxBenchError("FluxBench RF power experiment timed out") from exc
    except OSError as exc:
        raise FluxBenchError(f"Could not start Node.js: {exc}") from exc
    if completed.returncode:
        try:
            reason = json.loads(completed.stderr).get("error", "bridge failed")
        except (ValueError, AttributeError):
            reason = completed.stderr.decode("utf-8", errors="replace").strip()[:500] or "bridge failed"
        raise FluxBenchError(f"FluxBench RF power experiment failed: {reason}")
    try:
        return json.loads(completed.stdout)
    except ValueError as exc:
        raise FluxBenchError("FluxBench RF power bridge returned invalid JSON") from exc


from .studio import (run_ofdm, sweep_ofdm, run_fpga_iq, run_circuit, read_iq,
                     write_iq, compare_capture, compare_hardware, run_network, run_stream, touchstone_network)

__all__ += ["run_ofdm", "sweep_ofdm", "run_fpga_iq", "run_circuit", "read_iq",
            "write_iq", "compare_capture", "compare_hardware", "run_network", "run_stream", "touchstone_network"]

from .arrays import run_mimo, steering_vector, beamform, fit_predistorter, predistort

__all__ += ["run_mimo", "steering_vector", "beamform", "fit_predistorter", "predistort"]

from .instruments import Recording, acquire_soapy, acquire_uhd, read_meter

__all__ += ["Recording", "acquire_soapy", "acquire_uhd", "read_meter"]

from .instruments import capture_profile
from .calibration import fit_level
from .receiver import evaluate_equalizer, export_onnx

__all__ += ["capture_profile", "fit_level", "evaluate_equalizer", "export_onnx"]

from .jobs import capabilities, run_job

__all__ += ["capabilities", "run_job"]

from .streaming import AlignedBlock, align_independent

__all__ += ["AlignedBlock", "align_independent"]

from .timeline import save_events

__all__ += ["save_events"]

from .radio import run_radio
from .session import run_5g_session

__all__ += ["run_radio", "run_5g_session"]

from .rfiq import run_rf_iq_project, run_rf_iq_many

__all__ += ["run_rf_iq_project", "run_rf_iq_many"]

# Keep the existing SDK usable on machines without the optional NumPy extra.
_WORLD_API = {
    "World": "world", "VirtualRadio": "world", "Channel": "world",
    "Experiment": "experiments", "ExperimentResults": "experiments",
    "open_radio": "endpoints", "WorkbenchChannel": "endpoints",
    "MovingLink": "mobility", "Trajectory": "mobility",
    "compare_recordings": "validation",
    "channels": "channels", "devices": "devices",
}


def __getattr__(name):
    from importlib import import_module

    if name not in _WORLD_API:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    try:
        module = import_module("." + _WORLD_API[name], __name__)
    except ModuleNotFoundError as exc:
        if exc.name == "numpy":
            raise ImportError("RF World requires NumPy. Install the fluxbench-local[world] extra.") from exc
        raise
    value = module if name == _WORLD_API[name] else getattr(module, name)
    globals()[name] = value
    return value


def __dir__():
    return sorted(set(globals()).union(_WORLD_API))

# Register the data-only adapter. Native bindings load on execution.
from . import engine_mujoco
from . import engine_firmware
