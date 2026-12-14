"""Single-frame and shared-channel experiments with the Studio radio engine."""
from __future__ import annotations

import base64
import os
from pathlib import Path

from .studio import _cf32, _checked, _config, _decode, _request, _sigmf, read_iq


def run_radio(settings=None, *, capture=None, traces=False, repo_root=None, node="node", timeout=60):
    """Run wlan, nr, nr-pdsch or nr-pusch. Optional capture replaces TX.

    Accepts a Studio project or a settings dictionary. With traces=True return
    the first frame's complex samples and equalized points. For a known grant,
    statistics cover every requested trial. A real capture has no BER reference.
    """
    config = _config(settings, "radio")
    fields = {}
    if capture is not None:
        if isinstance(capture, (str, os.PathLike)):
            if Path(capture).suffix.lower() == ".sigmf-data":
                fields["sampleRate"] = _sigmf(Path(capture))["core:sample_rate"]
            capture = read_iq(capture)
        fields["capture"] = base64.b64encode(_cf32(_checked(capture, limit=262144))).decode("ascii")
    result = _request("radio", config=config, traces=bool(traces), repo_root=repo_root,
                      node=node, timeout=timeout, **fields)
    if traces:
        for lane in ("tx", "rx"):
            if result[lane] is not None:
                result[lane] = _decode(base64.b64decode(result[lane], validate=True))
    measurement = result.get("measurement")
    if measurement and measurement.get("payload") is not None:
        measurement["payload"] = base64.b64decode(measurement["payload"], validate=True)
    return result
