import json
from pathlib import Path
import sys
import unittest
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires the NumPy extra")
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"python"))
from fluxbench import Experiment, channels

def tdl_factory(*, snr_db, doppler_hz):
    return channels.TDLProfile("TDL-C", delay_spread=10e-6, doppler_hz=doppler_hz)

class OpenSweepTests(unittest.TestCase):
    def test_channels_axes_replay_parallel_order(self):
        exp=Experiment(seed=9,packet_bits=64,sample_rate=100000)
        exp.sweep(channel=[channels.Nakagami(),tdl_factory],snr_db=[0,20],
                  carrier_offset_hz=[0,100],doppler_hz=[0,10],trials=3,
                  random_start_s=.001)
        one=exp.run(processes=1)
        self.assertEqual(one.to_json(),exp.run(processes=4).to_json())
        self.assertEqual(len(one.rows),16)
        self.assertTrue(all(t.error is None and t.bit_count == 64 for t in one.trials))
        self.assertEqual(one.to_dict()["schemaVersion"],6)
        self.assertEqual(one.requested_trials,3)
        for t in one.trials:
            self.assertEqual(exp.replay(t),t)
        exp.sweep(channel=[tdl_factory,channels.Nakagami()],snr_db=[20,0],
                  carrier_offset_hz=[100,0],doppler_hz=[10,0],trials=3,
                  random_start_s=.001)
        rev=exp.run()
        self.assertEqual({(t.point,t.trial):t for t in one.trials},
                         {(t.point,t.trial):t for t in rev.trials})

    def test_early_stop_and_errors(self):
        exp=Experiment(seed=42,packet_bits=64).sweep(snr_db=-20,trials=50,stop_after_errors=4)
        one=exp.run()
        self.assertLess(one.rows[0].trials,50)
        self.assertEqual(one.stop_after_errors,4)
        self.assertEqual(one.requested_trials,50)
        self.assertGreaterEqual(one.rows[0].bit_errors,4)
        self.assertEqual(one.to_json(),exp.run(processes=4).to_json())
        def invalid(_):
            raise RuntimeError("fail")
        bad=Experiment(receiver=invalid).sweep(trials=4)
        self.assertTrue(all(t.error is not None for t in bad.run().trials))
        with self.assertRaises((ValueError,TypeError)):
            bad.run(processes=4)

    def test_explicit_unsupported_and_immutable_factory(self):
        exp=Experiment(seed=3)
        with self.assertRaises(ValueError):
            exp.sweep(channel="awgn",doppler_hz=1)
        with self.assertRaises(TypeError):
            exp.sweep(channel=channels.MeasuredImpulse([1]))
        model=channels.Nakagami(m=2)
        exp.sweep(channel=model,snr_db=20,trials=2)
        first=exp.run()
        model._config["m"]=8
        self.assertEqual(exp.run(),first)
        exp.sweep(channel=lambda: channels.TDLProfile("TDL-C"),snr_db=10,trials=2)
        self.assertTrue(all(t.error is None for t in exp.run().trials))

    def test_explicit_cfo_measurement(self):
        measurements=[]
        def receiver(iq):
            measurements.append(np.angle(np.mean(iq[1:]*np.conj(iq[:-1])))*100000/(2*np.pi))
            return np.zeros(iq.size,dtype=np.uint8)
        exp=Experiment(transmitter=lambda bits: np.ones(bits.size),
                       receiver=receiver,packet_bits=128,sample_rate=100000)
        result=exp.sweep(channel="awgn",snr_db=300,carrier_offset_hz=[-1000,1000],
                         trials=1).run()
        self.assertTrue(all(t.error is None for t in result.trials))
        np.testing.assert_allclose(measurements,[-1000,1000],atol=1e-8)
