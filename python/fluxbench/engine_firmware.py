"""Simulated assumptions for the FluxBot One bench. No MCU emulation or measurements."""

from fractions import Fraction

from .engine_mujoco import MuJoCo
from .engines import Engine, Supply, register_engine


def _positive(model, *keys):
    for key in keys:
        if model["parameters"][key]["value"] <= 0:
            raise ValueError(f"Expected positive {key}")


@register_engine
class Firmware(Engine):
    """Power-on disarmed. A heartbeat arms the ramp, a fault latches until reset()."""

    domain, version, name = "firmware", 2, "FluxBot controller"
    parameter_units = dict(reset="bool", heartbeat="bool", watchdog="ms", ramp="ms")
    input_ports = ("reset", "heartbeat")
    output = ("duty", "1")

    @classmethod
    def validate(cls, model):
        _positive(model, "watchdog", "ramp")
        if model["step_ns"] >= model["parameters"]["watchdog"]["value"] * 1e6:
            raise ValueError("Firmware step must be shorter than watchdog")

    def _start(self):
        self.armed_ns = self.last_ns = self.fault = None

    def _advance(self, until_ns):
        p = self.params
        if p["reset"]:
            self.fault = "brownout"
        # A heartbeat arrives at the left endpoint of this interval.
        # Without one, evaluate expiry through the right endpoint.
        pulse = p["heartbeat"]
        p["heartbeat"] = 0  # Consume each packet once, even across split intervals.
        check_ns = self.time_ns if pulse else until_ns
        if self.last_ns is not None and check_ns - self.last_ns >= p["watchdog"] * 1e6:
            self.fault = self.fault or "watchdog"
        if self.fault:
            self.armed_ns = self.last_ns = None
            return 0
        if pulse:
            self.last_ns = self.time_ns
            if self.armed_ns is None:
                self.armed_ns = self.time_ns
        if self.armed_ns is None:
            return 0
        return min(1., (until_ns - self.armed_ns) / (p["ramp"] * 1e6))


@register_engine
class Regulator(Engine):
    domain, name = "regulator", "Linear regulator"
    parameter_units = dict(bus="V", nominal="V", dropout="V")
    input_ports = ("bus",)
    output = ("rail", "V")

    @classmethod
    def validate(cls, model):
        _positive(model, "nominal")
        if model["parameters"]["dropout"]["value"] < 0:
            raise ValueError("Negative dropout")

    def _advance(self, until_ns):
        return max(0., min(self.params["nominal"], self.params["bus"] - self.params["dropout"]))


@register_engine
class Supervisor(Engine):
    domain, name = "supervisor", "Brownout supervisor"
    parameter_units = dict(rail="V", threshold="V")
    input_ports = ("rail",)
    output = ("reset", "bool")

    @classmethod
    def validate(cls, model):
        _positive(model, "threshold")

    def _advance(self, until_ns):
        return self.params["rail"] < self.params["threshold"]


