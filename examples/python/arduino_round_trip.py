"""Write a FluxBench circuit in Python, or probe a circuit exported by the GUI."""

import argparse
import json
from pathlib import Path

from fluxbench import run_digital_project

SKETCH = """void setup() {
  pinMode(2, INPUT);
  pinMode(13, OUTPUT);
}
void loop() {
  digitalWrite(13, digitalRead(2));
  delay(20);
}"""


def component(part_id, kind, name, x, y):
    return {"id": part_id, "type": kind, "name": name, "x": x, "y": y, "props": {}}


def make_project():
    return {
        "format": "fluxbench",
        "version": 1,
        "name": "Python Bench",
        "parts": [
            component("uno", "arduino", "Controller", -100, 0),
            component("button", "button", "Input switch", -210, -75),
            component("led", "led", "Indicator", 117, 0),
        ],
        "wires": [
            {"id": "stimulus", "from": ["button", "OUT"], "to": ["uno", "D2"], "color": "#b44187"},
            {"id": "signal", "from": ["uno", "D13"], "to": ["led", "A"], "color": "#a65b12"},
            # Leave LED K open so the ground repair can be made in the Workbench.
        ],
        "scripts": {"uno": SKETCH},
    }


def probe(path):
    steps = [{"advanceMs": 40, "buttons": {"button": pressed}}
             for pressed in (False, True, False)]
    states = run_digital_project(path, steps)["states"]
    return [
        (bool(state["outputs"]["uno"]["13"]), bool(state["active"]["led"]))
        for state in states
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["make", "probe"])
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    if args.action == "make":
        # Do not overwrite a project the user may have edited.
        try:
            with args.file.open("x", encoding="utf-8") as file:
                file.write(json.dumps(make_project(), indent=2) + "\n")
        except OSError as error:
            parser.error(str(error))
        print(f"Wrote {args.file}")
    else:
        for index, (high, lit) in enumerate(probe(args.file), 1):
            print(f"{index}: D13 {'HIGH' if high else 'LOW'}, LED {'on' if lit else 'off'}")


if __name__ == "__main__":
    main()
