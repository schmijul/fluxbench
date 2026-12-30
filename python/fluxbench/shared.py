"""Data-only shared projects, deterministic scheduling and evidence reports."""

from __future__ import annotations

from copy import deepcopy
import hashlib
import json
from pathlib import Path
import subprocess

from .engines import ENGINES, MODEL_FIELDS, OPTIONAL_FIELDS, engine

FORMAT = "fluxbench.shared.v4"
V3 = "fluxbench.shared.v3"
V2 = "fluxbench.shared.v2"
V1 = "fluxbench.shared.v1"
ACTIONS = ("convert", "inspect", "run")
UNITS = {
    "electronics": {"voltage": "V", "resistance": "ohm", "load": "A"},
    "radio": {"rate": "Hz", "frequency": "Hz", "amplitude": "sqrt(mW)"},
    "firmware": {"watchdog": "ms"},
    "robotics": {"track": "m", "payload": "kg", "wheel_radius": "m"},
}
OUTPUT = {
    "electronics": ("bus_voltage", "V"),
    "radio": ("received_power", "mW"),
    "firmware": ("watchdog_stop", "bool"),
    "robotics": ("speed", "m/s"),
}
LEGACY = {
    "fluxbench": (1,),
    "fluxbench-studio": (1, 2),
    "fluxbench-robot-design-v1": (None,),
    **{f"fluxbench.world.v{i}": (None,) for i in range(1, 5)},
}