@register_engine
class Battery(Supply):
    """Coulomb counting and adiabatic heating update the ngspice pack model."""

    domain, name = "battery", "ngspice"
    parameter_units = dict(load="A", full="V", empty="V", capacity="Ah", soc="1",
                           resistance_25="ohm", temperature="degC", heat_capacity="J/K",
                           coefficient="1/K")
    output = ("bus", "V")

    @classmethod
    def validate(cls, model):
        _positive(model, "capacity", "resistance_25", "heat_capacity", "empty")
        p = model["parameters"]
        if not (0 <= p["soc"]["value"] <= 1 and p["full"]["value"] > p["empty"]["value"]):
            raise ValueError("Invalid pack charge or voltage range")

    def _start(self):
        super()._start()
        # Integrate the supplied decimal quantities exactly in ampere-nanoseconds.
        # Avoid accumulating binary roundoff in the decision to disconnect.
        self.capacity = Fraction(str(self.params["capacity"])) * 3600 * 10**9
        self.remaining = self.capacity * Fraction(str(self.params["soc"]))

    def _advance(self, until_ns):
        self.integrate(until_ns)
        return super()._advance(until_ns) if self.remaining else 0.

    def integrate(self, until_ns):
        p = self.params
        elapsed = until_ns - self.time_ns
        if not self.remaining:
            return 0.
        r = p["resistance_25"] * (1 + p["coefficient"] * (p["temperature"] - 25))
        if not 0 < r <= 1e6:
            raise ValueError("Outside pack thermal model")
        # Resolution of the simulated pack lookup table. This also lets
        # Supply reuse identical operating points at steady loads.
        p["resistance"] = max(1e-6, round(r, 6))
        # I²R dt = I R dQ. Cap delivered charge at depletion even when
        # the requested interval extends beyond the disconnect time.
        delivered = min(self.remaining, elapsed * Fraction(str(p["load"])))
        self.remaining -= delivered
        p["soc"] = float(self.remaining / self.capacity)
        p["temperature"] += (delivered / 1e9) * p["load"] * r / p["heat_capacity"]
        p["voltage"] = round(p["empty"] + p["soc"] * (p["full"] - p["empty"]), 3)

    def line(self, tick):
        # Integrate the prior physical draw exactly once. Two cached DC
        # solves give the exact affine terminal law for the new state.
        self.integrate(tick)
        if not self.remaining:
            return 0., 0.
        self.apply("load", 0.)
        voc = super()._advance(tick)
        self.apply("load", 1.)
        return voc, voc - super()._advance(tick)


@register_engine
class Bridge(Engine):
    """Averaged PWM, no regeneration. Negative winding current brakes locally."""

    domain, name = "bridge", "Dual H-bridge"
    parameter_units = dict(left="A", right="A", duty="1", idle="A")
    input_ports = ("left", "right", "duty")
    output = ("draw", "A")

    @classmethod
    def validate(cls, model):
        _positive(model, "idle")

    @classmethod
    def accepts(cls, port, value):
        return super().accepts(port, value) and (port != "duty" or 0 <= value <= 1)

    def _advance(self, until_ns):
        p = self.params
        # Pack current sampled by a simulated 10 mA shunt readout.
        return round(p["idle"] + p["duty"] * (max(0., p["left"]) + max(0., p["right"])), 2)


@register_engine
class LeftMotor(Engine):
    domain, name = "left_motor", "DC motor"
    parameter_units = dict(bus="V", duty="1", speed="m/s", emf="V s/m", winding="ohm", limit="A")
    input_ports = ("speed", "bus", "duty")
    output = ("current", "A")

    @classmethod
    def validate(cls, model):
        _positive(model, "emf", "winding", "limit")

    @classmethod
    def accepts(cls, port, value):
        return super().accepts(port, value) and (port != "duty" or 0 <= value <= 1)

    def _advance(self, until_ns):
        p = self.params
        return self.current(p["bus"])

    def current(self, bus):
        p = self.params
        amps = (p["duty"] * bus - p["emf"] * p["speed"]) / p["winding"]
        return max(-p["limit"], min(p["limit"], amps))


@register_engine
class RightMotor(LeftMotor):
    domain = "right_motor"


