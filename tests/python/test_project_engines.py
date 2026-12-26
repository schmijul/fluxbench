"""Cross-check project execution against independently invoked simulators."""

import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import World, channels, shared


def rc():
    parts = [
        dict(id=i, a=a, b=b, value=v)
        for i, a, b, v in [
            ("V1", "in", "0", 2),
            ("R1", "in", "out", 1000),
            ("C1", "out", "0", 1e-6),
        ]
    ]
    return dict(
        version=2,
        source="simulated RC",
        step_ns=1000000,
        parameters={},
        circuit=dict(parts=parts, probe="out", mode="transient"),
    )


def project(**models):
    return shared.seal(
        dict(
            format="fluxbench.shared.v2",
            name="reference",
            seed=73,
            domains=models,
            events=[],
            connections=[],
            duration_ns=3000000,
        )
    )


def saved():
    world = World(seed=73, trace_samples=0)
    tx = world.add_radio(name="mobile", sample_rate=1000000, frequency=915e6)
    rx = world.add_radio(name="base", sample_rate=1000000, frequency=915e6)
    world.connect(tx, rx, channels.Rician(k_factor_db=5, path_loss_db=7, snr_db=17))
    with tempfile.TemporaryDirectory() as d:
        return json.loads(world.save(Path(d) / "world.json").read_text()), world


