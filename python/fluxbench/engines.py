"""Synchronous adapters for ngspice circuits and RF World scenarios."""

from __future__ import annotations

from abc import ABC, abstractmethod
from copy import deepcopy
import math
from numbers import Integral, Real
import os
import re
import shutil
import subprocess
import tempfile


MODEL_FIELDS = frozenset({"version", "source", "parameters", "step_ns", "sha256"})
OPTIONAL_FIELDS = frozenset({"minimum", "components"})


def _native_scalar(value, *, boolean):
    """Emit one finite real JSON number. Never discard axes or imaginary parts."""
    if type(value) not in (int, float, bool):
        import numpy as np

        if isinstance(value, np.bool_):
            value = bool(value)
        elif isinstance(value, np.timedelta64):
            raise RuntimeError("Expected a real engine output")
    if type(value) is bool:
        if not boolean:
            raise RuntimeError("Boolean engine output requires unit bool")
        return int(value)
    if not isinstance(value, Real):
        raise RuntimeError("Expected a real scalar engine output")
    number = int(value) if isinstance(value, Integral) else float(value)
    if not math.isfinite(number):
        raise RuntimeError("Nonfinite engine output")
    if boolean:
        if number not in (0, 1):
            raise RuntimeError("Expected binary engine output")
        return int(number)
    return number


class Engine(ABC):
    """Integer nanosecond clock. Snapshots are in-memory, never executable files."""

    version = 1
    extra_fields = ()
    input_ports = ()
    project_format = None

    @classmethod
    def validate(cls, model):
        """Check model-specific invariants after generic field and unit checks."""

    @classmethod
    def accepts(cls, port, value):
        return (
            port in cls.input_ports
            and type(value) in (float, int)
            and -1e12 <= value <= 1e12
            and (getattr(cls, "parameter_units", {}).get(port) != "bool" or value in (0, 1))
        )

    @classmethod
    def capabilities(cls):
        return ["load", "seed", "step", "snapshot", "restore", "reset", "apply"]

    def load(self, model):
        from .shared import _adapter, validate_model

        validate_model(self.domain, model)
        if _adapter(self.domain, model) is None:
            raise ValueError("Descriptive model has no executable adapter")
        self.model = deepcopy(model)
        self.seed(self._default_seed())

    def _default_seed(self):
        return 0

    def seed(self, seed):
        if type(seed) is not int or seed < 0:
            raise ValueError("Expected a nonnegative seed")
        self.initial_seed = seed
        self.reset()

    def reset(self):
        self.time_ns = 0
        self.params = {key: item["value"] for key, item in self.model["parameters"].items()}
        self._start()

    def _start(self):
        pass

    def snapshot(self):
        return deepcopy(vars(self))

    def restore(self, state):
        if state["model"] != self.model:
            raise ValueError("Snapshot does not match model")
        vars(self).update(deepcopy(state))

    def apply(self, port, value):
        if port not in self.params or not self.accepts(port, value):
            raise ValueError("Invalid event input")
        self.params[port] = value

    def step(self, until_ns):
        if type(until_ns) is not int or until_ns <= self.time_ns:
            raise ValueError("Engine time must advance")
        boolean = getattr(self, "output", (None, None))[1] == "bool"
        value = _native_scalar(self._advance(until_ns), boolean=boolean)
        self.time_ns = until_ns
        return value

    @abstractmethod
    def _advance(self, until_ns):
        pass


class _NonnegativeInput(Engine):
    @classmethod
    def accepts(cls, port, value):
        return super().accepts(port, value) and 0 <= value <= 10000


