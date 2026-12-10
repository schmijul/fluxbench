"""Reproduce the 512-case scalar RF batch speed comparison from a checkout."""
from argparse import ArgumentParser
from copy import deepcopy
import json
from pathlib import Path
from statistics import median
from time import perf_counter

from fluxbench import run_many, run_rf_power_project


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=3)
    parser.add_argument("--require-speedup", type=float)
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("--trials must be positive")
    fixture = Path(__file__).resolve().parents[2] / "dist/examples/rf-probe.fluxbench.json"
    base = json.loads(fixture.read_text(encoding="utf-8"))
    tx_id = base["wires"][0]["from"][0]
    projects = []
    for case in range(512):
        project = deepcopy(base)
        tx = next(p for p in project["parts"] if p["id"] == tx_id)
        tx["props"]["txPower"] = -20 + ((case // 32) / 2)
        project["wires"][0]["lengthM"] = 1 + (case % 32) / 100
        projects.append(project)
    single, batch = [], []
    for trial in range(1, args.trials + 1):
        start = perf_counter()
        expected = [run_rf_power_project(project) for project in projects]
        single.append(perf_counter() - start)
        start = perf_counter()
        actual = run_many(projects)
        batch.append(perf_counter() - start)
        if actual != expected or len({case["received"]["rx"] for case in actual}) != 512:
            raise SystemExit("FAIL: full result equality or distinct receiver readings")
        print(f"Trial {trial}: single {single[-1]:.3f}s | batch {batch[-1]:.3f}s | 512 identical results", flush=True)
    speedup = median(single) / median(batch)
    print(f"Median: {median(single):.3f}s -> {median(batch):.3f}s ({speedup:.1f}x faster)")
    if args.require_speedup is not None and speedup < args.require_speedup:
        raise SystemExit(f"FAIL: median below {args.require_speedup:g}x")


if __name__ == "__main__":
    main()
