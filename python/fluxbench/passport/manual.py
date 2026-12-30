"""Frozen January sweep. Only simulated predictions and offline input files."""
import hashlib
import json
from datetime import timedelta
from decimal import Decimal
from math import ulp
from pathlib import Path

from . import legacy
from .analysis import timestamp
from .bench import require, within

FILE = Path(__file__).with_name("january.json")
DIGEST = "0236e840bdaf7571bc0f4232c5a4e51c8d0f24e201024dccdbb4903ec23d1a16"
COMMIT = "e02031da46a24cc91af373ab66deb9f3872ea1e0"
COMMITTED = "2026-12-30T09:08:49Z"
WIRING = "CV + / series resistor / A / anode / cathode / CV -, V at diode"


def predict():
    # Keep the original A1 fixture and solver. Tabulate both tolerance edges.
    table = []
    for temp in range(18, 29):
        values = legacy.prediction_grid(temp, [round(i * ratio / 1e6, 9)
            for i in (100,150,220,330,470,680,820,1000,1500,2000,3000,4000)
            for ratio in (.9,1,1.1)])
        table.append([point["V"] for point in values])
    points = []
    for i in range(12):
        grid = [row["target_A"] for row in values[3*i:3*i+3]]
        points.append(dict(target_A=grid[1], grid_A=grid, series_ohm=10000 if i<8 else 1000,
                           grid_V=[row[3*i:3*i+3] for row in table],
                           split="held_out" if i%2 else "train"))
    return dict(format="fluxbench.prediction.v2", part="1N4148", origin="simulation",
                trust="V2", diode=legacy.verify()["diode"], temperatures_C=list(range(18,29)),
                method="ngspice diode TNOM=27 C EG=1.11 eV XTI=3. Tj=ambient. Linear in ln(mean(A-V/Rin)), then linear in ambient C. No extrapolation.",
                source="Vishay 81857 rev 1.6 p.2 Fig.1 and table at 10 mA, 25 C",
                uncertainty="Assumed symmetric planning half-width from typical-to-max gap rounded up. No statistical coverage.",
                model_half_width_V=.30, max_error_V=.040,
                rule="All 12 absolute errors of mean voltage vs frozen prediction <= 40 mV before fitting.",
                points=points)


def verify():
    data = FILE.read_bytes()
    require(hashlib.sha256(data).hexdigest() == DIGEST, "Prediction differs from freeze")
    return json.loads(data)


def interpolate(row, temp, amps):
    lo, mid, hi = row["grid_A"]
    require(within(temp,18,28) and lo-1e-17 <= amps <= hi+1e-17, "Outside frozen grid")
    amps = min(hi, max(lo, amps))
    if abs(amps-mid) <= ulp(mid):
        amps = mid
    i = 0 if amps <= mid else 1
    a, b = row["grid_A"][i:i+2]
    # Preserve decimal knots and fractional temperatures at the verdict boundary.
    a,b,amps = (Decimal(str(x)) for x in (a,b,amps))
    fraction = (amps/a).ln()/(b/a).ln()
    j = min(int(temp),27)-18
    def at(k):
        x,y = (Decimal(str(q)) for q in row["grid_V"][k][i:i+2])
        return x + (y-x)*fraction
    return float(at(j)+(at(j+1)-at(j))*(Decimal(str(temp))-18-j))


def check(point, grid, resistance, temp):
    r = grid["series_ohm"]
    require(point["series_ohm"] == r and within(point["limit_A"], .005, .020)
            and within(point["supply_V"], .2, 12), "Check CV settings")
    values = []
    for a,v in zip(point["raw_A"], point["raw_V"]):
        require(within(a,0,.00441) and within(v,.2,.9) and a*v <= .004,
                "Unsafe reading")
        current = a-v/resistance
        interpolate(grid,temp,current)
        values.append(current)
    return values


def synthetic():
    run = legacy.synthetic([])
    run.update(format="fluxbench.forward.v2", setup=WIRING, freeze_sha256=DIGEST,
               started_utc=(timestamp(COMMITTED)+timedelta(seconds=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))
    for row in verify()["points"]:
        bench = legacy.MockBench()
        bench.simulate(row["target_A"])
        run["points"].append(dict(target_A=row["target_A"], series_ohm=row["series_ohm"],
            limit_A=.005, supply_V=round(row["series_ohm"]*row["target_A"]+bench.voltmeter.values[1]+.05,4),
            raw_A=bench.ammeter.values, raw_V=bench.voltmeter.values))
    return run