class Supply(_NonnegativeInput):
    input_ports = ("load",)
    domain, port, name = "electronics", "load", "ngspice"

    def _start(self):
        self.cache = {}
        self.storage = {}

    def _advance(self, until_ns):
        from .project_models import deck as build, read_solution

        elapsed = until_ns - self.time_ns
        if "circuit" in self.model:
            circuit = self.model["circuit"]
        else:
            circuit = dict(
                mode="op",
                probe="bus",
                load="Iload",
                parts=[
                    dict(id="Vpack", a="pack", b="0", value=self.params["voltage"]),
                    dict(id="Rpack", a="pack", b="bus", value=self.params["resistance"]),
                    dict(id="Iload", a="bus", b="0", value=0),
                ],
            )
        deck, probes = build(circuit, self.params, self.storage, elapsed)
        if deck in self.cache:
            return self.cache[deck]
        exe = shutil.which(os.environ.get("FLUXBENCH_NGSPICE", "ngspice"))
        if not exe:
            raise RuntimeError("Install ngspice or set FLUXBENCH_NGSPICE")
        with tempfile.TemporaryDirectory() as cwd:
            env = {
                k: os.environ[k]
                for k in ("PATH", "SystemRoot", "LD_LIBRARY_PATH")
                if k in os.environ
            }
            env.update(HOME=cwd, LC_ALL="C")
            result = subprocess.run(
                [os.path.abspath(exe), "-n", "-b"],
                input=deck,
                text=True,
                cwd=cwd,
                env=env,
                capture_output=True,
                timeout=10,
            )
        if result.returncode or re.search(
            r"singular|failed|fatal|aborted|^error", result.stderr, re.I | re.M
        ):
            raise RuntimeError("ngspice circuit solve failed")
        value, self.storage = read_solution(result.stdout, probes, elapsed)
        if circuit["mode"] == "op":
            self.cache[deck] = value
        return value


class Link(_NonnegativeInput):
    input_ports = ("amplitude",)
    domain, port, name = "radio", "amplitude", "RF World"

    def _default_seed(self):
        return self.model.get("world", {}).get("seed", 0)

    def _world_config(self):
        """Pin the receiver reference before events, driver updates or interval splitting."""
        import numpy as np
        from .devices import Device
        from .shared import FORMAT, V3

        doc = deepcopy(self.model["world"])
        doc["seed"] = self.initial_seed
        if self.project_format not in (V3, FORMAT):
            return doc
        for link in doc["links"]:
            if link["rx"] != self.model["receiver"]:
                continue
            ch = link["channel"]
            if ch["type"] not in ("AWGN", "Rayleigh", "Rician"):
                continue
            if ch["type"] != "AWGN" and ch.get("snr_db") is None:
                continue
            if ch.get("signal_power") is None:
                tx = doc["radios"][link["tx"]]
                full_scale = tx.get("tx_full_scale_dbm")
                if full_scale is None:
                    full_scale = Device(tx.get("model", "ideal")).profile.tx_full_scale_dbm
                gain_db = full_scale + tx.get("gain", 0) - ch.get("path_loss_db", 0)
                waveform = np.asarray(self.model["stimuli"][link["tx"]], dtype=float)
                magnitudes = np.hypot(waveform[:, 0], waveform[:, 1])
                active_samples = magnitudes[magnitudes != 0]
                if not active_samples.size or not np.allclose(
                    active_samples, active_samples[0], rtol=1e-12, atol=0
                ):
                    raise ValueError(
                        "Missing or variable envelope requires explicit channel signal_power"
                    )
                active = float(np.mean(active_samples**2))
                ch["signal_power"] = active * self.params["amplitude"] ** 2 * 10 ** (gain_db / 10)
            if not ch["signal_power"] > 0:
                raise ValueError("No nominal RF power. Specify positive channel signal_power in mW")
        return doc

    def _start(self):
        from . import World, channels
        from .shared import FORMAT, V3

        self.samples = None
        if "world" in self.model:
            self.world = World.from_dict(self._world_config(), trace_samples=0)
            self.rx = self.model["receiver"]
            self.offsets = {tx: 0 for tx in self.model["stimuli"]}
            return
        self.world = World(seed=self.initial_seed, trace_samples=0)
        settings = dict(sample_rate=self.params["rate"], frequency=self.params["frequency"])
        tx = self.world.add_radio(name="tx", **settings)
        rx = self.world.add_radio(name="rx", **settings)
        noise = self.params.get("snr")
        power = None
        if self.project_format in (V3, FORMAT) and noise is not None:
            power = self.params["amplitude"] ** 2
            if not power:
                raise ValueError("Set positive nominal amplitude before applying a zero event")
        channel = channels.Ideal() if noise is None else channels.AWGN(noise, signal_power=power)
        self.world.connect(tx, rx, channel)

    def _advance(self, until_ns):
        import numpy as np

        if "world" in self.model:
            rx = self.world[self.rx]
            from .world import _tick

            count = _tick(until_ns / 1e9, rx.rate) - _tick(self.time_ns / 1e9, rx.rate)
            if not 1 <= count <= 2000000:
                raise ValueError("Invalid receiver sample budget")
            for name, pairs in self.model["stimuli"].items():
                tx = self.world[name]
                start = self.offsets[name]
                stop = _tick((rx._cursor + count) / rx.rate, tx.rate)
                if not 0 <= stop - start <= 2000000:
                    raise ValueError("Invalid transmitter sample budget")
                if stop > start:
                    iq = np.asarray(pairs, dtype=float)
                    data = iq[np.arange(start, stop) % len(iq)]
                    tx.send((data[:, 0] + 1j * data[:, 1]) * self.params["amplitude"])
                    self.offsets[name] = stop
            self.samples = rx.receive(count)
            return float(np.mean(np.abs(self.samples) ** 2))
        rate = self.params["rate"]
        count = (until_ns * rate) // 10**9 - (self.time_ns * rate) // 10**9
        if not 1 <= count <= 2_000_000:
            raise ValueError("RF interval must contain 1 to 2000000 samples")
        self.world["tx"].send(np.full(count, self.params["amplitude"], dtype=complex))
        self.samples = self.world["rx"].receive(count)
        return float(np.mean(np.abs(self.samples) ** 2))


