"""Declarative, local RF World modem CI. A suite never imports project code."""
from __future__ import annotations

import hashlib
import json
import math
import re
import statistics
import xml.etree.ElementTree as ET
from pathlib import Path

from .report_provenance import capture_report_provenance
from .experiments import Experiment, SNR_REFERENCE

_ALPHA = 0.05
_CHANNELS = frozenset(("awgn", "rayleigh", "rician", "nakagami",
                       "TDL-A", "TDL-B", "TDL-C", "TDL-D", "TDL-E"))


def _integer(value, name, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f"{name} must be an integer in [{minimum}, {maximum}]")
    return value


def _number(value, name, minimum, maximum):
    if type(value) not in (int, float) or not math.isfinite(value) or not minimum <= value <= maximum:
        raise ValueError(f"{name} must be a finite number in [{minimum}, {maximum}]")
    return float(value)


def parse_modem_suite(doc):
    if not isinstance(doc, dict) or set(doc) != {"format", "version", "name", "cases"}:
        raise ValueError("Expected a modem verification suite with format, version, name and cases")
    if doc["format"] != "fluxbench-modem-verification" or type(doc["version"]) is not int or doc["version"] not in (1, 2):
        raise ValueError("Unsupported modem suite format/version")
    if not isinstance(doc["name"], str) or not doc["name"].strip() or len(doc["name"]) > 160 or any(ord(c) < 32 for c in doc["name"]):
        raise ValueError("Invalid suite name")
    if not isinstance(doc["cases"], list) or not 1 <= len(doc["cases"]) <= 32:
        raise ValueError("Define between 1 and 32 modem cases")
    ids, cases, total = set(), [], 0
    required = {"id", "channel", "snrDb", "metric", "threshold", "trials", "minTrials", "packetBits", "seed"}
    optional = {"minComparedBits"}
    if doc["version"] == 2:
        optional.add("signal_power")
    for case in doc["cases"]:
        if not isinstance(case, dict) or not required <= set(case) or set(case) - required - optional:
            raise ValueError("Each case must define the requested fields; arbitrary code/module fields are not supported")
        if "signal_power" in case:
            _number(case["signal_power"], "signal_power", math.nextafter(0., 1.), 1e308)
        ident = case["id"]
        if not isinstance(ident, str) or re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", ident) is None or ident in ids:
            raise ValueError("Each case must have a unique lowercase ID")
        ids.add(ident)
        channel = case["channel"]
        metric = case["metric"]
        if not isinstance(channel, str) or len(channel) > 40 or not channel:
            raise ValueError("Invalid channel name")
        if metric not in ("ber", "per"):
            raise ValueError("Metric must be ber or per")
        trials = _integer(case["trials"], "trials", 1, 10000)
        packet_bits = _integer(case["packetBits"], "packetBits", 1, 65536)
        total += trials * packet_bits
        if total > 20_000_000:
            raise ValueError("Suite budget exceeds twenty million transmitted bits")
        min_bits = _integer(case.get("minComparedBits", 1), "minComparedBits", 1, 20_000_000)
        if metric == "per" and "minComparedBits" in case:
            raise ValueError("minComparedBits applies only to BER")
        cases.append({
            **case, "snrDb": _number(case["snrDb"], "snrDb", -40, 100),
            "threshold": _number(case["threshold"], "threshold", 0, 1),
            "trials": trials, "packetBits": packet_bits,
            "minTrials": _integer(case["minTrials"], "minTrials", 1, 10000),
            "seed": _integer(case["seed"], "seed", 0, 2**64-1),
            "minComparedBits": min_bits,
        })
    return {**doc, "cases": cases}


