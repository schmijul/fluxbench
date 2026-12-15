"""A common single-channel I/Q interface for World, UHD and SoapySDR."""
from __future__ import annotations

import importlib
import math
from numbers import Real
import time

from .devices import PROFILES
from .instruments import acquire_soapy, acquire_uhd
from .rfiq import run_rf_iq_project

__all__ = ["open_radio", "WorkbenchChannel"]


def open_radio(uri, *, world=None, name=None, device=None, channel=0,
               timeout=5.0, allow_tx=False):
    """Open a virtual radio or adapt a single channel of an SDR driver.

    Hardware URIs take native device arguments after the scheme. Supply a
    configured driver handle via device= to skip device construction.
    """
    if not isinstance(uri, str):
        raise ValueError("radio URI must be a string")
    scheme, separator, address = uri.partition("://")
    if not separator or scheme not in ("virtual", "uhd", "soapy"):
        raise ValueError("radio URI must start with virtual://, uhd://, or soapy://")
    if type(channel) is not int or channel < 0:
        raise ValueError("channel must be a nonnegative integer")
    if (isinstance(timeout, bool) or not isinstance(timeout, Real)
            or not math.isfinite(timeout) or not 0 < timeout <= 120):
        raise ValueError("timeout must be greater than zero and at most 120 seconds")
    if type(allow_tx) is not bool:
        raise ValueError("allow_tx must be a boolean")
    if scheme == "virtual":
        vendor, slash, model = address.partition("/")
        if vendor not in ("usrp", "libresdr") or not slash or not model or "/" in model:
            raise ValueError("virtual radio URI must have the form virtual://usrp/<model> or virtual://libresdr/<model>")
        if vendor == "libresdr":
            model = f"libresdr-{model}"
            if model not in PROFILES:
                raise ValueError(f"unknown LibreSDR virtual model {model!r}")
        if world is None:
            raise ValueError("virtual radio URI requires a World")
        if device is not None or channel != 0:
            raise ValueError("virtual radio URI uses World and channel 0")
        return world.add_radio(model, name=name)
    if world is not None:
        raise ValueError("world is only supported for virtual radios")

    module = "uhd" if scheme == "uhd" else "SoapySDR"
    try:
        driver = importlib.import_module(module)
    except ImportError as exc:
        raise ImportError(f"The {scheme} endpoint requires the {module} Python bindings") from exc
    if device is None:
        if scheme == "uhd":
            device = driver.usrp.MultiUSRP(address)
        else:
            device = driver.Device(address) if address else driver.Device()
    return _HardwareRadio(scheme, driver, device, channel, float(timeout), allow_tx)


