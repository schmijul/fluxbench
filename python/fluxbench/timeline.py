"""Exchange relative FPGA and instrument timestamps with Studio."""
import json
import math
from pathlib import Path


def save_events(path, *, fpga=None, readings=(), offset_ps=0):
    """Write HDLStream results and (seconds, read_meter result, unit) observations.

    offset_ps is the signed time of simulation tick zero relative to recording
    start, in picoseconds. SCPI times refer directly to the recording start.
    """
    if type(offset_ps) is not int:
        raise ValueError("Expected integer picoseconds")
    events = []

    def add(source, time, label):
        if type(time) not in (int, float) or not math.isfinite(time) or time < 0 or len(label) > 160 or len(events) >= 2000:
            raise ValueError("Use up to 2,000 events with non-negative times and short labels")
        events.append(dict(source=source, time=time, label=label))

    if fpga is not None:
        times, cycles, pins = (fpga[k] for k in ("timestampsPs", "cycles", "gpioOut"))
        if len(times) != len(cycles) or len(times) != len(pins):
            raise ValueError("FPGA timestamp, cycle and GPIO lengths differ")
        for timestamp, cycle, value in zip(times, cycles, pins):
            if (type(timestamp) is not int or timestamp < 0 or type(cycle) is not int or cycle < 0
                    or type(value) is not int or not 0 <= value <= 255):
                raise ValueError("Invalid HDLStream output")
            add("FPGA", (timestamp+offset_ps)/1e12, f"Cycle {cycle} · GPIO 0x{value:02X}")
    for time, entry, unit in readings:
        if (type(entry["reading"]) not in (int, float) or not math.isfinite(entry["reading"])
                or not isinstance(unit, str) or not unit.strip()):
            raise ValueError("Provide a finite SCPI reading and a unit")
        add("SCPI", time, f"{entry['instrument']} · {entry['quantity']} {entry['reading']} {unit}")
    events.sort(key=lambda e: e["time"])
    payload = json.dumps(dict(format="fluxbench.events.v1", events=events), allow_nan=False, ensure_ascii=False)
    if len(payload.encode("utf-8")) > 1048576:
        raise ValueError("Use an event file up to 1 MiB")
    with Path(path).open("x", encoding="utf-8") as file:
        file.write(payload)