def binomial_upper95(errors, count):
    """Conservative one-sided binomial bound by Chernoff KL inversion.

    With zero errors this is exactly 1 - .05**(1/count).
    Valid only for independent Bernoulli observations.
    """
    if type(errors) is not int or type(count) is not int or count < 1 or not 0 <= errors <= count:
        raise ValueError("Invalid independent observation counts")
    if errors == 0:
        return -math.expm1(math.log(_ALPHA) / count)
    if errors == count:
        return 1.0
    p = errors / count
    lo, hi = p, 1.0
    for _ in range(60):
        q = (lo + hi) / 2
        if q == lo or q == hi:
            break
        d = p*math.log(p/q)+(1-p)*math.log((1-p)/(1-q))
        if count*d < -math.log(_ALPHA):
            lo = q
        else:
            hi = q
    return hi


def packet_mean_upper95(rates):
    """Empirical Bernstein upper bound for independent bounded packet means.

    Arbitrarily correlated bits within a packet are allowed; independent
    seeded packet experiments and stateless callbacks are required.
    """
    n = len(rates)
    if n < 2:
        return None
    if not all(math.isfinite(x) and 0 <= x <= 1 for x in rates):
        raise ValueError("Invalid packet error rates")
    log = math.log(2/_ALPHA)
    return min(1.0, statistics.mean(rates) +
               math.sqrt(2*statistics.variance(rates)*log/n) + 7*log/(3*(n-1)))


def verify_modem_suite(doc, *, transmitter=None, receiver=None):
    """Run real FluxBench Experiment trials, never imports code from a manifest.

    Developers may call this function from their own trusted Python program
    with stateless callbacks. A BER bound for arbitrary callbacks uses packet
    means, rather than incorrectly assuming every decoded bit independent.
    """
    spec = parse_modem_suite(doc)
    if (transmitter is None) != (receiver is None):
        raise ValueError("Provide both trusted callbacks or neither")
    custom = transmitter is not None
    callbacks = Experiment(transmitter=transmitter, receiver=receiver)
    provenance = capture_report_provenance(callbacks.transmitter, callbacks.receiver).to_dict()
    cases = []
    for case in spec["cases"]:
        entry = {"id": case["id"], "config": case, "status": "not checked",
                 "reason": "", "filterLatencySamples": None,
                 "trialCount": 0, "comparedBits": 0, "trialErrors": 0,
                 "bitErrors": None, "packetErrors": None, "observed": None,
                 "upper95": None, "boundMethod": None, "modemSourceSha256": provenance["modemSourceSha256"],
                 "modemSourceSha256Scope": provenance["modemSourceSha256Scope"]}
        cases.append(entry)
        if case["channel"] not in _CHANNELS:
            entry.update(status="unsupported", reason="Channel is not supported by this modem verifier")
            continue
        if case["trials"] < case["minTrials"]:
            entry["reason"] = "Configured trials below minimum; no results accepted"
            continue
        if case["metric"] == "ber" and case["trials"]*case["packetBits"] < case["minComparedBits"]:
            entry["reason"] = "Configured compared bits below minimum; no results accepted"
            continue
        try:
            experiment = Experiment(transmitter=transmitter, receiver=receiver,
                                    seed=case["seed"], packet_bits=case["packetBits"],
                                    signal_power=case.get("signal_power"),
                                    require_unambiguous_power=True)
            if entry["modemSourceSha256"] is None:
                entry["reason"] = "Callback source text unavailable; provenance not checked"
                continue
            result = experiment.sweep(channel=case["channel"], snr_db=case["snrDb"],
                                      trials=case["trials"]).run()
        except (ValueError, TypeError):
            entry.update(status="unsupported", reason="RF World rejected the configured modem experiment")
            continue
        except Exception:
            entry["reason"] = "RF World experiment could not complete"
            continue
        if len(result.rows) != 1:
            entry["reason"] = "Expected exactly one completed sweep point"
            continue
        row = result.rows[0]
        entry.update(trialCount=row.trials, comparedBits=row.compared_bits, trialErrors=row.trial_errors,
                     bitErrors=row.bit_errors, packetErrors=row.packet_errors)
        if row.trial_errors or row.trials != case["trials"] or row.trials < case["minTrials"] or len(result.trials) != row.trials:
            entry["reason"] = "Incomplete or invalid RF World trials; cannot verify"
            if any(t.error and "requires signal_power" in t.error for t in result.trials):
                entry["reason"] = "Variable envelope or idle leakage requires signal_power in a v2 case"
            continue
        entry["filterLatencySamples"] = result.trials[0].filter_latency_samples
        if row.compared_bits != row.trials*case["packetBits"] or row.compared_bits < case["minComparedBits"]:
            entry["reason"] = "Insufficient valid decoded bits"
            continue
        if case["metric"] == "per":
            observed = row.per
            upper = binomial_upper95(row.packet_errors,row.trials)
            method = "independent-packet-binomial-chernoff"
        elif not custom and case["channel"] == "awgn":
            observed = row.ber
            upper = binomial_upper95(row.bit_errors,row.compared_bits)
            method = "coherent-bpsk-awgn-independent-bit-binomial-chernoff"
        else:
            observed = row.ber
            upper = packet_mean_upper95([trial.bit_errors / trial.bit_count for trial in result.trials])
            method = "independent-packet-empirical-bernstein"
        entry.update(observed=observed,upper95=upper,boundMethod=method)
        if upper is None:
            entry["reason"] = "Insufficient independent packet observations for confidence bound"
        elif upper <= case["threshold"]:
            entry.update(status="passed",reason="95% upper confidence bound meets requirement")
        elif observed > case["threshold"]:
            entry.update(status="failed",reason="Observed error rate exceeds requirement")
        else:
            entry["reason"] = "Upper confidence bound exceeds requirement; insufficient evidence to pass"
    status = ("error" if any(c["status"] in ("unsupported","not checked") for c in cases)
              else "failed" if any(c["status"] == "failed" for c in cases) else "passed")
    return {
        "format": "fluxbench-modem-verification-report", "version": 5, "name": spec["name"],
        "status": status, "confidence": 0.95, "confidenceScope": "per case, not simultaneous",
        "snrReference": ("per_case" if any("signal_power" in c for c in spec["cases"]) else SNR_REFERENCE), **provenance,
        "modem": "trusted-developer-callbacks" if custom else "coherent-bpsk",
        "manifestSha256": hashlib.sha256(json.dumps(doc, sort_keys=True, separators=(",",":"), allow_nan=False).encode()).hexdigest(),
        "cases": cases,
    }