@register_engine
class LeftWheel(MuJoCo):
    """A no-slip wheel in linear tread coordinates on a split roller bench."""

    domain = "left_wheel"
    parameter_units = dict(drive="1", blocked="bool", brake="N s/m")
    input_ports = ("drive", "blocked")

    @classmethod
    def validate(cls, model):
        super().validate(model)
        _positive(model, "brake")

    def _start(self):
        super()._start()
        self.drag = float(self.data.model.dof_damping[self.speed_dof])

    def _advance(self, until_ns):
        brake = self.params["brake"] if self.params["blocked"] else 0
        self.data.model.dof_damping[self.speed_dof] = self.drag + brake
        if not brake:
            return super()._advance(until_ns)
        # Resolve the stiff jam with four implicit MuJoCo substeps per
        # communication step. Keep the original hashed model for snapshots.
        model = self.model
        self.model = dict(model, step_ns=max(1, model["step_ns"] // 4))
        try:
            return super()._advance(until_ns)
        finally:
            self.model = model
            self.data.model.opt.timestep = model["step_ns"] / 1e9


@register_engine
class RightWheel(LeftWheel):
    domain = "right_wheel"


@register_engine
class Chassis(Engine):
    domain, name = "chassis", "Differential odometry"
    parameter_units = dict(left="m/s", right="m/s")
    input_ports = ("left", "right")
    output = ("speed", "m/s")

    def _advance(self, until_ns):
        return (self.params["left"] + self.params["right"]) / 2


@register_engine
class Packets(Engine):
    """Sample RF World power at frame boundaries, then delay accepted heartbeats."""

    domain, name = "packets", "Line-of-sight heartbeat receiver"
    parameter_units = dict(speed="m/s", power="mW", range_m="m", floor="mW",
                           period="ms", latency="ms")
    input_ports = ("power", "speed")
    output = ("heartbeat", "bool")

    @classmethod
    def validate(cls, model):
        _positive(model, "range_m", "floor", "period", "latency")
        p = model["parameters"]
        if not (model["step_ns"] <= p["latency"]["value"] * 1e6 < p["period"]["value"] * 1e6):
            raise ValueError("Require step <= latency < heartbeat period")

    def _start(self):
        self.distance = self.params["range_m"]
        self.next_ns = self.params["period"] * 1e6
        self.pending_ns = None

    def _advance(self, until_ns):
        p = self.params
        if until_ns - self.time_ns > self.model["step_ns"]:
            raise ValueError("Step would skip packet processing")
        self.distance += p["speed"] * (until_ns - self.time_ns) / 1e9
        if self.distance <= 0:
            raise ValueError("Outside radial path model")
        self.level = p["power"] / self.distance**2
        delivered = self.pending_ns is not None and self.pending_ns <= until_ns
        if delivered:
            self.pending_ns = None
        if until_ns >= self.next_ns:
            if self.level >= p["floor"]:
                self.pending_ns = self.next_ns + p["latency"] * 1e6
            self.next_ns += p["period"] * 1e6
        return delivered


BUS_EDGES = {("battery", "left_motor", "bus"), ("battery", "right_motor", "bus"),
             ("left_motor", "bridge", "left"), ("right_motor", "bridge", "right"),
             ("bridge", "battery", "load")}
BUS_GROUP = frozenset(src for src, _, _ in BUS_EDGES)


def solve_bus(engines, tick, connections):
    """Solve the FluxBot DC loop at held wheel speeds and duty, before publishing."""
    if not all(gain == 1 for src, dst, port, gain in connections
               if (src, dst, port) in BUS_EDGES):
        raise ValueError("Unsupported FluxBot bus gain")
    pack, bridge = engines["battery"], engines["bridge"]
    left, right = engines["left_motor"], engines["right_motor"]
    voc, resistance = pack.line(tick)
    # Continuous bridge input, before any shunt display quantization.
    # V + R I(V) - Voc is strictly increasing even at the current clamps.
    low, high = 0., voc
    for _ in range(64):
        v = (low + high) / 2
        a, b = left.current(v), right.current(v)
        draw = bridge.params["idle"] + bridge.params["duty"] * (max(0., a) + max(0., b))
        residual = v + resistance * draw - voc
        if abs(residual) < 1e-10:
            for name in BUS_GROUP:
                engines[name].time_ns = tick
            return dict(battery=v, left_motor=a, right_motor=b, bridge=draw)
        if residual > 0:
            high = v
        else:
            low = v
    raise RuntimeError("FluxBot DC loop did not converge to a nonnegative bus voltage")
