"""Forward DC only. Original simulated fixture shared with tests/python/test_diode.py."""
import hashlib
from pathlib import Path
import json

from .. import shared

FILE = Path(__file__).with_name("prediction.json")


def prediction_grid(temp, currents):
    diode = dict(id="D1", a="out", b="0", value=2.52e-9, emission=1.752,
                 rs=.568, cjo=3e-12, m=.4, tt=4e-9, bv=100, ibv=1e-4)
    points = []
    for index, current in enumerate(currents):
        circuit = dict(parts=[dict(id="I1", a="0", b="out", value=current), diode.copy()],
                       probe="out", mode="op", temperature_c=temp)
        model = dict(version=2, source="simulated 1N4148 v1", step_ns=1,
                     parameters={}, circuit=circuit)
        project = shared.seal(dict(format="fluxbench.shared.v2", name="1N4148 forward DC",
                                   domains={"electronics": model}, seed=1,
                                   events=[], connections=[], duration_ns=20))
        engine = shared.engine("electronics")
        engine.load(project["domains"]["electronics"])
        points.append(dict(target_A=current, V=round(engine.step(1), 8), u_V=.05,
                           split="held_out" if index % 4 == 2 else "train"))
    return points

def predict():
    points = prediction_grid(27, [round(.0001 * 40 ** (index / 23), 7) for index in range(24)])
    diode = dict(id="D1", a="out", b="0", value=2.52e-9, emission=1.752,
                 rs=.568, cjo=3e-12, m=.4, tt=4e-9, bv=100, ibv=1e-4)
    return dict(format="fluxbench.prediction.v1", part="1N4148", origin="simulation",
                trust="V2", fixture="A1 original simulated diode v1", diode=diode,
                temperature_C=27, observable="forward DC voltage at target diode current",
                uncertainty="Assumed standard uncertainty k=1, 50 mV model spread. "
                            "Planning assumption only, no measurement evidence.",
                points=points)


def encode(record):
    return (json.dumps(record, sort_keys=True, indent=2, allow_nan=False) + "\n").encode()


# Pin the bytes outside the record. See docs/lab for independent verification.
DIGEST = "c2dfbd49f2211f706a775c3d736030284b14bec947d7f11b9e5ef24673dceaaa"
COMMITTED = "2026-12-29T21:37:07Z"
COMMIT = "a027d33792b10d2145d649a6d617a900022835cc"


def verify():
    try:
        frozen = FILE.read_bytes()
    except OSError as error:
        raise ValueError("Missing prediction freeze") from error
    if hashlib.sha256(frozen).hexdigest() != DIGEST:
        raise ValueError("Prediction differs from freeze")
    return json.loads(frozen)
