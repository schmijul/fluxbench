import hashlib
import functools
import inspect
import json
from pathlib import Path
import platform
import sys
import unittest
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("requires NumPy")
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"python"))
import fluxbench
from fluxbench import Experiment
from fluxbench.modem_verification import verify_modem_suite

def tx(bits):
    return .5-bits

def rx(iq):
    return iq.real<0

def rx_invert(iq):
    return iq.real>=0

def expected_hash(*callbacks):
    digest=hashlib.sha256()
    for callback in callbacks:
        src=inspect.getsource(callback).encode("utf-8")
        digest.update(len(src).to_bytes(8,"big"))
        digest.update(src)
    return digest.hexdigest()

class ProvenanceTests(unittest.TestCase):
    def test_sweep_report_versions_and_callback_hash(self):
        exp=Experiment(transmitter=tx,receiver=rx).sweep(snr_db=[5,10],trials=2)
        result=exp.run()
        report=result.to_dict()
        self.assertEqual(report["schemaVersion"],6)
        self.assertEqual(report["snrReference"], "mean_active_signal_power")
        self.assertEqual(report["tools"],{"fluxbench":fluxbench.__version__,"python":platform.python_version(),"numpy":np.__version__})
        self.assertEqual(report["modemSourceSha256"],expected_hash(tx,rx))
        self.assertEqual(report["modemSourceSha256Scope"],"selected-callback-source-text-only")
        self.assertEqual(result.to_json(),exp.run(processes=4).to_json())
        self.assertEqual(exp.replay(result.trials[0]),result.trials[0])
        other=Experiment(transmitter=tx,receiver=rx_invert).run().to_dict()
        self.assertNotEqual(report["modemSourceSha256"],other["modemSourceSha256"])

    def test_unavailable_source_stays_null(self):
        # A functools.partial does not have retrievable callback source.
        generated=functools.partial(tx)
        report=Experiment(transmitter=generated,receiver=rx).sweep(trials=1).run().to_dict()
        self.assertIsNone(report["modemSourceSha256"])
        self.assertEqual(report["modemSourceSha256Scope"],"unavailable")

    def test_modem_report_same_versions_and_hash(self):
        path=Path(__file__).resolve().parents[2]/"examples/verification/bpsk-modem-suite.json"
        spec=json.loads(path.read_text())
        spec["cases"][0].update(trials=2,minTrials=2,packetBits=8)
        report=verify_modem_suite(spec,transmitter=tx,receiver=rx)
        self.assertEqual(report["version"],5)
        self.assertEqual(report["snrReference"], "mean_active_signal_power")
        self.assertEqual(report["tools"],{"fluxbench":fluxbench.__version__,"python":platform.python_version(),"numpy":np.__version__})
        self.assertEqual(report["cases"][0]["modemSourceSha256"],expected_hash(tx,rx))
        self.assertEqual(report["cases"][0]["modemSourceSha256Scope"],"selected-callback-source-text-only")
