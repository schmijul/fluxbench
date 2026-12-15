"""Compare waveform-based USRP ranging in straight and curved tunnels."""

import argparse
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))

from fluxbench.tunnel import Tunnel, simulate_approach


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start-m", type=float, default=110)
    parser.add_argument("--end-m", type=float, default=10)
    parser.add_argument("--speed-m-s", type=float, default=12)
    parser.add_argument("--snapshots", type=int, default=11)
    parser.add_argument("--radius-m", type=float, default=55)
    parser.add_argument("--carrier-hz", type=float, default=2.45e9)
    parser.add_argument("--model", default="x310", help="RF World model for both radios")
    parser.add_argument("--sample-rate", type=float, default=100e6)
    parser.add_argument("--turnaround-us", type=float, default=20)
    parser.add_argument("--snr-db", type=float, default=30)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--html", type=Path, help="Also write an interactive offline comparison")
    args = parser.parse_args()
    report = dict(model=args.model, rate=args.sample_rate, frequency=args.carrier_hz,
                  radius=args.radius_m, width=Tunnel().width_m)
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("tunnel", "time_s", "along_m", "separation_m", "line_of_sight",
                     "geometric_rtt_us", "measured_rtt_us", "estimated_range_m", "range_bias_m"))
    try:
        for label, radius in (("straight", None), ("curved", args.radius_m)):
            tunnel = Tunnel(bend_radius_m=radius)
            report[label] = []
            for row in simulate_approach(
                tunnel, model=args.model, start_m=args.start_m, end_m=args.end_m, speed_m_s=args.speed_m_s,
                snapshots=args.snapshots, carrier_hz=args.carrier_hz, sample_rate=args.sample_rate,
                turnaround_s=args.turnaround_us * 1e-6, snr_db=args.snr_db, seed=args.seed,
            ):
                if args.html:
                    report[label].append(dict(
                        along=row.along_m, time=row.time_s, separation=row.separation_m,
                        los=row.line_of_sight, bias=row.range_bias_m, range=row.estimated_range_m,
                        rtt=row.measured_rtt_s * 1e6,
                    ))
                writer.writerow((
                    label, f"{row.time_s:.3f}", f"{row.along_m:.3f}", f"{row.separation_m:.3f}",
                    int(row.line_of_sight), f"{row.geometric_rtt_s * 1e6:.6f}",
                    f"{row.measured_rtt_s * 1e6:.6f}", f"{row.estimated_range_m:.3f}",
                    f"{row.range_bias_m:.3f}",
                ))
        if args.html:
            template = Path(__file__).with_name("tunnel_report.html").read_text(encoding="utf-8")
            payload = json.dumps(report, allow_nan=False).replace("<", "\\u003c")
            args.html.write_text(template.replace("__TUNNEL_DATA__", payload), encoding="utf-8")
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
