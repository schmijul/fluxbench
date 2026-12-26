"""Small synchronous adapters for simulated FluxBot operating points and links."""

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
        return ["load", "seed", "step", "snapshot", "restore", "reset", cls.port]

    def load(self, model):
        from .shared import validate_model

        validate_model(self.domain, model)
        self.model = deepcopy(model)
        self.seed(0)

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
        if port != self.port or type(value) not in (float, int) or not 0 <= value <= 10000:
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

    def _advance(self, until_ns):
        # This model has no reactive components. Reuse identical DC solves.
        load = self.params["load"]
        if load in self.cache:
            return self.cache[load]
        exe = shutil.which(os.environ.get("FLUXBENCH_NGSPICE", "ngspice"))
        if not exe:
            raise RuntimeError("Install ngspice or set FLUXBENCH_NGSPICE")
        # Only bounded numbers enter the fixed deck. No includes, user
        # statements, shell, startup scripts or project paths.
        deck = f"""FluxBot supply
Vpack pack 0 {self.params['voltage']:.17g}
Rpack pack bus {self.params['resistance']:.17g}
Iload bus 0 {load:.17g}
.control
op
set numdgt=17
print v(bus)
quit
.endc
.end
"""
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
        values = re.findall(r"^v\(bus\)\s*=\s*([-+.0-9eE]+)\s*$", result.stdout, re.M)
        if result.returncode or len(values) != 1:
            raise RuntimeError("ngspice did not produce one DC voltage")
        self.cache[load] = float(values[0])
        return self.cache[load]


class Link(Engine):
    domain, port, name = "radio", "amplitude", "RF World"

    def _start(self):
        from . import World, channels

        self.world = World(seed=self.initial_seed, trace_samples=0)
        settings = dict(sample_rate=self.params["rate"], frequency=self.params["frequency"])
        tx = self.world.add_radio(name="tx", **settings)
        rx = self.world.add_radio(name="rx", **settings)
        noise = self.params.get("snr")
        channel = channels.Ideal() if noise is None else channels.AWGN(noise)
        self.world.connect(tx, rx, channel)

    def _advance(self, until_ns):
        import numpy as np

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
