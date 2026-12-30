"""Offline batch commands for Studio. Run python -m fluxbench -h."""
from __future__ import annotations

import argparse
import html
import json
from pathlib import Path

from . import (FluxBenchError, run_ofdm, sweep_ofdm, run_circuit, run_network,
               compare_hardware, compare_capture, write_iq, _read_project)


def report(title, result):
    def show(value):
        if isinstance(value, float):
            value = format(value, ".6g")
        return html.escape(str(value)) if value is not None else "—"

    def table(rows, columns):
        header = "".join(f"<th>{show(c)}</th>" for c in columns)
        body = "".join("<tr>"+"".join(f"<td>{show(x)}</td>" for x in row)+"</tr>" for row in rows)
        return f"<div><table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table></div>"

    if title == "hardware":
        summary = table(((r.get("name", r.get("id","Device")), r["status"], ", ".join(
            c["key"] for c in r["checks"] if c["status"] != "pass") or "—", r["source"])
            for r in result), ["Device", "Declared limits", "Failed or unknown", "Source"])
    elif title in ("ofdm","sweep","capture"):
        if title == "sweep":
            cases = [(i+1, r["config"], r["metrics"]) for i,r in enumerate(result)]
        elif title == "capture":
            cases = [(key, result["config"], result[key]) for key in ("reference","measured")]
        else:
            cases = [(result["source"],result["config"],result["metrics"])]
        summary = table(((name,c["modulation"],c["seed"],m["snr"],m["bits"],m["errors"],m["ber"],m["evm"],m["papr"])
                         for name,c,m in cases),
                        ["Case","M","Seed","SNR (dB)","Bits","Errors","BER","EVM (%)","PAPR (dB)"])
    else:
        summary = ""
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FluxBench · {show(title)}</title>
<style>
body{{margin:5vw auto;padding:0 3vw;max-width:64rem;color:#1c2335;font:15px/1.5 system-ui}}
h1{{font-weight:550;letter-spacing:-.03em}} header{{font-weight:600;color:#6758b1}}
div{{overflow:auto}}table{{border-collapse:collapse;font-variant-numeric:tabular-nums;width:100%}}
td,th{{text-align:left;padding:.65rem;border-bottom:1px solid #dedde4;overflow-wrap:anywhere}}
th{{background:#f5f4fa}}pre{{font-size:13px;overflow-wrap:anywhere;white-space:pre-wrap}}
summary{{cursor:pointer;margin-top:1.75rem}}
</style>
<header>FluxBench / Studio</header><h1>{show(title.title())}</h1>{summary}
<details {'' if summary else 'open'}><summary>Run data</summary>
<pre>{html.escape(json.dumps(result, indent=2, ensure_ascii=False))}</pre></details></html>"""


def main():
    parser = argparse.ArgumentParser(description="Run local FluxBench Studio experiments.")
    parser.add_argument("--html", type=Path, help="Also write a new offline HTML report")
    parser.add_argument("--repo-root", type=Path, help="FluxBench checkout for installed SDKs")
    sub = parser.add_subparsers(dest="action",required=True)
    for name in ("ofdm","sweep","capture","hardware","network","circuit"):
        cmd = sub.add_parser(name)
        cmd.add_argument("project",type=Path, nargs="?" if name in ("ofdm","network","sweep") else None,
                         help="Studio project or module JSON")
        if name in ("ofdm", "sweep"):
            cmd.add_argument("--path", choices=["pinned", "baseband", "network"], help="Override the saved OFDM path")
            cmd.add_argument("--probe", help="Run through a Lab endpoint, e.g. rx/RX")
        if name == "ofdm":
            group = cmd.add_mutually_exclusive_group()
            group.add_argument("--capture", type=Path, help="Override RX with a recording")
            group.add_argument("--network", type=Path, help="Apply per-bin S21 from network JSON")
            cmd.add_argument("--tx",type=Path, help="Export TX I/Q")
            cmd.add_argument("--rx",type=Path, help="Export RX I/Q")
        if name == "capture":
            cmd.add_argument("recording",type=Path)
        if name == "sweep":
            cmd.add_argument("--grid",type=Path,help="JSON grid, defaults to the saved SNR sweep")
        if name == "circuit":
            cmd.add_argument("--ngspice",action="store_true",help="Run local ngspice DC operating point")
    verify = sub.add_parser("verify", help="Run declarative RF World modem verification")
    verify.add_argument("suite",type=Path)
    verify.add_argument("--out",type=Path,required=True)
    from . import shared
    project = sub.add_parser("project", help="Convert, inspect or run a shared project")
    project.add_argument("operation", choices=shared.ACTIONS)
    project.add_argument("file", type=Path)
    run_cmd = sub.add_parser("run", help="Run a trusted shared, FPGA or Uno SIL project")
    run_cmd.add_argument("file", type=Path)
    run_cmd.add_argument("--backend", choices=("shared", "fpga", "sil"), default="shared")
    run_cmd.add_argument("--out", type=Path, required=True)
    run_cmd.add_argument("--workspace", type=Path, default=Path.cwd())
    args = parser.parse_args()
    if args.action == "run":
        from . import run_project
        try:
            outcome = run_project(args.file, backend=args.backend, output_dir=args.out,
                                  workspace=args.workspace, repo_root=args.repo_root)
            print(outcome["reportPath"])
            return outcome["exitCode"]
        except (OSError, ValueError, FluxBenchError) as exc:
            parser.error(str(exc))
    if args.action == "project":
        try:
            result = shared.execute(args.operation, args.file)
            print(shared.encode(result))
            return {"failed":1, "unsupported":2, "not checked":2}.get(result.get("status"), 0)
        except (OSError, ValueError, TypeError, KeyError, ImportError) as exc:
            parser.error(str(exc))
    if args.action == "verify":
        from .modem_verification import run_cli
        try:
            return run_cli(args.suite,args.out)
        except (OSError, ValueError, TypeError, ImportError) as exc:
            parser.error(str(exc))
    opts = dict(repo_root=args.repo_root)
    if args.action in ("ofdm", "sweep"):
        if args.probe and args.path:
            parser.error("Choose --path or --probe")
        opts["path"] = {"kind":"lab", "probe":args.probe} if args.probe else args.path
    try:
        if args.action == "ofdm":
            traces = bool(args.tx or args.rx)
            run = run_ofdm(args.project, traces=traces, capture=args.capture, network=args.network, **opts)
            for key, path in (("tx",args.tx), ("rx",args.rx)):
                if path:
                    write_iq(path,run[key],sample_rate=run["config"]["sampleRate"])
            result = {k:run[k] for k in ("schemaVersion","config","source","engine","path","metrics","cf32Sha256") if k in run}
        elif args.action == "sweep":
            result = sweep_ofdm(args.project,grid=_read_project(args.grid) if args.grid else None,**opts)
        elif args.action == "capture":
            result = compare_capture(args.project,args.recording,**opts)
        elif args.action == "hardware":
            result = compare_hardware(args.project,**opts)
        elif args.action == "circuit":
            result = run_circuit(args.project,ngspice=args.ngspice,**opts)
        else:
            result = run_network(args.project,**opts)
        if args.html:
            with args.html.open("x", encoding="utf-8") as file:
                file.write(report(args.action,result))
        print(json.dumps(result,allow_nan=False))
    except (OSError,ValueError,TypeError,KeyError,ImportError,OverflowError,FluxBenchError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
