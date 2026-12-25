"""Opt-in local, receive-only instrument adapters.

Only the caller supplies open device handles. A Studio file cannot initiate
I/O. The caller sets frequency, rate and gain and retains ownership of handles.
"""
from __future__ import annotations

from dataclasses import dataclass
import math
from pathlib import Path
import time

from .studio import compare_capture, write_iq


@dataclass(frozen=True)
class Recording:
    samples: object
    rate: float
    frequency: float
    gain: float
    backend: str

    def save(self, path):
        """Write a new file; preserve configured receiver settings in SigMF."""
        if Path(path).suffix.lower() == ".sigmf-data":
            from .calibration import receiver_info
            info = receiver_info(self)
            metadata = {
                "global": {"core:datatype":"cf32_le", "core:version":"1.2.0",
                           "core:sample_rate":info["sampleRate"],
                           "core:extensions":[{"name":"fluxbench","version":"1.0.0","optional":True}]},
                "captures":[{"core:sample_start":0,"core:frequency":info["frequencyHz"],
                             "fluxbench:rx_gain_db":info["gainDb"],"fluxbench:backend":info["backend"]}],
                "annotations":[],
            }
            write_iq(path,self.samples,sigmf_metadata=metadata)
        else:
            write_iq(path, self.samples, sample_rate=self.rate)

    def evaluate(self, settings, **options):
        """Compare a synchronized, known frame with the simulation."""
        from .studio import _config
        if _config(settings).get("sampleRate", 20e6) != self.rate:
            raise ValueError("Receiver sample rate differs from the experiment")
        return {
            **compare_capture(settings, self.samples, **options),
            "receiver": dict(sampleRate=self.rate, frequencyHz=self.frequency,
                             gainDb=self.gain, backend=self.backend),
        }


def _collect(count, timeout, read):
    import numpy as np
    if type(count) is not int or not 1 <= count <= 4_200_000:
        raise ValueError("Choose 1 to 4,200,000 complex samples")
    if not math.isfinite(timeout) or not 0 < timeout <= 120:
        raise ValueError("Choose a timeout between 0 and 120 s")
    result = np.empty(count, dtype=np.complex64)
    deadline = time.monotonic() + timeout
    offset = 0
    while offset < count:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Capture timed out")
        block = result[offset:offset + 16384]
        received = read(block, remaining)
        if not 0 < received <= len(block):
            raise OSError("Discontinuous capture or invalid read count")
        offset += received
    if not np.all(np.isfinite(result)):
        raise ValueError("Receiver returned non-finite samples")
    return result


def acquire_soapy(device, count, *, channel=0, timeout=5.0):
    """Read a single contiguous CF32 channel from a configured SoapySDR Device."""
    from SoapySDR import SOAPY_SDR_CF32, SOAPY_SDR_RX
    direction = SOAPY_SDR_RX
    rate = device.getSampleRate(direction, channel)
    frequency = device.getFrequency(direction, channel)
    gain = device.getGain(direction, channel)
    stream = device.setupStream(direction, SOAPY_SDR_CF32, [channel])

    def read(block, remaining):
        reply = device.readStream(stream, [block], len(block), timeoutUs=int(remaining * 1e6))
        if reply.ret < 0:
            raise OSError(f"SoapySDR error {reply.ret}. Check clock and throughput.")
        return reply.ret

    try:
        if device.activateStream(stream) != 0:
            raise OSError("Could not activate the RX stream")
        try:
            samples = _collect(count, timeout, read)
        finally:
            device.deactivateStream(stream)
    finally:
        device.closeStream(stream)
    return Recording(samples, rate, frequency, gain, "SoapySDR")


