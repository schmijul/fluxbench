"""Execute supported portions of lossless shared project imports."""

from __future__ import annotations

from . import run_circuit, run_rf_power_project
from .studio import _request

WIRED = {"dcSource", "resistor", "capacitor"}
ERRORS = (
    ValueError,
    TypeError,
    KeyError,
    AttributeError,
    RuntimeError,
    ImportError,
    OSError,
    OverflowError,
    IndexError,
)


def _electronics(data, row):
    lab = data.get("lab", data)
    parts = lab["parts"]
    missing = row["unsupported"]
    for part in parts:
        if part.get("type") not in WIRED:
            missing.append(f"{part.get('id')} ({part.get('type')}, excluded from wired DC)")
    if any(p.get("type") in WIRED for p in parts):
        try:
            netlist = _request("workbench-netlist", config=lab)
            volts = run_circuit(dict(mode="op", parts=netlist["parts"]), ngspice=True)["voltages"]
            row.update(
                voltages=volts, endpointNets=netlist["endpointNets"], observable="node_voltages"
            )
        except ERRORS as exc:
            missing.append(f"Workbench operating point: {exc}")
    config = data.get("modules", {}).get("circuit")
    if "circuit" in data.get("modules", {}) and not isinstance(config, dict):
        missing.append("Invalid Studio circuit configuration")
    if isinstance(config, dict):
        mode = config.get("mode", "op")
        try:
            solution = run_circuit(config, ngspice=True)
        except ERRORS as exc:
            missing.append(f"Studio circuit {mode}: {exc}")
            if mode == "op":
                return
            try:
                solution = run_circuit(dict(config, mode="op"), ngspice=True)
                mode = "op"
            except ERRORS as err:
                missing.append(f"Studio operating point: {err}")
                return
        row.update(analysis=mode, studio=solution, probe=config.get("probe"))
        if "voltages" in solution:
            row["value"] = solution["voltages"].get(row["probe"])
            row["observable"] = "node_voltages"
        elif "points" in solution:
            row.update(observable=mode, unit=solution["unit"], value=solution["points"][-1][1])
            if solution["axis"] == "s":
                row["time_ns"] = round(solution["points"][-1][0] * 1e9)


def _world(data, row):
    import numpy as np
    from .world import World

    if len(data["radios"]) > 32 or len(data["links"]) > 64:
        raise ValueError("RF World exceeds project link budget")
    world = World.from_dict(data, trace_samples=0)
    inactive = set(data["radios"]) - {link[end] for link in data["links"] for end in ("tx", "rx")}
    row["unsupported"].extend(f"Unconnected radio {name}" for name in sorted(inactive))
    # World.save stores configuration only. Exercise each path using the
    # same documented probe rather than reporting a fictitious recording.
    for name in sorted({link["tx"] for link in data["links"]}):
        world[name].send(np.ones(1024))
    powers = {}
    for name in sorted({link["rx"] for link in data["links"]}):
        powers[name] = float(np.mean(np.abs(world[name].receive(1024)) ** 2))
    if not powers:
        raise ValueError("No connected receiver")
    row.update(
        receivers=powers,
        probe="1024 unit samples per TX, first 1024 samples per RX",
        value=next(iter(powers.values())) if len(powers) == 1 else None,
    )


def _air_paths(lab, row):
    """Reuse the Workbench directional pattern and feed budget at each air input."""
    import numpy as np
    from . import World, channels

    budget = run_rf_power_project(lab)
    paths = {}
    row["unsupported"].extend(budget["warnings"])
    for name, p in budget["rfAirPaths"].items():
        if "error" in p:
            row["unsupported"].append(f"{name}: {p['error']}")
            continue
        model = channels.FreeSpace(
            p["distanceM"], p["frequencyHz"], tx_gain_db=p["txGainDbi"], rx_gain_db=p["rxGainDbi"]
        )
        world = World(trace_samples=0)
        tx, rx = (world.add_radio(sample_rate=1e6, frequency=p["frequencyHz"]) for _ in range(2))
        world.connect(tx, rx, model)
        lead = model.tail_samples(rx.rate)
        if lead > 100000:
            row["unsupported"].append(f"{name}: propagation delay exceeds probe budget")
            continue
        tx.send(np.full(lead + 1024, 10 ** (p["inputDbm"] / 20)))
        paths[name] = float(np.mean(abs(rx.receive(lead + 1024)[lead:]) ** 2))
    if paths:
        row.update(
            air_paths_mW=paths,
            observable="air_output_power",
            value=next(iter(paths.values())) if len(paths) == 1 else None,
            probe="Steady carrier after TX feed and antenna gains, before RX feed",
        )
    else:
        row["unsupported"].append("No connected free-space path")


def run_import(doc, report):
    from .shared import _observation

    data = doc["legacy"]["data"]
    lab = data.get("lab", data)
    for name, model in sorted(doc["domains"].items()):
        row = _observation(name, model, 0)
        report["results"].append(row)
        missing = row["unsupported"] = []
        try:
            if name == "electronics":
                _electronics(data, row)
            elif name == "radio" and data["format"].startswith("fluxbench.world."):
                _world(data, row)
            elif name == "radio":
                missing.extend(s for s in model["sections"] if s.startswith("modules/"))
                if any(p.get("type") == "rfAirPath" for p in lab["parts"]):
                    _air_paths(lab, row)
                else:
                    missing.extend(p["id"] for p in lab["parts"] if p.get("type") == "usrp")
            elif name == "firmware":
                missing.extend("script " + key for key in lab.get("scripts", {}))
                if lab.get("code"):
                    missing.append("code")
            else:
                missing.extend(model["sections"])
        except ERRORS as exc:
            missing.append(f"{name}: {exc}")
        if name == "electronics":
            missing.extend(
                x for x in model["sections"] if x.startswith("modules/") and x != "modules/circuit"
            )
        if any(key in row for key in ("voltages", "studio", "receivers", "air_paths_mW")):
            row.update(
                status="not checked",
                engine="RF World" if name == "radio" else "ngspice",
                reason="Simulated without an imported acceptance threshold",
            )
        else:
            if not missing:
                missing.extend(model["sections"])
            row["reason"] = "Unsupported inputs: " + ", ".join(missing)
    report["status"] = (
        "unsupported" if any(r["unsupported"] for r in report["results"]) else "not checked"
    )
    return report