class RealAdapters(unittest.TestCase):
    def test_transient_snapshot_against_continuous_ngspice(self):
        deck = """Independent RC
Vdrive a 0 2
Rdrive a b 1k
Cstore b 0 1u
.options reltol=1e-9
.control
tran 1u 3m 0 1u uic
set numdgt=16
meas tran at1 find v(b) at=1m
meas tran at2 find v(b) at=2m
meas tran at3 find v(b) at=3m
quit
.endc
.end
"""
        data = subprocess.run(
            [os.environ.get("FLUXBENCH_NGSPICE", "ngspice"), "-n", "-b"],
            input=deck,
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        )
        values = [float(x) for x in re.findall(r"^at[123]\s*=\s*(\S+)", data.stdout, re.M)]
        self.assertEqual(len(values), 3)
        p = project(electronics=rc())
        a = shared.engine("electronics")
        a.load(p["domains"]["electronics"])
        first = a.step(1000000)
        checkpoint = a.snapshot()
        second = a.step(2000000)
        third = a.step(3000000)
        a.restore(checkpoint)
        self.assertEqual(second, a.step(2000000))
        a.reset()
        self.assertEqual(a.step(1000000), first)
        np.testing.assert_allclose([first, second, third], values, atol=1e-6, rtol=0)
        self.assertAlmostEqual(second, 2 * (1 - math.exp(-2)), delta=1e-6)
        self.assertEqual(shared.run(p), shared.run(p))

    def test_world_waveform_snapshot_and_direct_reference(self):
        doc, w = saved()
        radio = dict(
            version=2,
            source="stored link",
            world=doc,
            receiver="base",
            stimuli={"mobile": [[1, 0], [0, 0.3], [-0.7, 0]]},
            step_ns=1000000,
            parameters={"amplitude": {"value": 1, "unit": "FS"}},
        )
        p = project(radio=radio)
        a = shared.engine("radio")
        a.load(p["domains"]["radio"])
        a.seed(73)
        x = np.resize(np.array([1, 0.3j, -0.7]), 3000)
        for k in range(3):
            w["mobile"].send(x[k * 1000 : (k + 1) * 1000])
            ref = w["base"].receive(1000)
            state = a.snapshot()
            value = a.step((k + 1) * 1000000)
            self.assertEqual(value, float(np.mean(abs(ref) ** 2)))
            np.testing.assert_array_equal(a.samples, ref)
            a.restore(state)
            self.assertEqual(a.step((k + 1) * 1000000), value)
        self.assertEqual(shared.run(p), shared.run(p))

    def test_nonideal_receivers_are_reported_in_digital_units(self):
        world = World(seed=73, trace_samples=0)
        tx = world.add_radio("b210", name="red", sample_rate=1e6, frequency=915e6, clock_ppm=0)
        rx = world.add_radio("b210", name="green", sample_rate=1e6, frequency=915e6, clock_ppm=0)
        world.connect(tx, rx, channels.Rayleigh(path_loss_db=45))
        with tempfile.TemporaryDirectory() as d:
            config = json.loads(world.save(Path(d) / "scenario.json").read_text())
        model = dict(
            version=2,
            source="simulated B210",
            world=config,
            receiver="green",
            stimuli={"red": [[0.4, 0.1], [0, 0]]},
            step_ns=1000000,
            parameters={"amplitude": {"value": 1, "unit": "FS"}},
        )
        p = project(radio=model)
        report = shared.run(p)
        for obs in report["results"]:
            tx.send(np.tile([0.4 + 0.1j, 0], 500))
            self.assertEqual(obs["value"], float(np.mean(abs(rx.receive(1000)) ** 2)))
            self.assertEqual(obs["unit"], "FS^2")

    def test_converted_inputs(self):
        work = json.loads((ROOT / "dist/examples/wired-divider.fluxbench.json").read_text())
        work["scripts"] = {"uno": "void loop() {}"}
        studio = dict(
            format="fluxbench-studio",
            version=2,
            lab=work,
            modules=dict(circuit=dict(rc()["circuit"], mode="step", duration=0.001), signal={}),
        )
        for src in (work, studio):
            report = shared.run(shared.load(src))
            self.assertIn("uno", str(report))
            self.assertIn(2.5, report["results"][0]["voltages"].values())
            if src is studio:
                self.assertIn("signal", str(report))
                self.assertAlmostEqual(
                    report["results"][0]["value"], 2 * (1 - math.exp(-1)), delta=1e-5
                )
        doc, w = saved()
        w["mobile"].send(np.ones(1024))
        ref = w["base"].receive(1024)
        self.assertEqual(
            shared.run(shared.load(doc))["results"][0]["value"], float(np.mean(abs(ref) ** 2))
        )

    def test_workbench_free_space_against_friis(self):
        report = shared.run(ROOT / "dist/examples/free-space-link.fluxbench.json")
        radio = next(o for o in report["results"] if o["domain"] == "radio")
        # At the antenna after 1 dB feed loss. Two 8 dBi directional gains.
        expected = 10 ** ((-16 + 8 + 8) / 10) * (299792458 / (4 * math.pi * 10 * 915e6)) ** 2
        self.assertAlmostEqual(radio["air_paths_mW"]["air"], expected, delta=expected * 1e-8)

    def test_driven_link(self):
        p = shared.load(ROOT / "examples/rc-radio.json")
        report = shared.run(p)
        self.assertEqual(report, shared.run(p))
        rows = [r for r in report["results"] if r["domain"] == "radio"]
        self.assertEqual(len(rows), 3)
        for i, row in enumerate(rows):
            self.assertAlmostEqual(row["value"], (1 - math.exp(-i)) ** 2, delta=1e-6)
        p["connections"][0]["gain"]["unit"] = "A/V"
        with self.assertRaisesRegex(ValueError, "unit"):
            shared.load(p)

    def test_capacitor_state_changes_with_new_drive(self):
        model = rc()
        c = model["circuit"]
        c["parts"].append(dict(id="I1", a="out", b="0", value=0))
        c["load"] = "I1"
        model["parameters"]["load"] = dict(value=0, unit="A")
        a = shared.engine("electronics")
        a.load(project(electronics=model)["domains"]["electronics"])
        first = a.step(1000000)
        snapshot = a.snapshot()
        a.apply("load", 0.002)
        self.assertAlmostEqual(a.step(2000000), first / math.e, delta=1e-6)
        a.restore(snapshot)
        self.assertAlmostEqual(a.step(2000000), 2 * (1 - math.exp(-2)), delta=1e-6)

    def test_parity_inventory(self):
        inventory = (ROOT / "docs/operation-gaps.md").read_text()
        self.assertIn("F-25 | partial", (ROOT / "docs/masterplan-status.md").read_text())
        for tool in (
            "signal",
            "stream",
            "circuit",
            "network",
            "radio",
            "physics",
            "hardware",
            "instruments",
            "arrays",
            "receiver",
            "flow",
            "Workbench",
            "FPGA",
            "Breadboard",
        ):
            self.assertIn("| " + tool + " |", inventory)

    def test_inventory_tracks_studio_pages_and_workbench_controls(self):
        inventory = (ROOT / "docs/operation-gaps.md").read_text()
        pages = (
            (ROOT / "dist/studio/main.mjs").read_text().split("const pages = {")[1].split("};")[0]
        )
        for name in re.findall(r"^  (\w+): \[", pages, re.M):
            self.assertIn(f"| {name} |", inventory)
        for f in (
            "index.html",
            "studio.html",
            "rf-link/experiment.html",
            "breadboard/experiment.html",
        ):
            controls = re.findall(
                r'<(?:button|select|textarea|input)\b[^>]*?\bid="([^"]+)"',
                (ROOT / "dist" / f).read_text(),
            )
            section = inventory.split(f"### dist/{f}")[1].split("###")[0]
            self.assertEqual(controls, re.findall(r"`([\w-]+)`", section))

    def test_imported_filter_does_not_invent_ac_drive(self):
        p = shared.load(ROOT / "dist/examples/filter.fluxbench-studio.json")
        report = shared.run(p)
        self.assertEqual(report, shared.run(shared.parse(shared.encode(p))))
        row = next(r for r in report["results"] if r["domain"] == "electronics")
        self.assertEqual(row["analysis"], "op")
        self.assertAlmostEqual(row["value"], 1.0, places=10)
        self.assertIn("Studio circuit ac", str(row["unsupported"]))
        self.assertIn("modules/signal", str(report))

    def test_unsupported_port_and_invalid_world(self):
        model = project(electronics=rc())["domains"]["electronics"]
        a = shared.engine("electronics")
        a.load(model)
        with self.assertRaises(ValueError):
            a.apply("load", 1)
        p = shared.load(ROOT / "examples/rc-radio.json")
        p["domains"]["radio"]["world"]["links"][0].pop("channel")
        with self.assertRaisesRegex(ValueError, "link"):
            shared.seal(p)

    def test_failed_driver_cannot_leave_link_passing(self):
        from unittest.mock import patch

        p = shared.load(ROOT / "examples/rc-radio.json")
        with patch.dict(os.environ, FLUXBENCH_NGSPICE="/missing/solver"):
            report = shared.run(p)
        self.assertEqual(report["status"], "not checked")
        self.assertIn("Missing driving voltage", str(report))
        self.assertFalse(any(o["time_ns"] > 1000000 for o in report["results"]))
