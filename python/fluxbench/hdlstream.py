"""A continuous clocked I/Q stream for trusted local, synthesizable Verilog.

Compile once on entering the context. Use one caller at a time. This module
never reads HDL or compiler options from imported Studio projects.
"""
from __future__ import annotations

from .runtime import runtime_root

import hashlib
import json
import os
from pathlib import Path
import selectors
import shutil
import signal
import subprocess
import tempfile
from time import monotonic
from typing import Iterable

from . import FluxBenchError
from .studio import _pairs


def _integer(name, value, low, high):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{name} must be an integer in {low}–{high}")
    return value


def _terminate(proc):
    if proc.poll() is None:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    proc.wait()


def _sandbox(phase, folder, argument):
    # Only use the installed bridge. An explicit repo_root may supply files
    # to the isolated compiler, never code to run in the host Node process.
    bridge = runtime_root() / "native/fpga/stream-sandbox.mjs"
    node = shutil.which("node")
    if not node or not bridge.is_file():
        raise FluxBenchError("HDLStream requires Node.js and the FluxBench sandbox runtime")
    try:
        result = subprocess.run(
            [node, bridge, phase, folder, argument], timeout=10,
            stdin=subprocess.DEVNULL, capture_output=True, env={"PATH": "/usr/bin:/bin"},
        )
        if result.returncode:
            raise FluxBenchError(result.stderr[:2048].decode(errors="replace") or "HDL sandbox unavailable")
        args = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.TimeoutExpired) as exc:
        raise FluxBenchError("Unable to prepare HDL sandbox") from exc
    if not isinstance(args, list) or not args or args[0] != "/usr/bin/bwrap":
        raise FluxBenchError("Invalid HDL sandbox invocation")
    return args


