"""Data-only fixed-point stimulus/reference export for trusted local HDL tests.

Nothing in this module compiles HDL, imports code named by a manifest, or
asserts a comparison against hardware. Reference callbacks are supplied by
the calling Python program.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
import hashlib
import json
from pathlib import Path
import platform

import numpy as np

from . import __version__
from .world import World

_MAX_SAMPLES = 1_000_000
_ARTIFACTS = (
    "scenario.json", "tx_waveform.npy", "stimulus.npy", "reference.npy",
    "stimulus_i.npy", "stimulus_q.npy", "reference_i.npy", "reference_q.npy",
)


@dataclass(frozen=True)
class FixedPoint:
    """Signed two's-complement width and binary fractional bits."""

    bits: int = 16
    fractional_bits: int = 15

    def __post_init__(self):
        if type(self.bits) is not int or not 2 <= self.bits <= 32:
            raise ValueError("bits must be an integer from 2 through 32")
        if type(self.fractional_bits) is not int or not 0 <= self.fractional_bits < self.bits:
            raise ValueError("fractional_bits must be an integer from 0 through bits - 1")

    @property
    def scale(self):
        return 2 ** self.fractional_bits

    @property
    def minimum(self):
        return -(2 ** (self.bits - 1))

    @property
    def maximum(self):
        return 2 ** (self.bits - 1) - 1


def _waveform(iq):
    values = np.asarray(iq, dtype="<c16")
    if values.ndim != 1 or not 1 <= values.size <= _MAX_SAMPLES or not np.isfinite(values).all():
        raise ValueError("expected 1 to 1,000,000 finite one-dimensional IQ samples")
    return values


def quantize_iq(iq, format=FixedPoint()):
    """Return little-endian int32 [sample, I/Q] codes and clipped components."""
    if not isinstance(format, FixedPoint):
        raise TypeError("format must be FixedPoint")
    values = _waveform(iq)
    lanes = np.column_stack((values.real, values.imag))
    # Bound before multiplication to avoid overflowing on finite extreme inputs.
    rounded = np.rint(np.clip(lanes, format.minimum/format.scale-1,
                               format.maximum/format.scale+1)*format.scale)
    clipped = int(np.count_nonzero((rounded < format.minimum) | (rounded > format.maximum)))
    return np.clip(rounded, format.minimum, format.maximum).astype("<i4"), clipped


def _reference_codes(values, format):
    data = np.asarray(values)
    if data.ndim != 2 or data.shape[1] != 2 or not 1 <= len(data) <= _MAX_SAMPLES:
        raise ValueError("reference must be a nonempty [sample, I/Q] integer matrix")
    if data.dtype.kind not in "iu":
        raise ValueError("reference callback must return integer codes, not floating-point samples")
    if np.any(data < format.minimum) or np.any(data > format.maximum):
        raise ValueError("reference integer code outside declared range")
    return data.astype("<i4")


