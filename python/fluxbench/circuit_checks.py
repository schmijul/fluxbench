"""Static connectivity and simulated DC stress checks. See docs/circuit_checks.md."""
import math
import os
import re
import shutil
import subprocess
import tempfile
from collections import defaultdict

from .project_models import check, circuit_inputs, deck, number, read_solution


LIMITS = {"voltage_v": "overvoltage", "current_a": "overcurrent", "power_w": "overpower"}


def from_kicad(project, bindings, ground):
    """Build a DC subcircuit from explicitly selected parts and physical pins."""
    check(ground in project["nets"], "Unknown reference net")
    check(ground == "0" or "0" not in project["nets"], "Ambiguous reference net")
    parts = []
    for key, (ref, a, b, value) in bindings.items():
        pins = project["components"][ref]["pins"]
        params = value if isinstance(value, dict) else {"value": value}
        check(not params.keys() & {"a", "b", "id"}, "Invalid model parameters")
        parts.append(dict(id=key, a=pins[a], b=pins[b], **params))
    for part in parts:
        for terminal in ("a", "b"):
            if part[terminal] == ground:
                part[terminal] = "0"
    return dict(mode="op", parts=parts,
                probe=next(n for p in parts for n in (p["a"], p["b"]) if n != "0"))


def _solve(model, nodes):
    # Reuse the validated numeric deck and its deterministic, generated device IDs.
    source, probes = deck(model, {"load": next(
        (p["value"] for p in model["parts"] if p["id"] == model.get("load")), None
    )}, {}, 0)
    extra = {key: f"v({key})" for key in nodes.values() if key != "0"}
    for i, part in enumerate(model["parts"]):
        kind = part["id"][0]
        if kind == "V":
            extra[f"i{i}"] = f"i(v{i})"
        elif kind == "D":
            extra[f"i{i}"] = f"@d{i}[id]"
    commands = "".join(f"let fb_{key} = {expr}\nprint fb_{key}\n"
                       for key, expr in extra.items())
    source = source.replace("\nquit\n", "\n" + commands + "quit\n")
    exe = shutil.which(os.environ.get("FLUXBENCH_NGSPICE", "ngspice"))
    if not exe:
        raise RuntimeError("Install ngspice or set FLUXBENCH_NGSPICE")
    with tempfile.TemporaryDirectory() as cwd:
        env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "LD_LIBRARY_PATH")
               if k in os.environ}
        env.update(HOME=cwd, LC_ALL="C")
        result = subprocess.run([os.path.abspath(exe), "-n", "-b"], input=source,
                                cwd=cwd, env=env, text=True, capture_output=True, timeout=10)
    if result.returncode or re.search(r"singular|failed|fatal|aborted|^error",
                                      result.stderr, re.I | re.M):
        raise RuntimeError("ngspice circuit solve failed")
    _, values = read_solution(result.stdout, {**probes, **extra}, 0)
    values["0"] = 0.
    volts = {name: values[key] for name, key in nodes.items()}
    stresses = {}
    for i, part in enumerate(model["parts"]):
        drop = volts[part["a"]] - volts[part["b"]]
        kind = part["id"][0]
        if kind == "R":
            amps = drop / part["value"]
        elif kind == "I":
            amps = part["value"]
        elif kind == "C":
            amps = 0.
        else:
            amps = values[f"i{i}"]
        stresses[part["id"]] = dict(voltage_v=abs(drop), current_a=abs(amps),
                                    power_w=max(0., drop * amps))
    return volts, stresses


def _reachable(parts):
    # Neither a capacitor nor an ideal current source fixes a DC potential.
    graph = defaultdict(set)
    for p in parts:
        if p["id"][0] in "RVD":
            graph[p["a"]].add(p["b"])
            graph[p["b"]].add(p["a"])
    seen = set()
    todo = ["0"]
    while todo:
        n = todo.pop()
        if n not in seen:
            seen.add(n)
            todo.extend(graph[n] - seen)
    return seen


def check_circuit(model, ratings, *, inputs=None, grounds=None):
    """Check a shared op model at nominal part values. Ratings are in V, A, W."""
    check(model.get("mode") == "op", "Expected DC operating point")
    try:
        nodes = circuit_inputs(model)
    except ValueError as exc:
        if str(exc) != "Missing ground":
            raise
        nodes = {}
    parts = model["parts"]
    refs = {p["id"] for p in parts}
    check(ratings.keys() <= refs, "Unknown rated component")
    for limits in ratings.values():
        check(limits.keys() <= LIMITS.keys() and all(number(x) and x > 0
              for x in limits.values()), "Expected positive SI limits")

    faults = []
    if not nodes:
        faults.append(dict(code="missing_ground", ref="0"))
    for ref, net in (grounds or {}).items():
        if net != "0":
            faults.append(dict(code="missing_ground", ref=ref))

    driven = _reachable(parts)
    floating = sorted(nodes.keys() - driven)
    for p in parts:
        if p["id"].startswith("V") and p["a"] in floating:
            faults.append(dict(code="missing_ground", ref=p["id"]))
    volts, stresses = {}, {}
    if nodes and not floating:
        volts, stresses = _solve(model, nodes)
    for ref, pin in (inputs or {}).items():
        level = pin.get("level")
        threshold = {None: None, "high": "vih_v", "low": "vil_v"}
        check(level in threshold and "net" in pin and
              set(pin) <= {"net", "level", "vih_v", "vil_v"}, "Invalid logic input")
        if level:
            bound = pin.get(threshold[level])
            check(number(bound), "Missing or invalid logic threshold")
        net = pin["net"]
        if nodes and net not in driven:
            faults.append(dict(code="open_input", ref=ref))
        elif level and volts:
            v = volts[net]
            if not math.isclose(v, bound, rel_tol=1e-9, abs_tol=1e-12) and (
                v < bound if level == "high" else v > bound
            ):
                faults.append(dict(code="wrong_level", ref=ref))

    table = {}
    for p in parts:
        ref = p["id"]
        row = table[ref] = {}
        for key, code in LIMITS.items():
            limit = ratings.get(ref, {}).get(key)
            actual = stresses.get(ref, {}).get(key)
            percent = None
            status = "unrated" if limit is None else "unchecked"
            if actual is not None and limit is not None:
                percent = actual / limit * 100
                check(math.isfinite(percent), "Rating percentage overflow")
                status = "within_limit"
                if percent > 100 and not math.isclose(percent, 100, rel_tol=1e-9):
                    status = "exceeded"
                    faults.append(dict(code=code, ref=ref))
            row[key] = dict(actual=actual, limit=limit, percent=percent, status=status)
    return dict(faults=faults, table=table, voltages_v=volts, floating_nets=floating,
                solved=bool(volts), analysis="simulated DC operating point",
                unchecked_levels=[ref for ref, pin in (inputs or {}).items()
                                  if pin.get("level") and pin["net"] not in volts])
