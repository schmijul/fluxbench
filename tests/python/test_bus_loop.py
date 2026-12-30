"""Simulated bench. Kirchhoff references computed without a FluxBench model."""
from math import exp
from unittest.mock import patch
import unittest

from test_fluxbot import scenario, shared, traces, engine_firmware as fw

# Rmotor=2 ohm, Rpack=.34 ohm, idle=.05 A. At equilibrium before the jam
# both wheels turn at FREE. After the jam only the right motor has back EMF.
FREE = 3*4.183/(9 + 2*.8 + 2*.34*.8)
STEADY = 4.183/(1+.34*(.5+.8/10.6))
MS = 1_000_000


def reference(initial, seconds):
    # V = (4.183 + .51*u)/1.34. Integrate the resulting linear ODE exactly:
    # .125 du/dt = 3*(V-3*u)/2 - .8*u. V has the same exponential decay.
    initial_v = (4.183 + .51*initial)/1.34
    rate = (5.3 - 1.5*.51/1.34)/.125
    return STEADY + (initial_v-STEADY)*exp(-rate*seconds)


def ramp_speed():
    # Two equal wheels during the normal 55..205 ms ramp, then 145 ms
    # at full duty. Integrate independently with 10 us midpoint steps.
    def acceleration(t, speed):
        duty = min(1.,t/.15)
        current = (4.183*duty - 3*speed)/(2+.68*duty*duty)
        return (3*current-.8*speed)/.125

    u, h = 0., 1e-5
    for i in range(29500):
        u += h*acceleration(i*h+h/2,u+h/2*acceleration(i*h,u))
    return u


def bench(dropout, us=200):
    doc = scenario(dropout=dropout)
    for model in doc["domains"].values():
        model["step_ns"] = us*1000
    return shared.seal(doc)


def short_trace(dropout, us):
    # Start on a moving bench, 10 ms before the jam. Seed only continuous
    # initial state and clock phase. All subsequent engine steps are real.
    doc = scenario(dropout=dropout)
    doc["duration_ns"] = 100*MS
    doc["events"][0]["at_ns"] = 10*MS
    motors = ("left_motor","right_motor")
    current = .8*FREE/3
    for name,model in doc["domains"].items():
        model["step_ns"] = us*1000
        p = model["parameters"]
        if name in motors or name == "bridge":
            p["duty"]["value"] = 1
        if name in motors:
            p["speed"]["value"] = FREE
        if name in ("left_wheel","right_wheel"):
            p["drive"]["value"] = .4*current
        if name == "battery":
            p["load"]["value"] = .05+2*current

    wheel_start = fw.LeftWheel._start
    def moving(wheel):
        wheel_start(wheel)
        wheel.data.qvel[wheel.speed_dof] = FREE

    controller_start = fw.Firmware._start
    def armed(controller):
        controller_start(controller)
        controller.armed_ns = -150*MS
        controller.last_ns = 0

    packet_start = fw.Packets._start
    def phase(receiver):
        packet_start(receiver)
        receiver.next_ns = 5*MS

    with patch.object(fw.LeftWheel,"_start",moving), patch.object(fw.Firmware,"_start",armed), \
            patch.object(fw.Packets,"_start",phase):
        return traces(shared.seal(doc))


class BusLoop(unittest.TestCase):
    def test_dynamic_jam(self):
        for us in (200,100,50,20):
            jam, initial = (350*MS,ramp_speed()) if us >= 100 else (10*MS,FREE)
            for d,window in ((.38,None),(.42,None),(.45,None),(.52,(15,32)),
                             (.54,(2,10)),(.60,(0,2)),(.65,(0,2))):
                with self.subTest(step_us=us, dropout=d):
                    r = traces(bench(d,us)) if us >= 100 else short_trace(d,us)
                    reset = next((t for t,v in r["supervisor"].items() if v),None)
                    if window is None:
                        self.assertIsNone(reset)
                    else:
                        self.assertIsNotNone(reset)
                        lag = (reset-jam)/MS
                        self.assertGreaterEqual(lag,window[0])
                        self.assertLessEqual(lag,window[1])
                    if d == .38:
                        stall = next(t for t,v in r["left_wheel"].items() if t>jam and v<.01)
                        self.assertLessEqual(stall+us*1000-jam,MS)
                        self.assertGreaterEqual(min(r["battery"].values()),3.488)
                        # Motor inputs sample the preceding speed endpoint.
                        errors = [abs(v-reference(initial,(t-jam)/1e9))
                                  for t,v in r["battery"].items() if t>stall]
                        self.assertLessEqual(max(errors),.010)

    def test_reference(self):
        for ms,v in [(0,3.550),(5,3.541),(10,3.534),(20,3.523),(50,3.506),(150,3.499)]:
            self.assertAlmostEqual(reference(ramp_speed(),ms/1000),v,delta=.001)

    def test_free_wheel_slows(self):
        r = traces(bench(.38))
        self.assertAlmostEqual(r["battery"][500000000], STEADY, delta=.002)
        self.assertAlmostEqual(r["right_wheel"][500000000], 3*STEADY/10.6, delta=.002)

    def test_no_operating_point(self):
        doc = scenario()
        doc["duration_ns"] = 1000000
        doc["events"].clear()
        doc["domains"]["bridge"]["parameters"]["idle"]["value"] = 20
        report = shared.run(shared.seal(doc))
        for domain in ("battery","bridge","left_motor","right_motor"):
            rows = [r for r in report["results"] if r["domain"] == domain]
            self.assertTrue(rows)
            for row in rows:
                self.assertEqual(row["status"],"not checked")
                self.assertIsNone(row["value"])
                self.assertIn("converge",row["reason"])

    def test_archived_v3(self):
        doc = bench(.65)
        doc["format"] = shared.V3
        r = traces(shared.seal(doc))
        self.assertAlmostEqual(min(r["battery"].values()),3.40440468,places=7)
        from test_fluxbot import events
        times = events(r)
        self.assertEqual(times, sorted(set(times)))