def _hash(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def export_hdl_vectors(directory, world, tx, rx, waveform, reference, *,
                       input_format=FixedPoint(), reference_format=None,
                       reference_id, receive_count=None):
    """Simulate a fresh World and export its receiver IQ and caller reference.

    The stimulus is precisely the quantized *received* waveform. The reference
    callback gets a copy of that int32 matrix and returns signed integer codes.
    The original World is not advanced; the destination must not already exist.
    """
    folder = Path(directory)
    if folder.exists() or folder.is_symlink():
        raise FileExistsError(folder)
    if not isinstance(world, World) or world._started:
        raise ValueError("use a fresh configured RF World, before send/receive")
    if getattr(tx, "world", None) is not world or getattr(rx, "world", None) is not world:
        raise ValueError("both radios must belong to this world")
    if not any(link.tx is tx and link.rx is rx for link in world._links):
        raise ValueError("connect transmitter to receiver explicitly before export")
    if not callable(reference) or not isinstance(reference_id, str) or not reference_id.strip() or len(reference_id)>256:
        raise ValueError("provide a trusted reference callback and a nonempty reference_id")
    if reference_format is None:
        reference_format = input_format
    if not isinstance(input_format, FixedPoint) or not isinstance(reference_format, FixedPoint):
        raise TypeError("input/reference formats must be FixedPoint")
    wave = _waveform(waveform)
    count = len(wave) if receive_count is None else receive_count
    if type(count) is not int or not 1 <= count <= _MAX_SAMPLES:
        raise ValueError("receive_count must be an integer from 1 to 1,000,000")

    sim = world.fork()
    sim.realtime = False
    sim[tx.name].send(wave)
    received = sim[rx.name].receive(count)
    stimulus, clipped = quantize_iq(received, input_format)
    expected = _reference_codes(reference(stimulus.copy()), reference_format)

    folder.mkdir(parents=True, exist_ok=False)
    world.save(folder/"scenario.json")
    np.save(folder/"tx_waveform.npy", wave, allow_pickle=False)
    for role, data in (("stimulus",stimulus),("reference",expected)):
        np.save(folder/f"{role}.npy",data,allow_pickle=False)
        for label, lane in (("i",0),("q",1)):
            np.save(folder/f"{role}_{label}.npy",data[:,lane],allow_pickle=False)
    info = {
        "schemaVersion": 1,
        "seed": world.seed,
        "fluxbench": __version__,
        "numpy": np.__version__,
        "python": platform.python_version(),
        "tx": tx.name, "rx": rx.name,
        "sample_rate_hz": rx.rate,
        "receive_count": count,
        "reference_id": reference_id,
        "encoding": "signed integer codes, little-endian int32; columns I,Q",
        "quantization": "round-to-nearest ties-to-even, saturating",
        "input_format": {**asdict(input_format),"scale":input_format.scale},
        "reference_format": {**asdict(reference_format),"scale":reference_format.scale},
        "stimulus_shape": list(stimulus.shape),
        "reference_shape": list(expected.shape),
        "clipped_stimulus_components": clipped,
        "hardware_validated": False,
        "comparison_status": "not checked",
        "sha256": {name:_hash(folder/name) for name in _ARTIFACTS},
    }
    (folder/"manifest.json").write_text(json.dumps(info,indent=2,sort_keys=True,allow_nan=False)+"\n",encoding="utf-8")
    return info


def replay_hdl_vectors(source, destination, reference, *, reference_id):
    """Check all hashes, rerun with the original named callback, compare result.

    Only fixed artifact names are read. The supplied callable is not loaded
    from scenario/manifest data, and no existing destination is overwritten.
    """
    root = Path(source)
    path = root/"manifest.json"
    if path.is_symlink() or path.stat().st_size > 1_000_000:
        raise ValueError("invalid manifest path or size")
    info = json.loads(path.read_text(encoding="utf-8"))
    if info.get("schemaVersion") != 1 or info.get("reference_id") != reference_id:
        raise ValueError("unsupported schema or mismatched reference_id")
    hashes = info.get("sha256")
    if not isinstance(hashes, dict) or set(hashes) != set(_ARTIFACTS):
        raise ValueError("invalid artifact hash manifest")
    for name in _ARTIFACTS:
        path = root/name
        limit = 1_000_000 if name.endswith(".json") else 17_000_000
        if path.is_symlink() or path.stat().st_size > limit or _hash(path) != hashes[name]:
            raise ValueError(f"artifact hash or size mismatch: {name}")
    world = World.load(root/"scenario.json")
    wave = np.load(root/"tx_waveform.npy",mmap_mode="r",allow_pickle=False)
    def format(name):
        values = info[name]
        result = FixedPoint(values["bits"],values["fractional_bits"])
        if result.scale != values["scale"]:
            raise ValueError("invalid declared scale")
        return result
    actual = export_hdl_vectors(destination,world,world[info["tx"]],world[info["rx"]],
                                wave,reference,input_format=format("input_format"),
                                reference_format=format("reference_format"),
                                reference_id=reference_id,receive_count=info["receive_count"])
    if actual != info:
        raise ValueError("replay did not reproduce manifest; inspect version, waveform or reference callback")
    return actual
