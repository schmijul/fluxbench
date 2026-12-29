"""Simulated RF reference checks for R-01 through R-03."""
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from fluxbench import World, channels


class ReferenceTests(unittest.TestCase):
    def test_energy_units(self):
        script = """
          import {displaySnr, internalSnr} from './dist/studio/ber-theory.mjs';
          import {defaults, simulate} from './dist/studio/ofdm.mjs';
          const rows=[];
          for (const modulation of [2,4,16,64,256]) {
            const frame=simulate({...defaults,modulation,channel:'awgn',snr:9});
            const samples=frame.config.fft/(frame.carriers.length+frame.pilots.length);
            for (const unit of ['snr','esn0','ebn0']) {
              const db=displaySnr(frame.metrics.snr,modulation,unit,samples);
              rows.push([modulation,samples,unit,db,internalSnr(db,modulation,unit,samples)]);
            }
          }
          console.log(JSON.stringify(rows));
        """
        rows = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", script], cwd=ROOT))
        self.assertEqual(len(rows), 15)
        for modulation, samples, unit, db, es in rows:
            expected = 9 - 10 * math.log10(dict(snr=samples, esn0=1, ebn0=math.log2(modulation))[unit])
            self.assertAlmostEqual(db, expected, places=12)
            self.assertAlmostEqual(es, 9, places=12)
            actual = channels.convert_snr(9, modulation, "esn0", unit, samples)
            self.assertAlmostEqual(actual, db, places=12)
            self.assertAlmostEqual(channels.convert_snr(db, modulation, unit, "esn0", samples), 9, places=12)

    def test_emitted_noise_power(self):
        script = """
          import {simulate} from './dist/studio/ofdm.mjs';
          const rows=[];
          for (const guard of [0,.1,.25]) {
            const {tx,rx,carriers,pilots}=simulate({fft:256,modulation:4,symbols:800,
                                                    guard,cp:0,channel:'awgn',snr:9});
            const signal=tx.reduce((sum,v)=>sum+v*v,0);
            const noise=tx.reduce((sum,v,i)=>sum+(v-rx[i])**2,0);
            rows.push([carriers.length+pilots.length,10*Math.log10(signal/noise)]);
          }
          console.log(JSON.stringify(rows));
        """
        rows = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", script], cwd=ROOT))
        self.assertEqual(len(rows), 3)
        for active, measured in rows:
            expected = channels.convert_snr(9, 4, "esn0", "snr", 256/active)
            self.assertAlmostEqual(measured, expected, delta=.05)
            tx = np.full(200000, .25, complex)
            rx = channels.AWGN(expected).process(tx, sample_rate=1, time=0, rng=np.random.default_rng(0))
            observed = 10*np.log10(np.mean(abs(tx)**2)/np.mean(abs(rx-tx)**2))
            self.assertAlmostEqual(observed, expected, delta=.05)

    def test_catalog(self):
        from rf_catalog import catalog
        rows = list(catalog())
        expected = {(channel, modem, db)
                    for channel in ("AWGN", "Rayleigh", "Rician", "Nakagami")
                    for modem in ("BPSK", "QPSK", "16-QAM", "64-QAM", "256-QAM", "FSK", "OFDM")
                    for db in (0, 5)}
        self.assertEqual({row[:3] for row in rows}, expected)
        for channel, modem, db, observed, theory, lo, hi in rows:
            print(f"Simulated {channel} {modem} Eb/N0 {db} dB BER {observed:.7f} "
                  f"theory {theory:.7f} simultaneous 95% [{lo:.7f}, {hi:.7f}]")
            with self.subTest(channel=channel, modem=modem, ebn0=db):
                self.assertTrue(lo <= theory <= hi)
                self.assertTrue(0 < observed < .5)

    def test_adjacent(self):
        for offset, rate in ((700000, 1e6), (-700000, 1e6), (700000, 2e6), (300000, 1e6)):
            with self.subTest(offset=offset, rate=rate):
                world = World()
                tx = world.add_radio(name="tx", frequency=1e9+offset, sample_rate=rate)
                rx = world.add_radio(name="rx", frequency=1e9, sample_rate=1e6)
                world.connect(tx, rx)
                sign = np.sign(offset)
                # Retain +0.35 MHz and reject +0.6 MHz (would alias to -0.4).
                t = np.arange(int(rate * .01)) / rate
                iq = sum(a * np.exp(2j*np.pi*(f*sign-offset)*t)
                         for a, f in ((.25, 350000), (.75, 600000)))
                tx.send(iq[:5000])
                tx.send(iq[5000:])
                other = world.fork()["rx"]
                out = rx.receive(10000)
                np.testing.assert_allclose(out, np.concatenate([other.receive(n) for n in (33, 4967, 5000)]),
                                           atol=1e-12, rtol=0)
                expected = .25 * np.exp(2j*np.pi*.35*sign*np.arange(10000))
                np.testing.assert_allclose(out[128:-128], expected[128:-128], atol=1e-4, rtol=0)
                self.assertAlmostEqual(np.mean(abs(out[128:-128])**2), .25**2, delta=1e-5)

    def test_flat_spectrum_and_replay(self):
        w = World()
        tx = w.add_radio(name="tx", frequency=1e9+700000)
        rx = w.add_radio(name="rx", frequency=1e9)
        w.connect(tx, rx)
        with tempfile.TemporaryDirectory() as d:
            config = json.loads(w.save(Path(d) / "rf.json").read_text())
        old = dict(config)
        old.pop("spectral_overlap", None)
        data = np.random.default_rng(0).standard_normal(100000)
        for world, fraction in ((w, .3), (World.from_dict(config), .3), (World.from_dict(old), 0)):
            world["tx"].send(data)
            power = np.mean(abs(world["rx"].receive(len(data)))**2)
            self.assertAlmostEqual(power, fraction, delta=.01)