class HDLStream:
    """One running Verilator model. The default DUT is the bundled Q1.15 FIR.

    Passing trusted_hdl compiles and executes a reviewed file in separate Linux
    sandboxes. Only the fluxbench_top synchronous port interface is supported.
    """
    def __init__(self, *, clock_hz=1_000_000, cadence=1, reset_cycles=2,
                 repo_root=None, verilator=None, trusted_hdl=None):
        self._clock = _integer("clock_hz", clock_hz, 1_000, 200_000_000)
        self._cadence = _integer("cadence", cadence, 1, 128)
        self._reset = _integer("reset_cycles", reset_cycles, 1, 65_536)
        self._period = (10**12 + clock_hz // 2) // clock_hz
        root = runtime_root(repo_root)
        self._runner = root / "native/fpga/stream.cpp"
        self._hdl = root / "dist/examples/fir.sv" if trusted_hdl is None else Path(trusted_hdl)
        self._tool = verilator or os.environ.get("FLUXBENCH_VERILATOR", "verilator")
        self._work = self._proc = None
        self._cursor = 0

    @property
    def cycle(self):
        """Absolute index of the next clock cycle, including reset and idle cycles."""
        return self._cursor

    @property
    def period_ps(self):
        return self._period

    @property
    def sample_rate(self):
        """Effective input rate including integer cadence and clock rounding."""
        return 10**12 / (self._period * self._cadence)

    def __enter__(self):
        if self._proc is not None:
            raise FluxBenchError("The stream is already running")
        if os.name != "posix":
            raise FluxBenchError("Persistent HDL streams require a POSIX host")
        tool = shutil.which(self._tool)
        if not tool:
            raise FluxBenchError("Install Verilator 5 or set FLUXBENCH_VERILATOR")
        if not self._runner.is_file() or not self._hdl.is_file():
            raise FluxBenchError("Missing stream.cpp or HDL file. Check repo_root and trusted_hdl.")
        with self._hdl.open("rb") as source:
            data = source.read(262_145)
        if not data or len(data) > 262_144:
            raise ValueError("Provide 1–262144 bytes of trusted single-file HDL")
        self.hdl_sha256 = hashlib.sha256(data).hexdigest()
        self._work = tempfile.TemporaryDirectory(prefix="fluxbench-stream-")
        folder = Path(self._work.name).resolve()
        try:
            build_dir = folder / "build"
            build_dir.mkdir(mode=0o700)
            (folder / "run").mkdir(mode=0o700)
            (build_dir / "top.sv").write_bytes(data)
            shutil.copyfile(self._runner, build_dir / "stream.cpp")
            shutil.copyfile(runtime_root() / "native/fpga/stream.sv", build_dir / "stream.sv")
            args = _sandbox("build", folder, os.path.abspath(tool))
            with (folder / "build.log").open("w+b") as log:
                build = subprocess.Popen(args, cwd=folder, env={}, stdin=subprocess.DEVNULL,
                                         stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    code = build.wait(timeout=90)
                except subprocess.TimeoutExpired as exc:
                    _terminate(build)
                    raise FluxBenchError("Verilator build timed out") from exc
                except BaseException:
                    _terminate(build)
                    raise
                if code:
                    log.seek(0)
                    raise FluxBenchError("Verilator build failed. " + log.read(2048).decode(errors="replace"))
            self._proc = subprocess.Popen(
                _sandbox("run", folder, str(self._period)), cwd=folder, env={},
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                bufsize=0, start_new_session=True,
            )
            self._cursor = 0
            self.reset()
            return self
        except BaseException:
            self.close()
            raise

    def close(self):
        """Stop the model and discard the temporary build. Safe to repeat."""
        proc, self._proc = self._proc, None
        if proc is not None:
            proc.stdin.close()
            try:
                proc.wait(timeout=1)
            except subprocess.TimeoutExpired:
                _terminate(proc)
            finally:
                proc.stdout.close()
        if self._work is not None:
            self._work.cleanup()
            self._work = None

    def __exit__(self, *exc):
        self.close()

    def process(self, samples: Iterable[complex], *, gpio=0):
        """Advance cadence clocks per sample, including after the final valid edge."""
        try:
            pairs = list(_pairs(samples, min(8192, 65_536 // self._cadence)))
        except OverflowError as exc:
            raise ValueError("SC16 overflow") from exc
        if not pairs:
            raise ValueError("Provide at least one complex sample")
        payload = "".join(f"{i} {q}\n" for i, q in pairs)
        return self._advance("S", len(pairs), self._cadence, gpio, payload)

    def idle(self, cycles=1, *, gpio=0):
        """Tick with in_valid=0. Pending output words are still collected."""
        return self._advance("I", _integer("cycles", cycles, 1, 65_536), 1, gpio)

    def reset(self):
        """Assert reset without restarting the process or rewinding simulated time."""
        return self._advance("R", self._reset, 1, 0)

    def _advance(self, op, count, stride, gpio, payload=""):
        if self._proc is None:
            raise FluxBenchError("Open the stream with a with block")
        _integer("gpio", gpio, 0, 255)
        start = self._cursor
        stop = start + count * stride
        if stop * self._period >= 2**64:
            raise FluxBenchError("Simulation clock exhausted. Start another stream.")
        command = f"{op} {count} {stride} {gpio}\n" + payload
        try:
            records = self._exchange(command.encode("ascii"))
            if not records or records[-1] != f"D {stop}".encode():
                raise FluxBenchError("Unexpected HDL clock marker")
            cycles, samples, pins = [], [], []
            for line in records[:-1]:
                key, stamp, i, q, pin = line.split()
                at, a, b, out = map(int, (stamp, i, q, pin))
                if (key != b"O" or not start <= at < stop or (cycles and at <= cycles[-1])
                        or not -32768 <= a <= 32767 or not -32768 <= b <= 32767
                        or not 0 <= out <= 255):
                    raise FluxBenchError("Invalid HDL cycle data")
                cycles.append(at)
                samples.append(complex(a, b) / 32768)
                pins.append(out)
            self._cursor = stop
            return dict(startCycle=start, stopCycle=stop, clockHz=self._clock, periodPs=self._period,
                        inputCycles=list(range(start, stop, stride)) if op == "S" else [],
                        cycles=cycles, samples=samples, gpioOut=pins,
                        timestampsPs=[c * self._period + self._period // 2 for c in cycles])
        except BaseException as exc:
            # Once an exchange has started the model may have advanced. Never
            # retry against a model of uncertain state.
            self.close()
            if isinstance(exc, (ValueError, OSError)):
                raise FluxBenchError("Interrupted HDL stream or malformed response") from exc
            raise

    def _exchange(self, data):
        proc = self._proc
        deadline = monotonic() + 10
        data = memoryview(data)
        result = bytearray()
        with selectors.DefaultSelector() as selector:
            def wait_for_io(direction):
                # With a non-positive timeout select() can still report readiness.
                # An active but broken model must also respect the deadline.
                remaining = deadline - monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    raise FluxBenchError(f"HDL {direction} timed out")

            selector.register(proc.stdin, selectors.EVENT_WRITE)
            while data:
                wait_for_io("input")
                # POSIX guarantees atomic writes of at least 512 bytes.
                n = os.write(proc.stdin.fileno(), data[:512])
                if not n:
                    raise FluxBenchError("HDL input stalled")
                data = data[n:]
            selector.unregister(proc.stdin)
            selector.register(proc.stdout, selectors.EVENT_READ)
            while True:
                wait_for_io("output")
                block = os.read(proc.stdout.fileno(), 65536)
                if not block:
                    raise FluxBenchError("Verilator exited before the final clock marker")
                result.extend(block)
                if len(result) > 4_194_304:
                    raise FluxBenchError("HDL response exceeds 4 MiB")
                if result.endswith(b"\n"):
                    last = result.rfind(b"\n", 0, len(result)-1) + 1
                    if result.startswith(b"D ", last):
                        return result.splitlines()
