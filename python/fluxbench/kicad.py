"""Read KiCad schematic connectivity and report model associations without simulation."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree

# Studio revision identifiers and their complete terminal sets.
_MODELS = {
    **{f"fb-{k}-1": "ab" for k in "rclvid"},
    **{f"fb-{k}-1": "abc" for k in "qmu"},
    "fb-o-1": "abcd",
    "fb-e-1": "abcd",
    "fb-q-pnp-1": "abc",
    "fb-m-pmos-1": "abc",
    "fb-d-is-n1-1": "ab",
    "fb-d-is-n2-1": "ab",
    "fb-d-is-custom-1": "ab",
    "fb-d-full-1": "ab",
}
_HINTS = {"R": "fb-r-1", "C": "fb-c-1", "L": "fb-l-1", "D": "fb-d-1", "LED": "fb-d-1"}


def _associate(component, declared):
    fields = component["fields"]
    model = fields.get("Fluxbench.Model")
    order = fields.get("Fluxbench.Pins", "")
    if model is None:
        candidate = _HINTS.get(component["symbol"])
        if candidate:
            component["candidate"] = candidate
            return "similar"
        return "missing"
    if model not in _MODELS:
        return "missing"
    roles = _MODELS[model]
    expected = {str(i + 1) for i in range(len(roles))}
    if (sorted(order) != list(roles) or component["pins"].keys() != expected
            or (declared is not None and sorted(declared) != sorted(expected))):
        component["candidate"] = model
        return "similar"
    component["model"] = model
    component["terminals"] = {role: str(i + 1) for i, role in enumerate(order)}
    return "found"


def _required(element, attribute):
    value = element.get(attribute)
    if not value:
        raise ValueError(f"Missing {element.tag} {attribute}")
    return value


def parse_netlist(xml: str) -> dict:
    """Parse UTF-8 KiCad XML. Preserve names, pin numbers and node attributes literally."""
    if "<!DOCTYPE" in xml or "<!ENTITY" in xml:
        raise ValueError("KiCad netlists must not contain a DTD")
    try:
        root = ElementTree.fromstring(xml)
    except ElementTree.ParseError as exc:
        raise ValueError("Invalid KiCad XML") from exc
    if root.tag != "export" or any(len(root.findall(k)) != 1 for k in ("components", "nets")):
        raise ValueError("Expected a KiCad connectivity export")
    components, nets, declared = {}, {}, {}
    for symbol in root.findall("libparts/libpart"):
        key = (symbol.get("lib", ""), symbol.get("part", ""))
        if key in declared:
            raise ValueError(f"Duplicate library entry {key}")
        declared[key] = [p.get("num", "") for p in symbol.findall("pins/pin")]
    for item in root.findall("components/comp"):
        ref = _required(item, "ref")
        if ref in components:
            raise ValueError(f"Duplicate reference {ref}")
        fields = {}
        for field in item.findall("fields/field"):
            key = _required(field, "name")
            if key in fields:
                raise ValueError(f"Duplicate field {key} on {ref}")
            fields[key] = field.text or ""
        lib = item.find("libsource")
        sheet = item.find("sheetpath")
        components[ref] = dict(
            value=item.findtext("value", ""), fields=fields,
            library=lib.get("lib", "") if lib is not None else "",
            symbol=lib.get("part", "") if lib is not None else "",
            sheet=sheet.get("names", "") if sheet is not None else "",
            pins={},
        )
    for net in root.findall("nets/net"):
        name = _required(net, "name")
        if name in nets:
            raise ValueError(f"Duplicate net {name}")
        nets[name] = []
        for node in net.findall("node"):
            ref = _required(node, "ref")
            # KiCad emits an explicitly empty number for some unconnected mounting holes.
            pin = node.get("pin")
            if ref not in components or pin is None or pin in components[ref]["pins"]:
                raise ValueError(f"Unknown or duplicate endpoint {ref} pin {pin}")
            components[ref]["pins"][pin] = name
            nets[name].append(dict(node.attrib))
    if not components or not nets:
        raise ValueError("No schematic connectivity")
    mapping = {"found": [], "similar": [], "missing": []}
    for ref, component in components.items():
        key = component["library"], component["symbol"]
        mapping[_associate(component, declared.get(key))].append(ref)
    return dict(components=components, nets=nets, mapping=mapping)


def load_project(path) -> dict:
    """Use KiCad itself to resolve sheets in a trusted local project."""
    source = Path(path).resolve(strict=True)
    if source.suffix == ".kicad_pro":
        if not isinstance(json.loads(source.read_text(encoding="utf-8")), dict):
            raise ValueError("Expected a KiCad project object")
        source = source.with_suffix(".kicad_sch")
    if source.suffix != ".kicad_sch" or not source.is_file():
        raise ValueError("Expected a .kicad_pro with a matching schematic or a .kicad_sch")
    with TemporaryDirectory() as tmp:
        target = Path(tmp) / "connectivity.xml"
        result = subprocess.run(
            ["kicad-cli", "sch", "export", "netlist", "--format", "kicadxml",
             "--output", str(target), str(source)],
            cwd=tmp, env=dict(os.environ, HOME=tmp), capture_output=True, timeout=120,
        )
        if result.returncode or not target.is_file():
            raise ValueError("KiCad export failed: " +
                             (result.stderr or result.stdout).decode("utf-8", "replace"))
        project = parse_netlist(target.read_text(encoding="utf-8"))
        project["diagnostics"] = result.stderr.decode("utf-8", "replace")
        return project


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    try:
        print(json.dumps(load_project(parser.parse_args().project), ensure_ascii=False, indent=2))
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
