import copy
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
import numpy as np

from fluxbench.modem_verification import (
    binomial_upper95, packet_mean_upper95, verify_modem_suite, exit_code,
)

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "examples/verification/bpsk-modem-suite.json"


def transmit(bits):
    return (0.5 - bits).astype(np.complex128)


def receive(iq):
    return iq.real < 0


def receive_degraded(iq):
    # Coherent receiver phase error gives exactly 1 dB loss in decision SNR.
    phase = math.acos(10**(-1/20))
    return (iq * np.exp(1j*phase)).real < 0


class ModemVerificationTests(unittest.TestCase):
    def suite(self):
        return json.loads(FIXTURE.read_text())

    def cli(self, doc):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/"suite.json"
            path.write_text(json.dumps(doc))
            out=Path(temp)/"evidence"
            env={**os.environ,"PYTHONPATH":str(ROOT/"python"),"PYTHONDONTWRITEBYTECODE":"1"}
            proc=subprocess.run([sys.executable,"-m","fluxbench","verify",str(path),"--out",str(out)],
                                env=env,capture_output=True,text=True,timeout=60)
            report=json.loads((out/"report.json").read_text())
            self.assertEqual(report,json.loads(proc.stdout))
            xml=ET.parse(out/"junit.xml").getroot()
            return proc.returncode,report,xml

    def test_exact_zero_events_and_conservative_packet_means(self):
        self.assertAlmostEqual(binomial_upper95(0,1000),1-0.05**(1/1000))
        self.assertGreater(binomial_upper95(10,1000),0.01)
        self.assertEqual(binomial_upper95(100,100),1)
        self.assertIsNone(packet_mean_upper95([0]))
        self.assertGreater(packet_mean_upper95([0]*100),0)

    def test_actual_cli_repeats_twenty_seeds_and_one_db_degradation(self):
        for seed in range(20):
            spec=self.suite()
            spec["cases"][0]["seed"]=seed
            code,report,xml=self.cli(spec)
            case=report["cases"][0]
            self.assertEqual(code,0,case)
            self.assertLessEqual(case["upper95"],0.004)
            self.assertEqual(case["comparedBits"],16*8192)
            self.assertEqual(xml.get("errors"),"0")
            self.assertEqual(xml.get("failures"),"0")
        spec["cases"][0]["snrDb"]-=1
        code,report,xml=self.cli(spec)
        self.assertEqual(code,1,report)
        self.assertGreater(report["cases"][0]["observed"],0.004)
        self.assertEqual(xml.get("failures"),"1")
        # Independent coherent BPSK theory predicts that the target separates
        # these two operating points.
        self.assertLess(0.5*math.erfc(math.sqrt(10**0.6)),0.004)
        self.assertGreater(0.5*math.erfc(math.sqrt(10**0.5)),0.004)

    def test_insufficient_zero_errors_and_unsupported_fail_closed(self):
        spec=self.suite()
        spec["cases"][0].update(snrDb=100,trials=1,minTrials=1,packetBits=8,threshold=1e-6)
        code,report,xml=self.cli(spec)
        self.assertEqual(code,2)
        self.assertEqual(report["cases"][0]["bitErrors"],0)
        self.assertEqual(report["cases"][0]["status"],"not checked")
        self.assertEqual(xml.get("errors"),"1")
        spec["cases"][0].update(minTrials=2)
        self.assertEqual(self.cli(spec)[0],2)
        spec["cases"][0].update(channel="unknown",minTrials=1)
        code,report,xml=self.cli(spec)
        self.assertEqual(code,2)
        self.assertEqual(report["cases"][0]["status"],"unsupported")
        self.assertEqual(xml.get("errors"),"1")

    def test_custom_callbacks_and_independent_packet_gate(self):
        spec=self.suite()
        spec["cases"][0].update(metric="per",packetBits=1,trials=10000,minTrials=10000,
                                threshold=0.0048)
        good=verify_modem_suite(spec,transmitter=transmit,receiver=receive)
        bad=verify_modem_suite(spec,transmitter=transmit,receiver=receive_degraded)
        self.assertEqual(exit_code(good),0,good)
        self.assertEqual(exit_code(bad),1,bad)
        self.assertNotEqual(good["cases"][0]["modemSourceSha256"],bad["cases"][0]["modemSourceSha256"])
        self.assertEqual(good["cases"][0]["boundMethod"],"independent-packet-binomial-chernoff")
        self.assertAlmostEqual(20*math.log10(math.cos(math.acos(10**(-1/20)))),-1)

    def test_manifest_cannot_import_code_and_bad_decoder_cannot_pass(self):
        spec=self.suite()
        spec["cases"][0]["module"]="untrusted.py"
        with self.assertRaises(ValueError):
            verify_modem_suite(spec)
        del spec["cases"][0]["module"]
        spec["cases"][0].update(trials=2,minTrials=2,packetBits=8)
        def wrong_shape(iq):
            return iq[:1]
        bad=verify_modem_suite(spec,transmitter=transmit,receiver=wrong_shape)
        self.assertEqual(exit_code(bad),2)
        self.assertGreater(bad["cases"][0]["trialErrors"],0)


if __name__ == "__main__":
    unittest.main()
