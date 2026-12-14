"""Run software acceptance from a clean Linux checkout. Preserve failed and unavailable evidence."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PYTHON = sys.executable
GROUPS = ("native", "references", "distribution", "chromium", "firefox", "live", "usability")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def no_skips(text):
    count = re.search(r"^# tests (\d+)$", text, re.M)
    passed = re.search(r"^# pass (\d+)$", text, re.M)
    require(count and passed and int(count[1]) > 0 and count[1] == passed[1],
            "Tests missing, skipped or incomplete")


def lab_report(folder):
    report = json.loads((folder / "report.json").read_text())
    require(report["physicalEvidence"] == report["status"] == "pending", "Unexpected physical evidence")
    require(report["checks"] and all(item["passed"] is True for item in report["checks"]),
            "Synthetic comparator failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--group", action="append", choices=GROUPS, help="Individual diagnostic checks")
    parser.add_argument("--study", type=Path)
    parser.add_argument("--chromium-executable")
    parser.add_argument("--managed-chromium", action="store_true", help="Diagnostic in-memory document only")
    args = parser.parse_args()
    require(__debug__, "Enable assertions")
    revision = git("rev-parse", "HEAD")
    require(not git("status", "--porcelain", "--untracked-files=no"), "Use a clean checkout")
    groups = set(args.group or GROUPS)
    bundle, out = args.bundle.resolve(), args.out.resolve()
    out.mkdir(parents=True, exist_ok=False)
    report = dict(format="fluxbench.verification.v1", revision=revision, physicalEvidence="pending",
                  status="incomplete", groups=sorted(groups), checks=[])
    if (bundle / "manifest.json").is_file():
        report["manifestSha256"] = hashlib.sha256((bundle / "manifest.json").read_bytes()).hexdigest()

    def save():
        (out / "verification.json").write_text(json.dumps(report, indent=2) + "\n")

    def check(name, *command, validate=None, timeout=900, env=None):
        record = {"name": name, "status": "failed"}
        report["checks"].append(record)
        log = out / (name + ".log")
        try:
            with log.open("wb") as stream:
                proc = subprocess.run(command, cwd=ROOT, stdout=stream, stderr=subprocess.STDOUT,
                                      timeout=timeout, env=env)
            if proc.returncode:
                if name in ("live-sa", "usability") and proc.returncode == 2:
                    record["status"] = "unavailable"
                raise ValueError(f"Exit {proc.returncode}, see {log.name}")
            if validate:
                validate(log.read_text(errors="replace"))
            record["status"] = "passed"
        except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as error:
            record["detail"] = str(error)
        if log.is_file():
            record["logSha256"] = hashlib.sha256(log.read_bytes()).hexdigest()
        print(name, record["status"], record.get("detail", ""), flush=True)
        save()

    if "native" in groups:
        native = dict(os.environ, FLUXBENCH_RUN_SIL_INTEGRATION="1", FLUXBENCH_TEST_NATIVE="1")
        check("node", "node", "--test", "--test-reporter=tap", "--test-concurrency=1",
              env=native, validate=no_skips)
        check("python", PYTHON, "-m", "unittest", "discover", "-s", "tests/python", "-v",
              env=native, validate=lambda text: require(re.search(r"Ran [1-9]\d* tests .+\s+OK\s*$", text),
                                                       "Python tests skipped or missing"))
        check("preflight", "node", "cli/fluxbench.mjs", "verify",
              "examples/verification/preflight.fluxbench-suite.json", "--out", out / "preflight")
        check("lab", "node", "cli/fluxbench.mjs", "run", "examples/lab/b206mini-i-pending.fluxbench.json",
              "--backend", "lab", "--lab-config", "examples/lab/lab-config.fixture.json", "--out", out / "lab",
              validate=lambda _: lab_report(out / "lab"))
    if "references" in groups:
        for case in ("network", "network_ports", "radio", "radio_link"):
            check(case, PYTHON, f"tests/studio/{case}_reference.py")
        check("observer", PYTHON, "-B", "tests/sa/observer.py")
        # These checks must also run on hosts without a live OAI runtime.
        sources = [*sorted(ROOT.glob("tests/studio/physics*.test.mjs")),
                   *sorted(ROOT.glob("tests/studio/circuit*.test.mjs")), ROOT / "tests/sa/session.test.mjs"]
        check("models", "node", "--test", "--test-reporter=tap", "--test-concurrency=1",
              *sources, validate=no_skips)
    if "distribution" in groups:
        check("clean-install", PYTHON, "tests/release_install.py", bundle)
    for browser in ("chromium", "firefox"):
        if browser not in groups:
            continue
        options = ["--browser", browser]
        managed = browser == "chromium" and args.managed_chromium
        if browser == "chromium" and args.chromium_executable:
            options.extend(["--executable", args.chromium_executable])
        for case in ("studio", "studio_tabs", "studio_review", "sa_session", "radio_link", "arrays",
                     "timeline", "circuit_local", "physics_local", "studio_offline"):
            extra = []
            if case == "studio_offline":
                extra = [bundle / "Fluxbench.html"] + (["--in-memory"] if managed else [])
            if case == "studio_review" and browser == "chromium":
                extra = ["--file-only"]
            if case == "physics_local" and browser == "chromium":
                extra = ["--native"]
            check(browser + "-" + case, PYTHON, f"tests/browser/{case}.py", *options, *extra)
        if not managed:
            check(browser + "-offline-sa", PYTHON, "tests/browser/sa_session.py", *options,
                  "--offline", bundle / "Fluxbench.html")
    if "live" in groups:
        check("live-sa", "node", "scripts/sa-session.mjs", "--out", out / "session.json", timeout=1500)
    if "usability" in groups:
        check("usability", "node", "scripts/usability.mjs",
              args.study.resolve() if args.study else out / "missing-study.json", "--revision", revision)
    complete = groups == set(GROUPS) and not args.managed_chromium
    passed = all(c["status"] == "passed" for c in report["checks"])
    if git("rev-parse", "HEAD") != revision or git("status", "--porcelain", "--untracked-files=no"):
        report["error"] = "Source changed during verification"
        passed = False
    report["status"] = ("passed" if complete else "diagnostic") if passed else "blocked"
    save()
    print("Software verification", report["status"])
    return 0 if passed and (complete or args.group) else 1


if __name__ == "__main__":
    sys.exit(main())
