"""Synchronous adapters for ngspice circuits and RF World scenarios."""

from __future__ import annotations

from abc import ABC, abstractmethod
from copy import deepcopy
import math
import os
import re
import shutil
import subprocess
import tempfile


class Engine(ABC):
    """Integer nanosecond clock. Snapshots are in-memory, never executable files."""

    @classmethod
    def capabilities(cls):
        return ["load", "seed", "step", "snapshot", "restore", "reset", "apply"]

    def load(self, model):
        from .shared import validate_model

        validate_model(self.domain, model)
        self.model = deepcopy(model)
        self.seed(model.get("world", {}).get("seed", 0))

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
        if (
            port not in self.params
            or port != self.port
            or type(value) not in (float, int)
            or not 0 <= value <= 10000
        ):
            raise ValueError("Invalid event input")
        self.params[port] = value

    def step(self, until_ns):
        if type(until_ns) is not int or until_ns <= self.time_ns:
            raise ValueError("Engine time must advance")
        value = self._advance(until_ns)
        if not math.isfinite(value):
            raise RuntimeError("Nonfinite engine output")
        self.time_ns = until_ns
        return value

    @abstractmethod
    def _advance(self, until_ns):
        pass


class Supply(Engine):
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


class Link(Engine):
    domain, port, name = "radio", "amplitude", "RF World"

    def _start(self):
        from . import World, channels

        if "world" in self.model:
            self.world = World.from_dict(
                dict(self.model["world"], seed=self.initial_seed), trace_samples=0
            )
            self.samples = None
            self.rx = self.model["receiver"]
            self.offsets = {tx: 0 for tx in self.model["stimuli"]}
            return
        self.world = World(seed=self.initial_seed, trace_samples=0)
        settings = dict(sample_rate=self.params["rate"], frequency=self.params["frequency"])
        tx = self.world.add_radio(name="tx", **settings)
        rx = self.world.add_radio(name="rx", **settings)
        noise = self.params.get("snr")
        channel = channels.Ideal() if noise is None else channels.AWGN(noise)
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
        samples = self.world["rx"].receive(count)
        return float(np.mean(np.abs(samples) ** 2))


ENGINES = {cls.domain: cls for cls in (Supply, Link)}


def engine(domain):
    if domain not in ENGINES:
        raise ValueError(f"Unsupported engine: {domain}")
    return ENGINES[domain]()
