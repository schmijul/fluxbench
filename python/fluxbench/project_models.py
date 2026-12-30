"""Checked data-only inputs to the shared v2 adapters."""

import math
import re


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def number(n):
    return type(n) in (float, int) and -1e12 <= n <= 1e12


# Studio's full numeric diode, in SI units. "value" is saturation current.
DIODE_FIELDS = {"emission", "rs", "cjo", "m", "tt", "bv", "ibv"}


def _check_diode(p):
    check(
        all(number(p[k]) for k in DIODE_FIELDS)
        and 1e-30 <= p["value"] <= .001
        and 1 <= p["emission"] <= 4
        and 0 <= p["rs"] <= 1e6
        and 0 <= p["cjo"] <= 1
        and 0 <= p["m"] < 1
        and 0 <= p["tt"] <= 1
        and 0 < p["bv"] <= 1e6
        and 0 < p["ibv"] <= 1e6,
        "Invalid full diode model",
    )


def circuit_inputs(c):
    check(
        isinstance(c, dict)
        and {"mode", "parts", "probe"} <= c.keys() <= {"mode", "parts", "probe", "load", "temperature_c"},
        "Expected circuit parts, mode and probe",
    )
    check(c["mode"] in ("op", "transient"), "Use op or transient")
    check(
        isinstance(c["parts"], list) and 1 <= len(c["parts"]) <= 128, "Expected 1 to 128 components"
    )
    temp = c.get("temperature_c", 27)
    check(number(temp) and -100 <= temp <= 200, "Use a temperature between -100 and 200 C")
    ids = set()
    nodes = {"0": "0"}
    for part in c["parts"]:
        check(
            isinstance(part, dict) and set(part) >= {"id", "a", "b", "value"},
            "Expected two-terminal component",
        )
        key = part["id"]
        check(
            isinstance(key, str)
            and re.fullmatch("[RCVID][A-Za-z0-9_]{1,39}", key)
            and key.lower() not in ids,
            "Use unique R, C, V, I, D component identifiers",
        )
        extra = set(part) - {"id", "a", "b", "value"}
        check(extra == (DIODE_FIELDS if key[0] == "D" else set()), "Invalid component fields")
        ids.add(key.lower())
        for node in (part["a"], part["b"]):
            check(isinstance(node, str) and 0 < len(node) <= 80, "Invalid node")
            nodes.setdefault(node, "n" + str(len(nodes)))
        check(part["a"] != part["b"] and number(part["value"]), "Invalid terminals or value")
        if key[0] == "D":
            _check_diode(part)
        if key[0] in "RC":
            check(part["value"] > 0, "Expected positive resistance or capacitance")
    check(any("0" in (v["a"], v["b"]) for v in c["parts"]), "Missing ground")
    check(c["probe"] in nodes and c["probe"] != "0", "Unknown voltage probe")
    if "load" in c:
        check(
            any(p["id"] == c["load"] and p["id"][0] == "I" for p in c["parts"]),
            "Unknown current load",
        )
    return nodes


