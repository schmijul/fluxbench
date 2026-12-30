"""Generate offline evidence on stdout. No output path or instrument access."""
import argparse
import json
from pathlib import Path
import sys

from . import FILE, analyze, encode, predict, synthetic, verify


def report(result):
    print(f'# 1N4148 forward DC · {result["origin"]} · V2 ceiling\n')
    print(f'Frozen prediction SHA-256 `{result["freeze_sha256"]}`')
    if "verdict" in result:
        print(f'**{result["verdict"]}** · maximum absolute error {1000*result["peak_error_V"]:.3f} mV '
              f'· limit {1000*result["limit_V"]:.0f} mV · model planning band ±{1000*result["model_half_width_V"]:.0f} mV')
    else:
        print("Archived v1 · not checked")
    print(f'Validation RMSE on six held-out points = {1000*result["validation_rmse_V"]:.4f} mV. '
          'Errors are observation minus model. Reading uncertainties are standard (k = 1).\n')
    print('|Split|Target mA|Corrected mA ± u|A1 mV|Observed mV ± u|A1 error mV|Fit error mV|')
    print('|---|---:|---:|---:|---:|---:|---:|')
    for p in result["points"]:
        def scaled(key):
            return f"{1000*p[key]:.5f}"
        print(f'|{p["split"]}|{scaled("target_A")}|{scaled("diode_A")} ± {scaled("u_A")}'
              f'|{scaled("predicted_V")}'
              f'|{scaled("observed_V")} ± {scaled("u_V")}'
              f'|{scaled("error_V")}|{scaled("fit_error_V")}|')
    print("\n## Fit, validity and raw record\n\n```json")
    print(encode({k: result[k] for k in ("fit", "validity", "raw")}).decode().rstrip())
    print("```")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("verify", "synthetic", "analyze", "report"))
    parser.add_argument("path", nargs="?", type=Path)
    args = parser.parse_args()
    if args.action == "verify":
        verify()
        if encode(predict()) != FILE.read_bytes():
            parser.error("A1 rerun differs from frozen bytes")
        print("Freeze verified and reproduced")
    elif args.action == "synthetic":
        sys.stdout.buffer.write(encode(synthetic()))
    else:
        if not args.path:
            parser.error("Raw JSON path required")
        result = analyze(json.loads(args.path.read_bytes()))
        if args.action == "report":
            report(result)
        else:
            sys.stdout.buffer.write(encode(result))
        if result.get("verdict") != "passed":
            raise SystemExit(1 if "verdict" in result else 2)


if __name__ == "__main__":
    main()
