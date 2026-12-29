"""A1. Simulated 1N4148 fixture v1, no third-party library or measured data.

IS, N and RS from this repository's docs/spice.md DC example. The additional
values are original simulation assumptions. ngspice runs externally (BSD
core, see Debian ngspice copyright). No model file is imported or redistributed.
"""

import os
from pathlib import Path
import re
import subprocess
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

from fluxbench import shared, run_circuit
from fluxbench.project_models import circuit_inputs

CARD = ".model 1N4148 D(IS=2.52n N=1.752 RS=0.568 CJO=3p M=.4 TT=4n BV=100 IBV=100u)"
DIODE = dict(id="D1", a="out", b="0", value=2.52e-9, emission=1.752,
             rs=.568, cjo=3e-12, m=.4, tt=4e-9, bv=100, ibv=1e-4)
TEMPS = (-20, 27, 85)


def direct(temp, source, commands):
    deck = f"""Independent 1N4148 reference
Vdrive in 0 {source}
Rdrive in out 1k
Dtest out 0 1N4148
{CARD}
.temp {temp}
.options reltol=1e-9 abstol=1e-14 vntol=1e-11
.control
set numdgt=16
{commands}
quit
.endc
.end
"""
    result = subprocess.run(
        [os.environ.get("FLUXBENCH_NGSPICE", "ngspice"), "-n", "-b"],
        input=deck, text=True, capture_output=True, check=True, timeout=10,
    )
    if re.search("error|abort|failed", result.stderr, re.I):
        raise AssertionError(result.stderr)
    return [float(x) for x in re.findall(r"^result\d*\s*=\s*(\S+)", result.stdout, re.M)]


def circuit(temp, source, mode):
    parts = [dict(id="V1", a="in", b="0", value=source),
             dict(id="R1", a="in", b="out", value=1000), DIODE.copy()]
    return dict(parts=parts, probe="out", mode=mode, temperature_c=temp)


def engine(c):
    model = dict(version=2, source="simulated 1N4148 v1", step_ns=1,
                 parameters={"load": {"unit": "A", "value": 0}} if "load" in c else {}, circuit=c)
    project = shared.seal(dict(format="fluxbench.shared.v2", name="reference",
                               domains={"electronics": model}, seed=1,
                               events=[], connections=[], duration_ns=20))
    adapter = shared.engine("electronics")
    adapter.load(project["domains"]["electronics"])
    return adapter


class Diode(unittest.TestCase):
    def test_bias(self):
        for temp in TEMPS:
            for bias in (5, -10, -110):
                with self.subTest(temp=temp, bias=bias):
                    expected, = direct(temp, bias, "op\nlet result=v(out)\nprint result")
                    value = engine(circuit(temp, bias, "op")).step(1)
                    self.assertAlmostEqual(value, expected, delta=.001)
                    netlist = f"V1 in 0 {bias}\nR1 in out 1k\nD1 out 0 1N4148\n{CARD}"
                    studio = run_circuit(dict(mode="op", netlist=netlist, temperature_c=temp),
                                         ngspice=True)
                    self.assertAlmostEqual(studio["voltages"]["out"], expected, delta=.001)

    def test_continuous_step(self):
        for temp in TEMPS:
            times = [1, 2, 4, 8, 16]
            expected = direct(temp, 5, "tran 1p 17n 0 1p uic\n" + "\n".join(
                f"meas tran result{t} find v(out) at={t}n" for t in times))
            self.assertEqual(len(expected), len(times))
            adapter = engine(circuit(temp, 5, "transient"))
            for t, volts in zip(times, expected):
                checkpoint = adapter.snapshot()
                actual = adapter.step(t)
                self.assertAlmostEqual(actual, volts, delta=.001)
                adapter.restore(checkpoint)
                self.assertEqual(actual, adapter.step(t))

    def test_load_reversal(self):
        for temp in TEMPS:
            c = circuit(temp, 5, "transient")
            c["parts"].append(dict(id="I1", a="out", b="0", value=0))
            c["load"] = "I1"
            a = engine(c)
            a.step(10)
            a.apply("load", .01)
            expected, = direct(temp, "5\nIload out 0 PWL(0 0 10n 0 10.00001n 10m)",
                               "tran 1p 17n 0 1p uic\nmeas tran result find v(out) at=16n")
            self.assertAlmostEqual(a.step(16), expected, delta=.001)

    def test_studio_switching(self):
        times = range(1, 129)
        for temp in TEMPS:
            expected = direct(temp, "PULSE(0 5 0 2n 2n 14n 32n)",
                              "tran 2p 33n 0 2p uic\n" + "\n".join(
                                  f"meas tran result{t} find v(out) at={t*250}p" for t in times))
            self.assertEqual(len(expected), len(times))
            netlist = f"V1 in 0 5\nR1 in out 1k\nD1 out 0 1N4148\n{CARD}"
            trace = run_circuit(dict(mode="transient", netlist=netlist, probe="out",
                                     source="V1", frequency=31.25e6, waveform="pulse",
                                     duration=32e-9, temperature_c=temp), ngspice=True)["points"]
            samples = {round(s * 1e12): v for s, v in trace}
            for t, volts in zip(times, expected):
                self.assertAlmostEqual(samples[t * 250], volts, delta=.001)

    def test_invalid(self):
        for key, value in [("emission", .1), ("rs", -1), ("cjo", "1\n.end"),
                           ("m", 1.1), ("tt", -1), ("bv", False), ("ibv", 0)]:
            c = circuit(27, 1, "op")
            c["parts"][-1][key] = value
            with self.assertRaises(ValueError):
                circuit_inputs(c)
        for bad in [True, -274, float("nan"), "27\n.end"]:
            with self.assertRaises(ValueError):
                circuit_inputs(circuit(bad, 1, "op"))