def deck(c, params, state, elapsed_ns):
    """Emit generated names only. Capacitor IC is voltage from a to b."""
    nodes = circuit_inputs(c)
    transient = c["mode"] == "transient"
    cards = ["FluxBench project circuit"]
    if "temperature_c" in c:
        cards.append(f".temp {c['temperature_c']:.17g}")
    probes = {"out": f"v({nodes[c['probe']]})"}
    initial_nodes = set()
    for i, part in enumerate(c["parts"]):
        a, b = nodes[part["a"]], nodes[part["b"]]
        kind = part["id"][0]
        value = params["load"] if part["id"] == c.get("load") else part["value"]
        line = f"{kind}{i} {a} {b} {value:.17g}"
        if kind == "D":
            rs = part["rs"]
            # With UIC ngspice initializes junction charge from node voltages.
            # Expose the junction for .ic, separating its voltage from the
            # terminal voltage (which includes the series resistance drop).
            if transient and rs:
                cards.append(f"Rseries{i} {a} j{i} {rs:.17g}")
                a, rs = f"j{i}", 0
            cards.append(
                f".model fd{i} D(IS={value:.17g} N={part['emission']:.17g} RS={rs:.17g} "
                f"CJO={part['cjo']:.17g} M={part['m']:.17g} TT={part['tt']:.17g} "
                f"BV={part['bv']:.17g} IBV={part['ibv']:.17g})"
            )
            line = f"D{i} {a} {b} fd{i}"
            if transient:
                initial_nodes.update((a, b))
        if kind == "C" and transient:
            key = f"cap{i}"
            line += f" IC={state.get(key,0):.17g}"
            # SPICE ground is not an output vector.
            probes[key] = f"v({a})" if b == "0" else (f"-v({b})" if a == "0" else f"v({a})-v({b})")
        cards.append(line)
    for node in sorted(initial_nodes - {"0"}):
        probes[node] = f"v({node})"
        cards.append(f".ic v({node})={state.get(node, 0):.17g}")
    cards += [".options reltol=1e-9 abstol=1e-14 vntol=1e-11", ".control", "set numdgt=17"]
    if transient:
        dt = elapsed_ns / 1e9
        cards.append(f"tran {dt/1024:.17g} {dt:.17g} 0 {dt/1024:.17g} uic")
        probes["end"] = "time"
    else:
        cards.append("op")
    for key, expr in probes.items():
        cards.extend(
            [
                f"let fb_{key} = ({expr})" + ("[length(time)-1]" if transient else ""),
                f"print fb_{key}",
            ]
        )
    cards += ["quit", ".endc", ".end", ""]
    return "\n".join(cards), probes


def read_solution(stdout, probes, elapsed_ns):
    values = {
        k: float(v) for k, v in re.findall(r"^fb_(\w+)\s*=\s*([-+.0-9eE]+)\s*$", stdout, re.M)
    }
    check(
        values.keys() == probes.keys() and all(map(math.isfinite, values.values())),
        "Incomplete ngspice result",
    )
    if "end" in values:
        check(
            math.isclose(values.pop("end"), elapsed_ns / 1e9, rel_tol=1e-10),
            "Incomplete ngspice transient",
        )
    return values.pop("out"), values


def radio_inputs(model):
    doc = model["world"]
    check(
        isinstance(doc, dict)
        and isinstance(doc.get("radios"), dict)
        and all(isinstance(config, dict) for config in doc["radios"].values())
        and isinstance(doc.get("links"), list)
        and len(doc["links"]) <= 64
        and len(doc["radios"]) <= 32,
        "Expected a bounded RF World",
    )
    rx = model["receiver"]
    stimuli = model["stimuli"]
    check(
        isinstance(stimuli, dict) and stimuli and isinstance(rx, str) and rx in doc["radios"],
        "Expected stimuli and a receiver",
    )
    check(
        all(
            isinstance(link, dict)
            and isinstance(link.get("channel"), dict)
            and isinstance(link["channel"].get("type"), str)
            and isinstance(link.get("tx"), str)
            and isinstance(link.get("rx"), str)
            and link.get("rx") in doc["radios"]
            and link.get("tx") in doc["radios"]
            for link in doc["links"]
        ),
        "Invalid RF World link",
    )
    check(
        set(stimuli) == {link["tx"] for link in doc["links"] if link["rx"] == rx},
        "Provide one waveform for each transmitter linked to the receiver",
    )
    for waveform in stimuli.values():
        check(
            isinstance(waveform, list) and 1 <= len(waveform) <= 1000000,
            "Expected nonempty IQ waveform",
        )
        check(
            all(
                isinstance(pair, list) and len(pair) == 2 and all(map(number, pair))
                for pair in waveform
            ),
            "Expected finite [I,Q] samples",
        )
