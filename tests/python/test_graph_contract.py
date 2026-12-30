"""Simulated shared project tests using absolute power and independent algebra."""

import math
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import numpy as np
from fluxbench import channels, engines, shared


def q(value, unit):
    return dict(value=value, unit=unit)


def fade(radio, unit, fmt=shared.FORMAT):
    return shared.seal(
        dict(
            format=fmt,
            domains={"radio": radio},
            seed=71,
            name="two levels",
            duration_ns=800_000_000,
            connections=[],
            events=[dict(at_ns=400_000_000, domain="radio", port="amplitude", input=q(0.1, unit))],
        )
    )


def stored(channel):
    return dict(
        version=2,
        source="simulated",
        step_ns=400_000_000,
        parameters=dict(amplitude=q(1, "FS")),
        stimuli=dict(tx=[[1, 0]]),
        receiver="rx",
        world=dict(
            format="fluxbench.world.v4",
            seed=71,
            radios={n: dict(sample_rate=1_000_000, frequency=915e6) for n in ("rx", "tx")},
            links=[dict(tx="tx", rx="rx", channel=channel.to_dict())],
        ),
    )


class SharedNoise(unittest.TestCase):
    def test_carrier_is_referenced_to_nominal_power(self):
        radio = dict(
            version=1,
            source="simulated",
            step_ns=400_000_000,
            parameters=dict(
                amplitude=q(1, "sqrt(mW)"),
                snr=q(10, "dB"),
                rate=q(1_000_000, "Hz"),
                frequency=q(915e6, "Hz"),
            ),
        )
        for fmt, target in (
            ("fluxbench.shared.v1", 10),
            ("fluxbench.shared.v2", 10),
            (shared.FORMAT, -10),
        ):
            with self.subTest(format=fmt):
                report = shared.run(fade(radio, "sqrt(mW)", fmt))
                for row, s, t in zip(report["results"], (1, 0.01), (10, target), strict=True):
                    self.assertAlmostEqual(10 * math.log10(s / (row["value"] - s)), t, delta=0.1)

    def test_world_noise_floor_across_amplitude_events(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            with self.subTest(channel=kind.__name__):
                # Explicit received power is the nominal channel gain for a unit TX.
                # Check the same seed against the stored power override.
                kw = {} if kind is channels.AWGN else dict(path_loss_db=10)
                gain = 10 ** (-kw.get("path_loss_db", 0) / 10)
                p = fade(stored(kind(snr_db=10, **kw)), "FS")
                a = shared.engine("radio", project_format=p["format"])
                a.load(p["domains"]["radio"])
                ref = kind(signal_power=gain, snr_db=10, **kw)
                ref_p = fade(stored(ref), "FS", "fluxbench.shared.v2")
                actual = shared.run(p)
                explicit = shared.run(ref_p)
                self.assertEqual(
                    [x["value"] for x in actual["results"]],
                    [x["value"] for x in explicit["results"]],
                )
                for i, amplitude in enumerate([1, 0.1], 1):
                    a.apply("amplitude", amplitude)
                    a.step(i * 400_000_000)
                    # Flat, zero-Doppler, constant input. Removing the sample
                    # mean gives an unbiased estimate of additive variance.
                    snr = 10 * math.log10(amplitude**2 * gain / np.var(a.samples[64:], ddof=1))
                    self.assertAlmostEqual(snr, 10 if i == 1 else -10, delta=0.1)

    def test_idle_residue_requires_explicit_signal_power(self):
        for kind in (channels.AWGN, channels.Rayleigh, channels.Rician):
            for residue in (1e-9, 1e-3):
                with self.subTest(kind=kind.__name__, residue=residue):
                    radio = stored(kind(snr_db=3))
                    radio["stimuli"]["tx"] = [[1, 0]] * 256 + [[residue, 0]] * 768
                    radio["minimum"] = q(0, "FS^2")
                    p = fade(radio, "FS")
                    report = shared.run(p)
                    self.assertEqual(report["status"], "not checked")
                    self.assertIn("signal_power", report["results"][0]["reason"])
                    radio["world"]["links"][0]["channel"]["signal_power"] = 1
                    self.assertEqual(shared.run(fade(radio, "FS"))["status"], "passed")

    def test_independent_explicit_reference(self):
        p = fade(stored(channels.AWGN(snr_db=10, signal_power=0.05)), "FS")
        self.assertAlmostEqual(shared.run(p)["results"][-1]["value"], 0.015, delta=0.00015)


class Contract(unittest.TestCase):
    def setUp(self):
        registries = patch.dict(engines.ENGINES)
        registries.start()
        self.addCleanup(registries.stop)

    def project(self):
        @engines.register_engine
        class Generator(engines.Engine):
            domain, name = "generator", "Linear test source"
            parameter_units = {"bias": "V"}
            input_ports = ("bias",)
            output = ("potential", "V")

            def _advance(self, until_ns):
                return until_ns + self.params["bias"]

        @engines.register_engine
        class Sink(engines.Engine):
            domain, name = "sink", "Test load"
            parameter_units = {"drive": "A", "offset": "A"}
            input_ports = ("drive", "offset")
            output = ("current", "A")

            def _advance(self, until_ns):
                return self.params["drive"] + self.params["offset"]

        @engines.register_engine
        class Meter(Sink):
            domain, name = "meter", "Test monitor"

        def model(step, **params):
            return dict(version=1, source="simulated", step_ns=step, parameters=params)

        return dict(
            format=shared.FORMAT,
            name="linear",
            seed=2,
            duration_ns=8,
            domains=dict(
                generator=model(3, bias=q(1, "V")),
                sink=model(5, drive=q(0, "A"), offset=q(1, "A")),
                meter=model(8, drive=q(0, "A"), offset=q(0, "A")),
            ),
            events=[dict(at_ns=2, domain="generator", port="bias", input=q(-1, "V"))],
            connections=[
                {"from": "generator.potential", "to": "sink.drive", "gain": q(2, "A/V")},
                {"from": "sink.current", "to": "meter.drive", "gain": q(1, "A/A")},
                {"from": "generator.potential", "to": "meter.offset", "gain": q(-1, "A/V")},
            ],
        )

    def test_external_registry_fan_out_and_chain(self):
        project = shared.seal(self.project())
        report = shared.run(project)
        self.assertEqual(shared.encode(report), shared.encode(shared.run(project)))
        self.assertEqual(
            shared.execute("inspect", project)["capabilities"]["meter"],
            engines.Engine.capabilities(),
        )
        self.assertEqual(
            [(r["time_ns"], r["value"]) for r in report["results"] if r["domain"] == "meter"],
            [(2, 0), (3, -2), (5, 5), (6, 3), (8, 0)],
        )
        self.assertEqual(report["status"], "not checked")
        with self.assertRaises(ValueError):
            engines.register_engine(engines.ENGINES["meter"])

    def test_feedback_and_inert_legacy_models(self):
        p = self.project()
        p["events"] = []
        p["connections"].append(
            {"from": "sink.current", "to": "generator.bias", "gain": q(1, "V/A")}
        )
        report = shared.run(shared.seal(p))
        # tick 3 gives generator 4, sink 1. At tick 5 feedback changes
        # generator to 5+1, and sink observes 2*4+1. Tick 6 sees 6+9.
        self.assertEqual(
            [row["value"] for row in report["results"] if row["domain"] == "generator"],
            [4, 6, 15, 21],
        )

        # setUp restores the built-in adapter after the isolated test.
        engines.ENGINES.pop("firmware", None)
        @engines.register_engine
        class Firmware(engines.Engine):
            domain, name = "firmware", "Local stand-in"
            version = 2
            parameter_units = {}
            output = ("ok", "bool")

            def _advance(self, until_ns):
                return 1

        legacy = shared.load(ROOT / "examples/fluxbot-one.json")
        with self.assertRaises(ValueError):
            shared.engine("firmware").load(legacy["domains"]["firmware"])
        self.assertEqual(shared.execute("inspect", legacy)["capabilities"]["firmware"], [])
        self.assertTrue(
            all(
                r["status"] == "unsupported"
                for r in shared.run(legacy)["results"]
                if r["domain"] == "firmware"
            )
        )

    def test_plugin_configuration_fields_are_opaque(self):
        @engines.register_engine
        class Gain(engines.Engine):
            domain, name = "gain", "amplifier"
            input_ports = ("vin",)
            parameter_units = {"vin": "V"}
            output = ("vout", "V")

            def _advance(self, t):
                return self.params["vin"] * 2

        def model(vin, **kwargs):
            return dict(
                version=1,
                source="simulated",
                step_ns=1,
                parameters={"vin": q(vin, "V")},
                minimum=q(1, "V"),
                **kwargs,
            )

        for field in ("sections", "world", "circuit", "legacy", "receiver", "stimuli"):
            with self.subTest(field=field), patch.dict(engines.ENGINES):

                @engines.register_engine
                class Filter(Gain):
                    domain = "filterbank"
                    extra_fields = (field,)

                    def _advance(self, t):
                        return self.params["vin"] * math.prod(self.model[field])

                source = model(2, **{field: [0.25, 3]})
                p = shared.seal(
                    dict(
                        format=shared.FORMAT,
                        name="Filter",
                        seed=0,
                        duration_ns=3,
                        domains=dict(filterbank=source, gain=model(8)),
                        events=[],
                        connections=[
                            {"from": "filterbank.vout", "to": "gain.vin", "gain": q(1, "V/V")}
                        ],
                    )
                )
                report = shared.run(p)
                self.assertEqual(report["status"], "passed")
                for name, expected in [("filterbank", [1.5] * 3), ("gain", [16, 3, 3])]:
                    rows = [r for r in report["results"] if r["domain"] == name]
                    self.assertEqual([r["value"] for r in rows], expected)
                    self.assertTrue(
                        all(r["unit"] == "V" and r["observable"] == "vout" for r in rows)
                    )

    def test_extra_fields_cannot_redefine_envelope(self):
        for field in (
            "version",
            "source",
            "parameters",
            "step_ns",
            "sha256",
            "minimum",
            "components",
        ):
            with self.subTest(field=field), patch.dict(engines.ENGINES), self.assertRaises(
                ValueError
            ):

                @engines.register_engine
                class Invalid(engines.Engine):
                    domain, name = "collide", "bad"
                    extra_fields = (field,)
                    parameter_units = {}
                    output = ("out", "V")

                    def _advance(self, t):
                        return 0

    def test_scalar_output_normalization_and_faults(self):
        @engines.register_engine
        class Meter(engines.Engine):
            domain, name = "meter", "sensor"
            parameter_units = {"bias": "V"}
            output = ("rms", "V")

            def _advance(self, t):
                return compute(self.params["bias"])

        @engines.register_engine
        class Pump(engines.Engine):
            domain, name = "pump", "water pump"
            parameter_units = {"speed": "rpm"}
            input_ports = ("speed",)
            output = ("flow", "L/s")

            def _advance(self, t):
                return self.params["speed"] / 60

        def model(params, unit):
            return dict(
                version=1, source="sim", step_ns=200000000, parameters=params, minimum=q(1, unit)
            )

        edge = {"from": "meter.rms", "to": "pump.speed", "gain": q(30, "rpm/V")}
        p = shared.seal(
            dict(
                format=shared.FORMAT,
                name="test",
                duration_ns=600000000,
                seed=192,
                domains=dict(
                    meter=model(dict(bias=q(-4.0, "V")), "V"),
                    pump=model(dict(speed=q(60, "rpm")), "L/s"),
                ),
                connections=[edge],
                events=[],
            )
        )
        for compute in (
            abs,
            np.abs,
            lambda v: np.float32(abs(v)),
            lambda v: np.int64(abs(v)),
            lambda v: np.uint64(abs(v)),
        ):
            with self.subTest(compute=compute):
                report = shared.run(p)
                self.assertEqual(report["status"], "passed")
                self.assertEqual(
                    [x["value"] for x in report["results"] if x["domain"] == "pump"], [1, 2, 2]
                )
                self.assertTrue(all(type(x["value"]) in (int, float) for x in report["results"]))
                shared.encode(report)
        for bad in (
            True,
            np.bool_(True),
            np.float32(np.nan),
            np.inf,
            1j,
            np.complex64(4 + 0j),
            [4],
            np.array([4]),
            "4",
            None,
        ):
            with self.subTest(bad=bad):
                compute = lambda v: bad
                report = shared.run(p)
                self.assertEqual(report["status"], "not checked")
                self.assertIsNone(report["results"][0]["value"])
                self.assertFalse(any(x["time_ns"] > 200000000 for x in report["results"]))
                shared.encode(report)

    def test_boolean_port(self):
        @engines.register_engine
        class Alarm(engines.Engine):
            domain, name = "alarm", "comparator"
            parameter_units = {"state": "bool"}
            input_ports = ("state",)
            output = ("on", "bool")

            def _advance(self, t):
                return np.bool_(not self.params["state"])

        m = dict(version=1, source="sim", step_ns=1, parameters={"state": q(0, "bool")})
        p = shared.seal(
            dict(
                format=shared.FORMAT,
                name="test",
                seed=0,
                duration_ns=3,
                events=[],
                domains=dict(alarm=m),
                connections=[{"from": "alarm.on", "to": "alarm.state", "gain": q(1, "bool/bool")}],
            )
        )
        result = shared.run(p)
        self.assertEqual([r["value"] for r in result["results"]], [1, 0, 1])
        self.assertTrue(all(type(r["value"]) is int for r in result["results"]))
        shared.encode(result)
        p["connections"][0]["gain"]["value"] = 2
        self.assertIn("Invalid event input", str(shared.run(p)))
        for invalid in (True, 2, 0.1):
            with self.assertRaises(ValueError):
                p["domains"]["alarm"]["parameters"]["state"]["value"] = invalid
                shared.seal(p)

    def test_invalid_units_and_drivers(self):
        project = self.project()
        for field, bad in (
            ("from", "generator.not_an_output"),
            ("to", "meter.drive"),
            ("gain", q(1, "V/A")),
            ("to", "sink.unknown"),
        ):
            with self.subTest(field=field), patch.dict(project["connections"][0], {field: bad}):
                with self.assertRaises(ValueError):
                    shared.seal(project)
        project["domains"]["meter"]["parameters"]["offset"]["unit"] = "mA"
        with self.assertRaises(ValueError):
            shared.seal(project)

    def test_scope(self):
        text = (ROOT / "docs/operation-gaps.md").read_text()
        self.assertIn("computation, import, export and checks", text)
        self.assertIn("out of scope", text)