class _HardwareRadio:
    def __init__(self, backend, driver, device, channel, timeout, allow_tx):
        self._backend = backend
        self._driver = driver
        self._device = device
        self._channel = channel
        self._timeout = timeout
        self._allow_tx = allow_tx

    def configure(self, *, frequency=None, sample_rate=None, gain=None):
        """Apply supplied settings to RX and, with allow_tx=True, to TX."""
        settings = (("rate", "SampleRate", sample_rate),
                    ("freq", "Frequency", frequency),
                    ("gain", "Gain", gain))
        for _, name, value in settings:
            if value is None:
                continue
            if (isinstance(value, bool) or not isinstance(value, Real)
                    or not math.isfinite(value) or (name != "Gain" and value <= 0)):
                raise ValueError(f"invalid {name}: {value!r}")

        if self._backend == "uhd":
            for direction in ("rx", "tx") if self._allow_tx else ("rx",):
                for name, _, value in settings:
                    if value is not None:
                        setting = self._driver.types.TuneRequest(float(value)) if name == "freq" else float(value)
                        getattr(self._device, f"set_{direction}_{name}")(setting, self._channel)
        else:
            directions = [self._driver.SOAPY_SDR_RX]
            if self._allow_tx:
                directions.append(self._driver.SOAPY_SDR_TX)
            for direction in directions:
                for _, name, value in settings:
                    if value is not None:
                        getattr(self._device, "set" + name)(direction, self._channel, float(value))
        return self

    def receive(self, count):
        """Capture exactly count contiguous samples as a complex64 array."""
        acquire = acquire_uhd if self._backend == "uhd" else acquire_soapy
        return acquire(self._device, count, channel=self._channel, timeout=self._timeout).samples

    def send(self, iq):
        """Transmit a finite burst of complex baseband samples and return its size."""
        if not self._allow_tx:
            raise PermissionError("Hardware transmission requires allow_tx=True")
        data = _iq_array(iq)
        if data.size:
            if self._backend == "uhd":
                self._send_uhd(data)
            else:
                self._send_soapy(data)
        return data.size

    def _send_uhd(self, data):
        args = self._driver.usrp.StreamArgs("fc32", "sc16")
        args.channels = [self._channel]
        stream = self._device.get_tx_stream(args)
        metadata = self._driver.types.TXMetadata()
        metadata.start_of_burst = True
        metadata.has_time_spec = False

        def write(block, end, remaining):
            metadata.end_of_burst = end
            sent = stream.send(block.reshape(1, -1), metadata, remaining)
            if sent > 0:
                metadata.start_of_burst = False
            return sent

        try:
            _write_burst(data, stream.get_max_num_samps(), self._timeout, write)
        except Exception:
            if not metadata.start_of_burst:
                try:
                    write(data[:0], True, min(self._timeout, 0.1))
                except Exception:
                    pass  # Preserve the original transmission failure.
            raise

    def _send_soapy(self, data):
        driver = self._driver
        stream = self._device.setupStream(driver.SOAPY_SDR_TX, driver.SOAPY_SDR_CF32,
                                          [self._channel])

        def write(block, end, remaining):
            flags = driver.SOAPY_SDR_END_BURST if end else 0
            return self._device.writeStream(stream, [block], len(block),
                                            flags=flags, timeoutUs=max(1, int(remaining * 1e6))).ret

        try:
            if self._device.activateStream(stream) != 0:
                raise OSError("Could not activate the TX stream")
            try:
                _write_burst(data, self._device.getStreamMTU(stream), self._timeout, write)
            finally:
                self._device.deactivateStream(stream)
        finally:
            self._device.closeStream(stream)


def _iq_array(iq):
    import numpy as np

    data = np.asarray(iq)
    if data.ndim != 1 or data.dtype.kind not in "iufc":
        raise ValueError("iq must be a one-dimensional numeric array")
    data = np.ascontiguousarray(data, dtype=np.complex64)
    if not np.isfinite(data).all():
        raise ValueError("iq must contain finite values representable as complex64")
    return data


def _write_burst(data, block_size, timeout, write):
    if block_size <= 0:
        raise OSError("SDR returned an invalid TX buffer size")
    deadline = time.monotonic() + timeout
    offset = 0
    while offset < data.size:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError("Transmission timed out")
        # Partial writes are allowed. Mark only the last sample as end of burst
        # so a partial write cannot end the burst before all samples are sent.
        end = offset == data.size - 1
        block = data[offset:] if end else data[offset:min(offset + block_size, data.size - 1)]
        sent = write(block, end, remaining)
        if not 0 < sent <= block.size:
            raise OSError(f"SDR returned TX sample count {sent} for a buffer of {block.size}")
        offset += sent


class WorkbenchChannel:
    """Apply a Workbench RF I/Q project to individual World blocks."""

    def __init__(self, project, *, tx_id, rx_id, noise=True, unit_power_dbm=0.0,
                 delay=False, phase_deg=0.0, cfo_hz=0.0, repo_root=None,
                 node="node", timeout=60):
        self._project = project
        self._options = dict(tx_id=tx_id, rx_id=rx_id, noise=noise,
                             unit_power_dbm=unit_power_dbm, delay=delay,
                             phase_deg=phase_deg, cfo_hz=cfo_hz,
                             repo_root=repo_root, node=node, timeout=timeout)

    def process(self, iq, *, sample_rate, time, rng):
        """Transform one block. Delay and carrier offset restart on each block."""
        import numpy as np

        data = np.asarray(iq)
        if data.shape == (0,):
            return np.empty(0, dtype=np.complex128)
        return run_rf_iq_project(
            self._project, data, sample_rate=sample_rate,
            seed=int(rng.integers(0, 2**32)), **self._options,
        )["samples"]
