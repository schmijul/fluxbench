"""Small, data-only RF result provenance shared by sweep and modem reports."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import inspect
import platform

from . import __version__


@dataclass(frozen=True)
class ReportProvenance:
    fluxbench: str
    python: str
    numpy: str
    modem_source_sha256: str | None

    def to_dict(self):
        return {
            "tools": {"fluxbench": self.fluxbench, "python": self.python, "numpy": self.numpy},
            "modemSourceSha256": self.modem_source_sha256,
            "modemSourceSha256Scope": ("selected-callback-source-text-only"
                                       if self.modem_source_sha256 is not None else "unavailable"),
        }


def modem_source_sha256(transmitter, receiver):
    """Hash retrievable source text, not closure, dependencies, or binaries."""
    try:
        sources = [inspect.getsource(cb).encode("utf-8") for cb in (transmitter, receiver)]
    except (OSError, TypeError):
        return None
    digest = hashlib.sha256()
    for source in sources:
        digest.update(len(source).to_bytes(8, "big"))
        digest.update(source)
    return digest.hexdigest()


def capture_report_provenance(transmitter, receiver):
    import numpy as np
    return ReportProvenance(__version__, platform.python_version(), np.__version__,
                            modem_source_sha256(transmitter, receiver))