def encode(doc):
    return json.dumps(doc, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(doc):
    return hashlib.sha256(encode(doc).encode()).hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def quantity(q, unit):
    require(
        isinstance(q, dict) and set(q) == {"value", "unit"} and q["unit"] == unit,
        f"Expected quantity in unit {unit}",
    )
    value = q["value"]
    require(type(value) in (float, int) and -1e12 <= value <= 1e12, "Invalid quantity")
    return value


def _adapter(domain, model):
    # Existing v1 descriptive models must stay inert after an optional adapter
    # for the same domain has been installed.
    if domain in ("firmware", "robotics") and model.get("version") == 1:
        return None
    return ENGINES.get(domain)


def _plugin(domain, model):
    return _adapter(domain, model) if domain not in ("electronics", "radio") else None


def validate_model(domain, model):
    require((domain in UNITS or domain in ENGINES) and isinstance(model, dict), "Unknown domain")
    keys = set(MODEL_FIELDS)
    from .project_models import circuit_inputs, radio_inputs

    plugin = _plugin(domain, model)
    units = plugin.parameter_units if plugin else UNITS[domain]
    expanded = model.get("version") == 2
    if plugin:
        keys.update(plugin.extra_fields)
    elif expanded:
        if domain == "electronics" and "circuit" in model:
            keys.add("circuit")
            circuit_inputs(model["circuit"])
            units = {"load": "A"} if "load" in model["circuit"] else {}
        elif domain == "radio" and {"world", "receiver", "stimuli"} <= model.keys():
            keys.update(("world", "receiver", "stimuli"))
            radio_inputs(model)
            units = {"amplitude": "FS"}
        else:
            raise ValueError("Expected circuit or RF World")
    require(keys <= model.keys() <= keys | OPTIONAL_FIELDS, "Invalid model fields")
    require(
        model["sha256"] == digest({k: v for k, v in model.items() if k != "sha256"}),
        "Model digest mismatch",
    )
    versions = (plugin.version,) if plugin else (1, 2)
    require(
        type(model["version"]) is int and model["version"] in versions, "Unsupported model version"
    )
    require(
        isinstance(model["source"], str)
        and model["source"].strip()
        and len(model["source"]) <= 256,
        "Expected source of 1 to 256 characters",
    )
    require(type(model["step_ns"]) is int and model["step_ns"] > 0, "Invalid step")
    parts = model.get("components", {})
    require(
        isinstance(parts, dict) and all(k and isinstance(v, str) and v for k, v in parts.items()),
        "Expected named components",
    )
    params = model["parameters"]
    require(
        isinstance(params, dict)
        and units.keys()
        <= params.keys()
        <= units.keys() | ({"snr"} if domain == "radio" and not expanded else set()),
        "Unexpected parameters",
    )
    for key, q in params.items():
        value = quantity(q, units.get(key, "dB"))
        if plugin:
            if key in plugin.input_ports:
                require(plugin.accepts(key, value), "Invalid initial input")
        elif key == "snr":
            require(-40 <= value <= 100, "Invalid SNR")
        elif key == "rate":
            require(type(value) is int and value > 0, "Invalid sample rate")
        elif key in ("load", "amplitude", "payload"):
            require(0 <= value <= 10000, "Invalid level")
        else:
            require(value > 0, "Expected positive parameter")
    if plugin:
        plugin.validate(model)
    if "minimum" in model:
        quantity(model["minimum"], _output(domain, model)[1])


def seal(project):
    """Explicitly re-hash edited model data. Loading never repairs a stale digest."""
    doc = deepcopy(project)
    for model in doc["domains"].values():
        model.pop("sha256", None)
        model["sha256"] = digest(model)
    return load(doc)


def _migrate(data):
    """Index preserved domain inputs without inventing simulator settings."""
    kind = data["format"]
    version = data.get("version")
    require(
        version in LEGACY[kind] and (version is None or type(version) is int),
        "Unsupported legacy version",
    )
    sections = {}
    if kind.startswith("fluxbench.world."):
        require(
            isinstance(data.get("radios"), dict) and isinstance(data.get("links"), list),
            "Invalid RF World",
        )
        sections["radio"] = ["radios", "links"]
    elif kind == "fluxbench-robot-design-v1":
        require(isinstance(data.get("parts"), list), "Invalid robot")
        sections["robotics"] = ["parts"]
    else:
        studio = kind == "fluxbench-studio"
        lab = data.get("lab") if studio else data
        prefix = "lab/" if studio else ""
        require(
            isinstance(lab, dict)
            and isinstance(lab.get("parts"), list)
            and isinstance(lab.get("wires"), list)
            and all(isinstance(part, dict) for part in lab["parts"]),
            "Invalid Workbench layout",
        )
        sections["electronics"] = [prefix + "parts", prefix + "wires"]
        for field in ("scripts", "code"):
            if lab.get(field):
                sections.setdefault("firmware", []).append(prefix + field)
        if any(part.get("type") in ("usrp", "rfAirPath") for part in lab["parts"]):
            sections["radio"] = [prefix + "parts", prefix + "wires"]
        if studio:
            require(isinstance(data.get("modules"), dict), "Invalid Studio modules")
            for module in sorted(data["modules"]):
                domain = "electronics" if module in ("circuit", "network", "physics") else "radio"
                sections.setdefault(domain, []).append("modules/" + module)
    sha = digest(data)
    models = {
        d: dict(source=kind, version=version or int(kind[-1]), sha256=sha, sections=paths)
        for d, paths in sections.items()
    }
    return dict(
        format=FORMAT,
        name=data.get("name") or kind,
        seed=data.get("seed", 0),
        duration_ns=0,
        domains=models,
        connections=[],
        events=[],
        legacy=dict(source=kind, sha256=sha, data=data),
    )


def original(project):
    return deepcopy(load(project)["legacy"]["data"])


def _unique(items):
    result = dict(items)
    require(len(items) == len(result), "Duplicate JSON key")
    return result


def parse(text):
    doc = json.loads(text, object_pairs_hook=_unique)
    require(isinstance(doc, dict), "Expected a JSON object")
    return load(doc)


def _endpoint(domains, endpoint):
    require(isinstance(endpoint, str) and endpoint.count(".") == 1, "Expected domain.port")
    name, port = endpoint.split(".")
    require(name in domains and _adapter(name, domains[name]), "Unsupported signal endpoint")
    return name, port


def load(source):
    if isinstance(source, dict):
        doc = deepcopy(source)
    else:
        path = Path(source)
        require(
            path.suffix.lower() != ".fmu",
            "FMI native execution unsupported. See shared-core-design.md",
        )
        require(path.stat().st_size <= 16_000_000, "Project exceeds size limit")
        return parse(path.read_text(encoding="utf-8"))
    require(isinstance(doc, dict) and isinstance(doc.get("format"), str), "Missing project format")
    encode(doc)
    kind = doc["format"]
    if kind in LEGACY:
        return _migrate(doc)
    require(kind in (V1, V2, V3, FORMAT), "Unsupported project format")
    if "legacy" in doc:
        require(
            isinstance(doc["legacy"], dict) and isinstance(doc["legacy"].get("data"), dict),
            "Invalid legacy envelope",
        )
        data = doc["legacy"]["data"]
        require(
            isinstance(data.get("format"), str)
            and data["format"] in LEGACY
            and encode(doc) == encode(dict(_migrate(data), format=kind)),
            "Legacy digest or envelope mismatch",
        )
        return doc
    require(
        set(doc) == {"format", "name", "seed", "duration_ns", "domains", "events", "connections"},
        "Invalid project fields",
    )
    require(isinstance(doc["name"], str) and doc["name"].strip(), "Missing project name")
    duration = doc["duration_ns"]
    require(type(duration) is int and 0 < duration <= 10**12, "Invalid duration")
    require(type(doc["seed"]) is int and 0 <= doc["seed"] < 2**53, "Invalid seed")
    domains = doc["domains"]
    require(isinstance(domains, dict) and domains, "Missing domains")
    require(isinstance(doc["connections"], list), "Expected connections")
    coupled = kind in (V3, FORMAT) and any(isinstance(c, dict) for c in doc["connections"])
    budget = 25000 if _bus(doc) else 5000
    ids = set()
    for name, model in domains.items():
        validate_model(name, model)
        require(kind != V1 or model["version"] == 1, "New model requires shared v2")
        require(kind in (V3, FORMAT) or not _plugin(name, model), "Registered model requires shared v3")
        if coupled:
            require(duration <= budget * model["step_ns"], "Step budget exceeded")
        else:
            require(duration // model["step_ns"] <= 1000, "Step budget exceeded")
        ids.update(name + "." + part for part in model.get("components", {}))
        if name == "radio" and "world" in model:
            for settings in model["world"]["radios"].values():
                rate = settings.get("sample_rate", 1e6)
                require(
                    type(rate) in (float, int) and 0 < duration * rate <= 2_000_000 * 10**9,
                    "RF budget exceeded",
                )
        elif name == "radio":
            require(
                duration * model["parameters"]["rate"]["value"] <= 2_000_000 * 10**9,
                "RF budget exceeded",
            )
    driven = set()
    for edge in doc["connections"]:
        if isinstance(edge, dict):
            require(kind != V1 and set(edge) == {"from", "to", "gain"}, "Invalid signal connection")
            src, observable = _endpoint(domains, edge["from"])
            dst, port = _endpoint(domains, edge["to"])
            output, unit = _output(src, domains[src])
            require(
                observable == output
                and port in ENGINES[dst].input_ports
                and port in domains[dst]["parameters"],
                "Unsupported signal connection",
            )
            require(edge["to"] not in driven, "Multiple signal drivers")
            driven.add(edge["to"])
            quantity(edge["gain"], domains[dst]["parameters"][port]["unit"] + "/" + unit)
            continue
        require(
            isinstance(edge, list) and len(edge) == 2 and all(x in ids for x in edge),
            "Unknown component connection",
        )
    require(isinstance(doc["events"], list) and len(doc["events"]) <= 64, "Invalid events")
    for e in doc["events"]:
        require(
            isinstance(e, dict) and set(e) == {"at_ns", "domain", "port", "input"}, "Invalid event"
        )
        d = e["domain"]
        require(
            d in domains and _adapter(d, domains[d]) and e["port"] in ENGINES[d].input_ports,
            "Unsupported event",
        )
        require(
            e["port"] in domains[d]["parameters"] and d + "." + e["port"] not in driven,
            "Missing or driven input",
        )
        require(type(e["at_ns"]) is int and 0 <= e["at_ns"] < duration, "Invalid event time")
        require(
            ENGINES[d].accepts(
                e["port"], quantity(e["input"], domains[d]["parameters"][e["port"]]["unit"])
            ),
            "Invalid event value",
        )
    return doc


def _bus(doc):
    from .engine_firmware import BUS_EDGES, BUS_GROUP

    if doc["format"] == FORMAT and BUS_GROUP <= doc["domains"].keys():
        wired = {(c.get("from", "").split(".")[0], c.get("to"))
                 for c in doc["connections"] if isinstance(c, dict)
                 and isinstance(c.get("from"), str) and isinstance(c.get("to"), str)}
        if all((src, dst + "." + port) in wired for src, dst, port in BUS_EDGES):
            return BUS_GROUP
    return frozenset()


def _connections(doc):
    return [
        (edge["from"].split(".")[0], *edge["to"].split("."), edge["gain"]["value"])
        for edge in doc["connections"]
        if isinstance(edge, dict)
    ]


def _timeline(doc):
    # The right endpoint belongs to the preceding input interval.
    end = doc["duration_ns"]
    clock = {}
    for domain, model in doc["domains"].items():
        if _adapter(domain, model):
            for t in range(0, end, model["step_ns"]):
                clock.setdefault(t, set()).add(domain)
        clock.setdefault(end, set()).add(domain)
    for event in doc["events"]:
        clock.setdefault(event["at_ns"], set()).add(event["domain"])
    # End the old interval on every downstream engine before publishing
    # any new values. The visited set also bounds cyclic networks.
    downstream = {}
    for src, dst, _, _ in _connections(doc):
        downstream.setdefault(src, set()).add(dst)
    for due in clock.values():
        pending = list(due)
        while pending:
            for dst in downstream.get(pending.pop(), ()):
                if dst not in due:
                    due.add(dst)
                    pending.append(dst)
    for tick in sorted(clock):
        yield tick, sorted(clock[tick])


def _output(name, model):
    plugin = _plugin(name, model)
    # Only native models have the mandatory parameter envelope. All extra
    # fields (including "sections") belong to the registered adapter.
    if plugin and "parameters" in model:
        return plugin.output
    if name == "radio" and (
        "world" in model or ("sections" in model and model["source"].startswith("fluxbench.world."))
    ):
        return "receiver_iq_power", "FS^2"
    return OUTPUT[name]


def _observation(name, model, tick, adapter=None):
    """Use one evidence envelope even when an engine cannot run."""
    key, unit = _output(name, model)
    return dict(
        domain=name,
        time_ns=tick,
        observable=key,
        unit=unit,
        engine=adapter,
        value=None,
        uncertainty=None,
        trust="V0",
        simulated=True,
        source=model["source"],
        sha256=model["sha256"],
        status="unsupported",
    )


def run(project):
    doc = load(project)
    results = []
    report = dict(
        format=doc["format"].replace(".shared.", ".results."),
        project_sha256=digest(doc),
        seed=doc["seed"],
        results=results,
        simulated=True,
    )
    if "legacy" in doc:
        report["format"] = "fluxbench.results.v2"
        from .project_imports import run_import

        return run_import(doc, report)
    engines = {}
    errors = set()
    for name, model in doc["domains"].items():
        adapter = _adapter(name, model)
        if adapter:
            try:
                instance = engine(name, project_format=doc["format"])
                instance.load(model)
                instance.seed(doc["seed"])
            except (
                ImportError,
                ValueError,
                KeyError,
                TypeError,
                ArithmeticError,
                IndexError,
                OSError,
                RuntimeError,
            ) as exc:
                obs = _observation(name, model, 0, adapter.name)
                obs.update(status="not checked", reason=str(exc))
                results.append(obs)
                errors.add(name)
            else:
                engines[name] = instance
    connections = _connections(doc)
    group = _bus(doc)
    for tick, due in _timeline(doc):
        if tick and group.intersection(due) and not errors.intersection(group):
            from .engine_firmware import solve_bus
            try:
                solved = solve_bus(engines, tick, connections)
            except (RuntimeError, ValueError, TypeError, OSError, ArithmeticError,
                    subprocess.SubprocessError) as exc:
                for name in sorted(group):
                    obs = _observation(name, doc["domains"][name], tick, engines[name].name)
                    obs.update(status="not checked", reason=str(exc))
                    results.append(obs)
                errors.update(group)
        values = {}
        for name in due:
            if not tick or name in errors:
                continue
            model = doc["domains"][name]
            obs = _observation(name, model, tick, engines[name].name if name in engines else None)
            results.append(obs)
            if name not in engines:
                obs["reason"] = "Description only. No execution adapter"
                continue
            try:
                obs["value"] = solved[name] if name in group else engines[name].step(tick)
                values[name] = obs["value"]
                if name == "electronics" and "circuit" in model:
                    obs["probe"] = model["circuit"]["probe"]
            except (
                RuntimeError,
                ValueError,
                TypeError,
                OSError,
                ArithmeticError,
                subprocess.SubprocessError,
            ) as exc:
                errors.add(name)
                obs.update(status="not checked", reason=str(exc))
                continue
            if "minimum" in model:
                obs["minimum"] = model["minimum"]["value"]
                obs["status"] = "passed" if obs["value"] >= obs["minimum"] else "failed"
            else:
                obs.update(status="not checked", reason="No minimum specified")
        # Hold inputs between ticks outside the solved electrical group.
        if tick == doc["duration_ns"]:
            continue
        updates = [
            (dst, port, values[src] * gain)
            for src, dst, port, gain in connections
            if src in values and dst not in errors
        ]
        updates.extend(
            (e["domain"], e["port"], e["input"]["value"])
            for e in doc["events"]
            if e["at_ns"] == tick and e["domain"] not in errors
        )

        def fail(name, reason):
            errors.add(name)
            obs = _observation(name, doc["domains"][name], tick, ENGINES[name].name)
            obs.update(status="not checked", reason=reason)
            results.append(obs)

        for dst, port, value in updates:
            try:
                engines[dst].apply(port, value)
            except (RuntimeError, ValueError, TypeError, ArithmeticError) as exc:
                fail(dst, str(exc))
        # Never leave a downstream engine running on stale inputs after a
        # source fails, including at initialization or in a feedback loop.
        if errors:
            pending = list(errors)
            while pending:
                failed = pending.pop()
                for src, dst, port, _ in connections:
                    if src == failed and dst not in errors:
                        fail(
                            dst,
                            (
                                "Missing driving voltage"
                                if src == "electronics"
                                else f"Missing output from {src} for {dst}.{port}"
                            ),
                        )
                        pending.append(dst)
    statuses = {r["status"] for r in results}
    report["status"] = next(
        s for s in ("failed", "not checked", "unsupported", "passed") if s in statuses
    )
    return report


def execute(action, project):
    doc = load(project)
    if action == "convert":
        return doc
    if action == "inspect":
        capabilities = {}
        for name, model in doc["domains"].items():
            capabilities[name] = []
            if not _adapter(name, model):
                continue
            if "legacy" in doc:
                # Archived configurations are batch inputs, not editable live states.
                data = doc["legacy"]["data"]
                parts = data.get("lab", data).get("parts", [])
                if name == "electronics" and (
                    "circuit" in data.get("modules", {})
                    or any(p.get("type") in ("dcSource", "resistor", "capacitor") for p in parts)
                ):
                    capabilities[name] = ["ngspice analysis"]
                elif name == "radio" and (
                    data["format"].startswith("fluxbench.world.")
                    or any(p.get("type") == "rfAirPath" for p in parts)
                ):
                    capabilities[name] = ["RF World probe"]
            else:
                writable = set(ENGINES[name].input_ports).intersection(model["parameters"])
                capabilities[name] = [
                    op for op in ENGINES[name].capabilities() if op != "apply" or writable
                ]
        return dict(
            name=doc["name"], sha256=digest(doc), legacy="legacy" in doc, capabilities=capabilities
        )
    if action == "run":
        return run(doc)
    raise ValueError("Unknown shared project operation")