def exit_code(report):
    return {"passed": 0, "failed": 1}.get(report["status"], 2)


def write_modem_report(report, directory):
    directory = Path(directory)
    directory.mkdir(parents=True,exist_ok=True)
    if any((directory/name).exists() for name in ("report.json","junit.xml")):
        raise ValueError("Refusing to overwrite an existing report; choose a fresh output directory")
    xml = ET.Element("testsuite",name=report["name"],tests=str(len(report["cases"])),
                     failures=str(sum(c["status"]=="failed" for c in report["cases"])),
                     errors=str(sum(c["status"] in ("unsupported","not checked") for c in report["cases"])))
    for case in report["cases"]:
        node = ET.SubElement(xml,"testcase",name=case["id"],classname="fluxbench.modem")
        if case["status"] != "passed":
            ET.SubElement(node,"failure" if case["status"]=="failed" else "error",
                          message=case["reason"],type=case["status"])
    with (directory/"report.json").open("x",encoding="utf-8") as file:
        json.dump(report,file,indent=2,allow_nan=False)
        file.write("\n")
    with (directory/"junit.xml").open("xb") as file:
        ET.ElementTree(xml).write(file,encoding="utf-8",xml_declaration=True)


def run_cli(path, directory):
    source = Path(path)
    if source.stat().st_size>64*1024:
        raise ValueError("Modem verification manifest must fit in 64 KiB")
    raw=source.read_bytes()
    if len(raw)>64*1024:
        raise ValueError("Modem verification manifest must fit in 64 KiB")
    report=verify_modem_suite(json.loads(raw))
    report["manifestFileSha256"]=hashlib.sha256(raw).hexdigest()
    write_modem_report(report,directory)
    print(json.dumps(report,allow_nan=False))
    return exit_code(report)
