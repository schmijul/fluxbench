"""Simulated assumptions only. Local forward commands on the FluxBot One bench.

Run from the checkout with the robotics extra installed:
    PYTHONPATH=python python -m fluxbench.link_loss --count 1000
    PYTHONPATH=python python -m fluxbench.link_loss --seed 482

Seeds 0..999 with MuJoCo 3.3.7 gave a maximum simulated stopping time
of 155 ms and travel of 0.079728 m (rounded), against assumed limits
of 165 ms and 0.085 m. Replay seed 854 for the longest travel.

The local brain sends GO every 10 ms after an initial handshake. Delay is
uniformly selected from 3..7 ms per run with independent ±2 ms jitter.
Loss probability is 0..30%, capped at two consecutive drops so that the
robot is moving when the separate complete outage begins. During the cut
all new traffic is lost. In-flight frames are held for replay on reconnect.

Use one tread for symmetric straight motion at a fixed 4.2 V, no obstruction.
Motor feedback and heartbeat processing run every ms, MuJoCo every 0.2 ms.
Stop is sustained speed below 0.01 m/s through reconnect. Travel includes
residual roll through reconnect. No cloud, RF propagation or hardware claims.
"""
import argparse
from copy import deepcopy
from dataclasses import asdict, dataclass
from functools import lru_cache
import json
import math
from pathlib import Path
import random

from . import shared
from .engine_firmware import Firmware, LeftMotor, LeftWheel

MS = 1_000_000
PROJECT = Path(__file__).resolve().parents[2] / "examples/fluxbot-one-coupled.json"


class Receiver:
    """A new session is established locally before rearming the controller."""

    def __init__(self):
        self.epoch = 0
        self.last = -1

    def reconnect(self):
        self.epoch += 1
        self.last = -1

    def accept(self, epoch, sequence):
        if epoch != self.epoch or sequence <= self.last:
            return False
        self.last = sequence
        return True


@dataclass(frozen=True)
class Result:
    seed: int
    cut_ms: int
    resume_ms: int
    delays_ms: tuple
    lost: int
    accepted_ms: tuple
    trip_ms: int
    initial_m_s: float
    stop_ms: int
    travel_m: float
    rejected_stale: int
    stale_duty: float
    fresh_duty: float
    max_ms: float
    max_m: float
    passed: bool
    simulated: bool = True


@lru_cache(maxsize=1)
def _bench():
    domains = shared.load(PROJECT)["domains"]
    engines = Firmware(), LeftMotor(), LeftWheel()
    for engine in engines:
        engine.load(domains[engine.domain])
    return engines


def simulate(seed, *, max_ms=165, max_m=.085):
    """Run a single outage. Seed and limits completely specify the experiment."""
    if type(seed) is not int or seed < 0:
        raise ValueError("Expected a nonnegative integer seed")
    for limit in (max_ms, max_m):
        if type(limit) not in (int, float) or not math.isfinite(limit) or limit <= 0:
            raise ValueError("Expected finite positive stopping limits")

    rng = random.Random(seed)
    cut = rng.randint(101, 350)
    resume = cut + rng.randint(180, 310)
    delay = rng.randint(3, 7)
    loss = rng.uniform(0, .3)
    arrivals = {0: (0, 0)}
    delays = []
    lost = burst = 0
    held = []
    for sent in range(10, resume, 10):
        if sent >= cut:
            continue  # Complete interruption, no retransmission.
        if burst < 2 and rng.random() < loss:
            burst += 1
            lost += 1
            continue
        burst = 0
        latency = delay + rng.randint(-2, 2)
        delays.append(latency)
        command = (0, sent // 10)
        if sent + latency >= cut:
            held.append(command)
        else:
            arrivals[sent + latency] = command
    # Always challenge the receiver with an additional undelivered GO
    # sent 1 ms before the outage, newer than every accepted sequence.
    held.append((0, cut // 10 + 1))

    firmware, motor, wheel = deepcopy(_bench())
    rx = Receiver()
    accepted = []
    duty = speed = travel = 0.
    trip = stop = None
    for t in range(resume):
        if t == cut:
            initial = speed
        if t in arrivals and rx.accept(*arrivals[t]):
            firmware.apply("heartbeat", 1)
            accepted.append(t)
        end = (t + 1) * MS
        # Apply the previous output over this interval, never brake early.
        motor.apply("duty", duty)
        duty = firmware.step(end)
        if trip is None and firmware.fault == "watchdog":
            trip = t + 1
        motor.apply("speed", speed)
        wheel.apply("drive", motor.step(end) * .4)
        before = float(wheel.data.qpos[0])
        speed = float(wheel.step(end))
        if t >= cut:
            travel += abs(float(wheel.data.qpos[0]) - before)
            if abs(speed) >= .01:
                stop = None
            elif stop is None:
                stop = t + 1 - cut

    # Explicit reset clears the watchdog latch. A stale heartbeat would
    # now cause nonzero drive, even without any fresh packet.
    rx.reconnect()
    firmware.reset()
    rejected = 0
    stale = 0.
    for i, packet in enumerate(held, 1):
        if rx.accept(*packet):
            firmware.apply("heartbeat", 1)
        else:
            rejected += 1
        stale = max(stale, firmware.step(i * MS))
    if rx.accept(1, 0):
        firmware.apply("heartbeat", 1)
    fresh = firmware.step((len(held) + 1) * MS)
    if stop is None or trip is None:
        raise RuntimeError(f"No confirmed watchdog stop for seed {seed}")
    passed = (initial > .3 and cut < trip < cut + stop and stop <= max_ms
              and 0 < travel <= max_m and rejected == len(held) and stale == 0 and fresh > 0)
    return Result(seed, cut, resume, tuple(delays), lost, tuple(accepted), trip,
                  initial, stop, travel, rejected, stale, fresh, max_ms, max_m, passed)


def main():
    parser = argparse.ArgumentParser(description="Simulated local FluxBot One outages")
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--count", type=int, default=1)
    parser.add_argument("--max-ms", type=float, default=165)
    parser.add_argument("--max-m", type=float, default=.085)
    args = parser.parse_args()
    if args.count < 1:
        parser.error("Expected a positive run count")
    failed = False
    for seed in range(args.seed, args.seed + args.count):
        result = simulate(seed, max_ms=args.max_ms, max_m=args.max_m)
        print(json.dumps(asdict(result), allow_nan=False))
        failed |= not result.passed
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
