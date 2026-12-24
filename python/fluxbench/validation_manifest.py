"""Compare an existing, aligned IQ pair. No acquisition or hardware I/O."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import sys

from .instruments import Recording
from .validation import compare_recordings

_FORMAT = "fluxbench.rf-validation.v1"
_FIELDS = ("radio_profile", "sample_rate_hz", "center_frequency_hz", "rx_gain_db",
           "stimulus_id", "alignment_id", "sample_count")
_REQUIRED_TOLERANCES = {"gain_error_db", "residual_cfo_hz", "evm_pct", "recorded_clip_fraction"}
_MAX_SAMPLES = 4_200_000


def _object(value, name, fields):
    if not isinstance(value, dict) or set(value) != set(fields):
        raise ValueError(f"{name} requires exactly {', '.join(sorted(fields))}")
    return value


def _label(value, name):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be nonempty text")
    return value


def _number(value, name, *, positive=False):
    if type(value) not in (int, float) or not math.isfinite(value) or (positive and value <= 0):
        raise ValueError(f"{name} must be finite{' and positive' if positive else ''}")
    return value


def _read_capture(root, entry, role):
    import numpy as np
    _object(entry, role, ("path", "sha256", "format", "origin", "source", "metadata", "clip_level"))
    path = Path(_label(entry["path"], f"{role}.path"))
    if path.is_absolute():
        raise ValueError("Capture paths must be relative to the manifest directory")
    path = (root / path).resolve()
    if root not in path.parents or not path.is_file():
        raise ValueError("Capture must be a file inside the manifest directory")
    if entry["format"] != "cf32_le":
        raise ValueError("Only interleaved little-endian complex float32 (cf32_le) is supported")
    if not isinstance(entry["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]):
        raise ValueError(f"{role}.sha256 must be a lowercase SHA-256 digest")
    origin = entry["origin"]
    if origin not in (("synthetic", "measured") if role == "recorded" else ("simulated",)):
        raise ValueError(f"Invalid {role} origin")
    source = _label(entry["source"], f"{role}.source")
    metadata = _object(entry["metadata"], f"{role}.metadata", _FIELDS)
    for field in ("radio_profile", "stimulus_id", "alignment_id"):
        _label(metadata[field], field)
    for field in ("sample_rate_hz", "center_frequency_hz"):
        _number(metadata[field], field, positive=True)
    _number(metadata["rx_gain_db"], "rx_gain_db")
    count = metadata["sample_count"]
    if type(count) is not int or not 3 <= count <= _MAX_SAMPLES:
        raise ValueError(f"sample_count must be an integer between 3 and {_MAX_SAMPLES}")
    clip_level = _number(entry["clip_level"], f"{role}.clip_level", positive=True)
    if path.stat().st_size != count * 8:
        raise ValueError(f"{role} byte count does not match sample_count")
    with path.open("rb") as stream:
        raw = stream.read(count * 8 + 1)
    digest = hashlib.sha256(raw).hexdigest()
    if len(raw) != count * 8 or digest != entry["sha256"]:
        raise ValueError(f"{role} capture byte count or SHA-256 mismatch")
    samples = np.frombuffer(raw, dtype="<c8")
    recording = Recording(samples, metadata["sample_rate_hz"], metadata["center_frequency_hz"],
                          metadata["rx_gain_db"], origin)
    return recording, dict(origin=origin, source=source, sha256=digest, bytes=len(raw),
                           format=entry["format"], metadata=metadata, clip_level=clip_level)


def _unique_json(pairs):
    result = {}
    for name, value in pairs:
        if name in result:
            raise ValueError(f"Duplicate JSON property {name!r}")
        result[name] = value
    return result


def run_manifest(path):
    """Validate a manifest and compare exactly the bytes identified by its hashes."""
    import numpy as np
    path = Path(path).resolve()
    with path.open("rb") as stream:
        raw = stream.read(1_000_001)
    if len(raw) > 1_000_000:
        raise ValueError("Manifest exceeds 1 MB")
    manifest = _object(json.loads(raw, object_pairs_hook=_unique_json), "manifest",
                       ("format", "trial_id", "recorded", "simulated", "tolerances"))
    if manifest["format"] != _FORMAT:
        raise ValueError("Unsupported manifest format")
    trial_id = _label(manifest["trial_id"], "trial_id")
    tolerances = manifest["tolerances"]
    if not isinstance(tolerances, dict) or not _REQUIRED_TOLERANCES <= tolerances.keys():
        raise ValueError("Required tolerances: " + ", ".join(sorted(_REQUIRED_TOLERANCES)))
    for name, value in tolerances.items():
        if _number(value, name) < 0:
            raise ValueError(f"{name} tolerance must be nonnegative")
    recorded, rec_info = _read_capture(path.parent, manifest["recorded"], "recorded")
    simulated, sim_info = _read_capture(path.parent, manifest["simulated"], "simulated")
    if rec_info["metadata"] != sim_info["metadata"]:
        raise ValueError("Capture metadata mismatch; align and match the stimulus and receiver configuration first")
    comparison = compare_recordings(recorded, simulated, tolerances=tolerances,
                                    recorded_clip_level=rec_info["clip_level"],
                                    simulated_clip_level=sim_info["clip_level"])
    return dict(format="fluxbench.rf-validation-result.v1", trial_id=trial_id,
                manifest_sha256=hashlib.sha256(raw).hexdigest(),
                numpy_version=np.__version__,
                provenance="synthetic" if rec_info["origin"] == "synthetic" else "operator-declared-measured",
                hardware_validated=False, recorded=rec_info, simulated=sim_info,
                comparison=comparison)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args(argv)
    try:
        result = run_manifest(args.manifest)
        output = json.dumps(result, indent=2, sort_keys=True, allow_nan=False)
    except (OSError, ValueError, TypeError, OverflowError, ImportError) as exc:
        print(f"Validation input error: {exc}", file=sys.stderr)
        return 2
    print(output)
    return 0 if result["comparison"]["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
