"""Independent time-domain and analytic fractional-delay acceptance."""
import sys
import unittest
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"python"))
from fluxbench import World, channels

class BandlimitedDelayTests(unittest.TestCase):
    def test_fractional_delay_theory_and_partition(self):
        rate=1e6
        n=1024
        for frac in np.linspace(0,1,101):
            for f in (.2,.3,.4):
                signal=np.exp(2j*np.pi*f*np.arange(n))
                delay=3+frac
                line=channels.TappedDelayLine([delay/rate],[1])
                self.assertEqual(line.latency_samples,64)
                rng=np.random.default_rng(42)
                full=line.process(signal,sample_rate=rate,time=0,rng=rng)
                line=channels.from_dict(line.to_dict())
                split=np.concatenate([line.process(signal[a:b],sample_rate=rate,time=a/rate,rng=rng)
                    for a,b in [(0,1),(1,113),(113,600),(600,n)]])
                np.testing.assert_allclose(full,split,rtol=0,atol=1e-12)
                expected=np.exp(2j*np.pi*f*(np.arange(n)-delay-line.latency_samples))
                evm=np.sqrt(np.mean(np.abs(full[140:]-expected[140:])**2))
                self.assertLess(evm,.001)
    def test_boundaries_and_tail(self):
        line=channels.TappedDelayLine([.5],[1],interpolation="bandlimited")
        rate=1
        rng=np.random.default_rng(0)
        first=line.process([1],sample_rate=rate,time=0,rng=rng)
        tail=line.process(np.zeros(line.tail_samples(rate)),sample_rate=rate,time=1,rng=rng)
        self.assertEqual(len(first),1)
        self.assertEqual(len(tail),129)
        kernel=np.concatenate([first,tail])
        self.assertAlmostEqual(kernel.real.sum(),1,places=12)
        self.assertTrue(np.all(line.process(np.zeros(10),sample_rate=rate,time=130,rng=rng)==0))
    def test_default_and_roundtrip_modes(self):
        base=channels.TappedDelayLine([.5],[1])
        self.assertEqual(base.latency_samples,64)
        base=channels.TappedDelayLine([.5],[1],interpolation="linear")
        self.assertEqual(base.latency_samples,0)
        np.testing.assert_array_equal(base.process([1,0,0],sample_rate=1,time=0,rng=np.random.default_rng(0)),[.5,.5,0])
        self.assertEqual(channels.from_dict(base.to_dict()).latency_samples,0)
        with self.assertRaises(ValueError): channels.TappedDelayLine([1],[1],interpolation="unsupported")

    def test_world_fork_reset_and_save(self):
        import tempfile
        rate=1e6
        data=np.exp(2j*np.pi*.4*np.arange(2048))
        world=World(seed=73,trace_samples=0)
        tx=world.add_radio(name="tx",sample_rate=rate)
        rx=world.add_radio(name="rx",sample_rate=rate)
        channel=channels.TappedDelayLine([0,2.27/rate],[.4,.7j],interpolation="bandlimited")
        world.connect(tx,rx,channel)
        tx.send(data)
        first=rx.receive(77)
        fork=world.fork()
        rest=rx.receive(1971)
        np.testing.assert_array_equal(rest,fork["rx"].receive(1971))
        expected=(.4+.7j*np.exp(-2j*np.pi*.4*2.27))*np.exp(2j*np.pi*.4*(np.arange(2048)-64))
        self.assertLess(np.linalg.norm(np.concatenate([first,rest])[140:]-expected[140:])/np.linalg.norm(expected[140:]),.001)
        world.reset()
        tx.send(data)
        np.testing.assert_array_equal(rx.receive(2048),np.concatenate([first,rest]))
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/"world.json"
            world.save(path)
            replay=World.load(path,trace_samples=0)
            replay["tx"].send(data)
            np.testing.assert_array_equal(replay["rx"].receive(2048),np.concatenate([first,rest]))

    def test_gap_and_derived_profile(self):
        rate=1e6
        rng=np.random.default_rng(42)
        signal=np.ones(100,dtype=complex)
        a=channels.TappedDelayLine([1.37/rate],[1],interpolation="bandlimited")
        b=channels.from_dict(a.to_dict())
        combined=np.concatenate([signal,np.zeros(12),signal])
        full=a.process(combined,sample_rate=rate,time=0,rng=rng)
        np.testing.assert_allclose(b.process(signal,sample_rate=rate,time=0,rng=rng),full[:100],rtol=0,atol=1e-12)
        np.testing.assert_allclose(b.process(signal,sample_rate=rate,time=112/rate,rng=rng),full[112:],rtol=0,atol=1e-12)
        for channel in (
            channels.Rayleigh(interpolation="bandlimited",delay_spread=100e-9),
            channels.Rician(interpolation="bandlimited",delay_spread=100e-9),
            channels.TDLProfile("TDL-C",interpolation="bandlimited"),
            channels.FreeSpace(100,915e6,interpolation="bandlimited")):
            duplicate=channels.from_dict(channel.to_dict())
            self.assertEqual(duplicate.latency_samples,64)
            self.assertEqual(duplicate.to_dict(),channel.to_dict())
            full=channel.process(signal,sample_rate=rate,time=0,rng=np.random.default_rng(42))
            rng2=np.random.default_rng(42)
            split=np.concatenate([duplicate.process(signal[:30],sample_rate=rate,time=0,rng=rng2),
                duplicate.process(signal[30:],sample_rate=rate,time=30/rate,rng=rng2)])
            np.testing.assert_allclose(full,split,rtol=0,atol=1e-12)
