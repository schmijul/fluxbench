"""Independent statistical and analytic RF regression tests."""
import sys
import unittest
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import World, channels

class RFReferenceTest(unittest.TestCase):
    def test_rayleigh_qpsk_theoretical_ber(self):
        for db in (5, 10, 15):
            errors = bits_n = 0
            rng = np.random.default_rng(42)
            for _ in range(30000):
                seed = int(rng.integers(2**32))
                bits = rng.integers(0, 2, (32, 2))
                iq = (1-2*bits[:,0] + 1j*(1-2*bits[:,1])) / np.sqrt(2)
                plain = channels.Rayleigh().process(iq,sample_rate=1e6,time=0,rng=np.random.default_rng(seed))
                noisy = channels.Rayleigh(snr_db=db).process(iq,sample_rate=1e6,time=0,rng=np.random.default_rng(seed))
                equalized = noisy * np.conj(plain[0]/iq[0])
                detected = np.stack((equalized.real<0, equalized.imag<0),axis=-1)
                errors += np.count_nonzero(detected!=bits)
                bits_n += bits.size
            g = 10**(db/10)/2
            theory = .5*(1-np.sqrt(g/(1+g)))
            self.assertAlmostEqual(errors/bits_n, theory, delta=.1*theory)
            print(f"Simulated Rayleigh QPSK {db} dB BER {errors/bits_n:.6f}, theory {theory:.6f}")
    def test_awgn_fixed_default_reference(self):
        for first in (np.full(1000, .1), np.r_[np.ones(100), np.zeros(900)]):
            world = World(seed=17, trace_samples=0)
            tx, rx = world.add_radio(), world.add_radio()
            world.connect(tx, rx, channels.AWGN(10))
            tx.send(first.astype(complex))
            rx.receive(len(first))
            tx.send(np.ones(50000, dtype=complex))
            noise = rx.receive(50000) - 1
            self.assertAlmostEqual(-10*np.log10(np.mean(abs(noise)**2)), 10, delta=.1)

    def test_awgn_burst_window_and_partition(self):
        def simulate(parts, seed):
            world=World(seed=seed,trace_samples=0)
            tx=world.add_radio()
            rx=world.add_radio()
            world.connect(tx,rx,channels.AWGN(10))
            tx.send(np.ones(1000,dtype=complex))
            return np.concatenate([rx.receive(n) for n in parts])[:1000]
        noise=[]
        for seed in range(30):
            short=simulate([1000],seed)
            np.testing.assert_array_equal(short,simulate([4000],seed))
            np.testing.assert_array_equal(short,simulate([333,667,19000],seed))
            noise.extend(short-1)
        self.assertAlmostEqual(-10*np.log10(np.mean(np.abs(noise)**2)),10,delta=.1)
    def test_common_reference_clock(self):
        world=World(seed=2,trace_samples=0)
        tx=world.add_radio(frequency=2.4e9,sample_rate=1e6,clock_ppm=20)
        rx=world.add_radio(frequency=2.4e9,sample_rate=1e6)
        world.connect(tx,rx)
        tx.send(np.ones(4000,dtype=complex))
        samples=rx.receive(1000)[128:-128]
        hz=np.angle(np.mean(samples[1:]*np.conj(samples[:-1])))*rx.rate/(2*np.pi)
        self.assertAlmostEqual(hz,48000,delta=5)
        self.assertAlmostEqual(tx.rate,1000020,places=7)

    def test_fractional_clock_resampling_tone_and_partition(self):
        for ppm in (0, 20, 50):
            for f in (.2, .3, .4):
                def run(parts):
                    w=World(seed=0,trace_samples=0)
                    tx=w.add_radio(sample_rate=1e6)
                    rx=w.add_radio(sample_rate=1e6,clock_ppm=ppm,carrier_ppm=0)
                    data=np.exp(2j*np.pi*f*np.arange(20480))
                    w.connect(tx,rx)
                    tx.send(data[:10000]);tx.send(data[10000:])
                    return np.concatenate([rx.receive(n) for n in parts]), tx.rate/rx.rate
                full,ratio=run([20000])
                split,_=run([113,9887,17,9983])
                np.testing.assert_allclose(full,split,atol=1e-12)
                ref=np.exp(2j*np.pi*f*np.arange(20000)*ratio)
                # Compare interior (outside zero-extended burst start).
                evm=np.sqrt(np.mean(np.abs(full[128:-128]-ref[128:-128])**2))
                self.assertLess(evm,.001)

    def test_coherent_bpsk_rayleigh_10db(self):
        # Independent fading and noise per bit, so a binomial interval is meaningful.
        from math import sqrt
        n=20000
        errors=0
        for seed in range(n):
            plain=channels.Rayleigh().process([1],sample_rate=1e6,time=0,rng=np.random.default_rng(seed))
            noisy=channels.Rayleigh(snr_db=10).process([1],sample_rate=1e6,time=0,rng=np.random.default_rng(seed))
            errors += int((noisy[0]*np.conj(plain[0])).real<0)
        observed=errors/n; theory=.5*(1-sqrt(10/11))
        z=1.959963984540054
        d=1+z*z/n
        center=(observed+z*z/(2*n))/d
        radius=z*sqrt(observed*(1-observed)/n+z*z/(4*n*n))/d
        self.assertLessEqual(center-radius,theory)
        self.assertGreaterEqual(center+radius,theory)
        self.assertLessEqual(center-radius, .0233)
        self.assertGreaterEqual(center+radius, .0233)
        print(f"Simulated Rayleigh BPSK BER {observed:.6f}, 95% Wilson interval "
              f"[{center-radius:.6f}, {center+radius:.6f}]")

    def test_legacy_and_fixed_reference_fork(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            config=Path(d)/"old.json"
            w=World(seed=7, trace_samples=0)
            tx=w.add_radio(name="tx", clock_ppm=20)
            rx=w.add_radio(name="rx")
            w.connect(tx,rx,channels.Rician(snr_db=10))
            w.save(config)
            saved=json.loads(config.read_text())
            self.assertEqual(saved["format"],"fluxbench.world.v3")
            saved["format"]="fluxbench.world.v1"
            saved.pop("resampling")
            for cfg in saved["radios"].values():
                cfg.pop("carrier_ppm")
            for link in saved["links"]:
                link["channel"].pop("snr_mode")
                link["channel"].pop("signal_power")
            config.write_text(json.dumps(saved))
            old=World.load(config)
            self.assertEqual(old.resampling,"linear")
            self.assertEqual(old["tx"]._device.to_dict()["carrier_ppm"],0)
            self.assertEqual(old._links[0].channel.to_dict()["snr_mode"],"instantaneous")
            tx.send(np.ones(4000,dtype=complex))
            rx.receive(1000)
            fork=w.fork()
            np.testing.assert_array_equal(rx.receive(1000),fork["rx"].receive(1000))