def acquire_uhd(device, count, *, channel=0, timeout=5.0):
    """Request a finite RX burst from a configured UHD MultiUSRP."""
    import uhd
    rate = device.get_rx_rate(channel)
    frequency = device.get_rx_freq(channel)
    gain = device.get_rx_gain(channel)
    args = uhd.usrp.StreamArgs("fc32", "sc16")
    args.channels = [channel]
    streamer = device.get_rx_stream(args)
    metadata = uhd.types.RXMetadata()
    started = False

    def read(block, remaining):
        nonlocal started
        if not started:
            cmd = uhd.types.StreamCMD(uhd.types.StreamMode.num_done)
            cmd.num_samps = count
            cmd.stream_now = True
            streamer.issue_stream_cmd(cmd)
            started = True
        n = streamer.recv(block.reshape(1, -1), metadata, remaining)
        if metadata.error_code != uhd.types.RXMetadataErrorCode.none:
            raise OSError("UHD receive error: " + metadata.strerror())
        return n

    samples = _collect(count, timeout, read)
    return Recording(samples, rate, frequency, gain, "UHD")


def read_meter(instrument, quantity="voltage"):
    """Read a DC meter or RF power reading from an open VISA resource.

    The caller configures range and timeout. RF power units follow the meter.
    """
    queries = {"voltage": "MEAS:VOLT:DC?", "current": "MEAS:CURR:DC?",
               "resistance": "MEAS:RES?", "power": "MEAS:POW?"}
    if quantity not in queries:
        raise ValueError("Expected voltage, current, resistance or power")
    name = instrument.query("*IDN?").strip()
    measured = float(instrument.query(queries[quantity]))
    if not math.isfinite(measured) or abs(measured) >= 9e36:
        raise ValueError("Meter returned overload or an invalid value")
    return {"instrument": name, "quantity": quantity, "reading": measured}


def capture_profile(settings, acquire, *, radio_id, serial, setup, repeats,
                    evm_standard_pct, calibration=None, meter=None, origin="unspecified", **runtime):
    """Compare repeated independent RX frames with a fixed simulation.

    acquire() must return a fresh Recording containing one complete known
    frame. An optional open VISA meter is queried for power after each read.
    The caller controls triggering, range, units and response timeout.
    """
    from dataclasses import asdict
    from datetime import datetime, timezone
    from .calibration import _finite, _identity, receiver_info
    from .studio import _config

    serial = _identity(serial, "serial")
    radio_id = _identity(radio_id, "radio ID")
    setup = _identity(setup, "setup description")
    u = _finite(evm_standard_pct, "EVM standard uncertainty in percentage points")
    if u < 0 or type(repeats) is not int or not 2 <= repeats <= 64:
        raise ValueError("Need 2–64 observations and a non-negative uncertainty")
    if origin not in ("simulated", "measured", "unspecified"):
        raise ValueError("Use simulated, measured or unspecified for the RX origin")
    config = _config(settings)
    evidence = dict(kind="fluxbench.rx.v1", origin=origin, radioId=radio_id, serial=serial, setup=setup,
                    recordedAt=datetime.now(timezone.utc).isoformat(), evmStandardPct=u, frames=[])
    if calibration is not None:
        evidence["calibration"] = asdict(calibration)
    hashes = set()
    for _ in range(repeats):
        recording = acquire()
        if not isinstance(recording, Recording):
            raise TypeError("acquire() must return a Recording")
        receiver = receiver_info(recording)
        if evidence.setdefault("receiver", receiver) != receiver:
            raise ValueError("Receiver settings changed during profile acquisition")
        frame = {}
        if meter is not None:
            frame["meter"] = read_meter(meter, "power")
        if calibration is not None:
            frame["power"] = calibration.apply(recording, serial=serial)
        comparison = recording.evaluate(config, **runtime)
        evidence.setdefault("waveform", comparison["config"])
        m = comparison["measured"]
        frame.update(sha256=comparison["cf32Sha256"], bits=m["bits"], errors=m["errors"],
                     evmPct=_finite(m["evm"], "measured EVM"),
                     referenceEvmPct=_finite(comparison["reference"]["evm"], "simulated EVM"),
                     rmsResidualPct=comparison["rmsResidualPct"])
        if frame["sha256"] in hashes:
            raise ValueError("Repeated capture hash. Use a fresh recording per observation.")
        hashes.add(frame["sha256"])
        evidence["frames"].append(frame)
    return evidence
