"""SCPI dry run on a PyVISA-style write/query interface. No device discovery or I/O."""
from math import log1p

from .prediction import DIGEST, verify

REPEATS = 3
SETTLE_S = 2
COOL_S = 10
R_IN = 10_000_000
WIRING = "CC + / 330 ohm / A / anode / cathode / CC -, V directly across diode"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def within(x, lo, hi):
    return type(x) in (float, int) and lo <= x <= hi


def check_pair(current, voltage, target, resistance):
    require(within(current, 0, .0041) and within(voltage, .2, .9)
            and current * voltage <= .0037, "Unsafe reading")
    corrected = current - voltage / resistance
    require(abs(corrected - target) <= .02 * target, "Current off target")
    return corrected


class MockResource:
    def __init__(self):
        self.commands = []
        self.values = []

    def write(self, command):
        self.commands.append(command)

    def query(self, command):
        require(command == "READ?", "Unexpected query")
        self.commands.append(command)
        return str(self.values.pop(0))


class MockBench:
    def __init__(self):
        self.supply = MockResource()
        self.ammeter = MockResource()
        self.voltmeter = MockResource()
        self.delays = []

    def wait(self, seconds):
        self.delays.append(seconds)

    def simulate(self, target):
        # Original toy sample, deliberately different from A1. No random state.
        for sign in (-1, 0, 1):
            amps = target * (1 + sign * .0003)
            volts = .046 * log1p(amps / 2.52e-9) + .8 * amps + sign * .0001
            self.ammeter.values.append(round(amps + volts / R_IN, 10))
            self.voltmeter.values.append(round(volts, 7))


def set_output(bench, current, voltage):
    require(type(bench) is MockBench, "Offline mock only")
    bench.supply.write("OUTP OFF")
    require(within(current, .0001, .004) and within(voltage, 0, 2.5), "Outside supply limits")
    bench.supply.write(f"VOLT {voltage:.6f}")
    bench.supply.write(f"CURR {current:.7f}")
    bench.supply.write("OUTP ON")


def acquire(bench):
    require(type(bench) is MockBench, "Offline mock only")
    points = []
    try:
        bench.supply.write("OUTP OFF")
        frozen = verify()
        bench.ammeter.write("CONF:CURR:DC 0.01")
        bench.voltmeter.write("CONF:VOLT:DC 1")
        for point in frozen["points"]:
            target = point["target_A"]
            bench.simulate(target)
            set_output(bench, target, 2.5)
            bench.wait(SETTLE_S)
            currents, voltages = [], []
            for _ in range(REPEATS):
                amps = float(bench.ammeter.query("READ?"))
                require(within(amps, 0, .0041), "Unsafe current")
                volts = float(bench.voltmeter.query("READ?"))
                check_pair(amps, volts, target, R_IN)
                currents.append(amps)
                voltages.append(volts)
            bench.supply.write("OUTP OFF")
            points.append(dict(target_A=target, raw_A=currents, raw_V=voltages))
            bench.wait(COOL_S)
    finally:
        bench.supply.write("OUTP OFF")
    return points


def synthetic(points=None):
    return dict(format="fluxbench.forward.v1", origin="synthetic", part="1N4148",
                sample="mock", freeze_sha256=DIGEST,
                started_utc="2026-12-29T21:37:08Z",  # simulated clock
                temperature_C=27, setup=WIRING, photo="synthetic: no hardware",
                settle_s=SETTLE_S, cool_s=COOL_S, input_ohm=R_IN,
                instruments={name: dict(id="mock-" + name, calibration="synthetic")
                             for name in ("supply", "ammeter", "voltmeter")},
                bounds=dict(accuracy_A=2e-6, accuracy_V=.001, setup_A=1e-7, setup_V=.0005),
                points=acquire(MockBench()) if points is None else points)