ENGINES = {cls.domain: cls for cls in (Supply, Link)}


def register_engine(cls):
    """Register trusted code at import time. Project JSON never names a module."""
    if not isinstance(cls, type) or not issubclass(cls, Engine):
        raise ValueError("Expected Engine subclass")
    domain = getattr(cls, "domain", None)
    if not isinstance(domain, str) or not domain.isidentifier() or domain in ENGINES:
        raise ValueError(f"Invalid or duplicate domain {domain!r}")
    if type(cls.version) is not int or cls.version < (
        2 if domain in ("firmware", "robotics") else 1
    ):
        raise ValueError("Invalid or reserved model version")
    if (
        not isinstance(cls.extra_fields, (tuple, list, set, frozenset))
        or not all(isinstance(field, str) and field for field in cls.extra_fields)
        or (MODEL_FIELDS | OPTIONAL_FIELDS).intersection(cls.extra_fields)
    ):
        raise ValueError("Invalid or reserved model field")
    units = getattr(cls, "parameter_units", None)
    output = getattr(cls, "output", None)
    if (
        not isinstance(units, dict)
        or not isinstance(output, tuple)
        or len(output) != 2
        or not all(isinstance(key, str) and key.isidentifier() for key in (*units, output[0]))
        or not all(isinstance(unit, str) and unit for unit in (*units.values(), output[1]))
        or not set(cls.input_ports) <= units.keys()
        or not isinstance(getattr(cls, "name", None), str)
        or not cls.name
    ):
        raise ValueError("Invalid engine name, ports or units")
    ENGINES[domain] = cls
    return cls


def engine(domain, *, project_format=None):
    if domain not in ENGINES:
        raise ValueError(f"Unsupported engine: {domain}")
    instance = ENGINES[domain]()
    instance.project_format = project_format
    return instance
