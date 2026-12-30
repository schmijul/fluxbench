import json
from pathlib import Path
import tempfile
import unittest
import os
import subprocess
import sys
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("Alignment requires NumPy")

from fluxbench.instruments import Recording
from fluxbench import validation, studio

class RecordingAlignmentTests(unittest.TestCase):
    def setUp(self):
        self.rate = 1e6
        self.n = 8192
        rng = np.random.default_rng(20261225)
        freq = np.fft.fftfreq(self.n)
        bins = rng.normal(size=self.n) + 1j*rng.normal(size=self.n)
        bins[abs(freq) > .35] = 0
        self.a = np.fft.ifft(bins)
        self.a *= .15 / np.std(self.a)
        self.freq = freq
        self.delay = 7.37
        self.cfo = 2345.67
        # Independently generate exact fractional delay from Fourier shift theorem.
        shifted = np.fft.ifft(np.fft.fft(self.a)*np.exp(-2j*np.pi*freq*self.delay))
        self.b = shifted * 1.12 * np.exp(1j*(.37+2*np.pi*self.cfo*np.arange(self.n)/self.rate))
    def record(self, samples):
        return Recording(samples, self.rate, 915e6, 12, "synthetic")
    def test_fractional_delay_and_explicit_corrections(self):
        old = validation.compare_recordings(self.record(self.b), self.record(self.a))
        self.assertGreater(old["evm_pct"], 100)
        report = validation.align_recordings(self.record(self.b), self.record(self.a),
            max_delay_samples=15, max_cfo_hz=10000, corrections=("delay","cfo","phase","gain"))
        self.assertLess(abs(report["estimated"]["delay_samples"]-self.delay), .02)
        self.assertLess(abs(report["estimated"]["cfo_hz"]-self.cfo), 5)
        self.assertLess(abs(report["estimated"]["gain_db"]-20*np.log10(1.12)), .03)
        self.assertLess(abs(report["estimated"]["phase_deg"]-.37*180/np.pi), .1)
        self.assertLess(report["corrected_evm_pct"], .5)
        self.assertGreater(report["raw_evm_pct"], 100)
        self.assertIsNone(report["passed"])
        json.dumps(report, allow_nan=False)
        disabled = validation.align_recordings(self.record(self.b), self.record(self.a),
            max_delay_samples=15, max_cfo_hz=10000, corrections=())
        self.assertEqual(disabled["raw_evm_pct"],disabled["corrected_evm_pct"])
        self.assertFalse(any(disabled["removed"].values()))
    def test_periodic_waveform_fails_closed(self):
        tone = np.exp(2j*np.pi*.1*np.arange(self.n))
        with self.assertRaisesRegex(ValueError,"ambiguous"):
            validation.align_recordings(self.record(tone), self.record(tone),
                max_delay_samples=15,max_cfo_hz=10000,corrections=("delay",))
    def test_sigmf_roundtrip_preserves_all_fields_and_samples(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp)/"source.sigmf-data"
            dst = Path(tmp)/"new.sigmf-data"
            raw = (self.a.astype("<c8")).tobytes()
            src.write_bytes(raw)
            metadata = {"global":{"core:datatype":"cf32_le","core:version":"1.0.0",
                "core:sample_rate":self.rate,"custom:gain":12},
                "captures":[{"core:sample_start":0,"core:frequency":915e6,"custom:gain":12}],
                "annotations":[{"core:sample_start":10,"core:sample_count":24,"custom:note":"fixture"}]}
            src.with_suffix(".sigmf-meta").write_text(json.dumps(metadata))
            samples, info = studio.read_sigmf(src)
            studio.write_iq(dst,samples,sigmf_metadata=info)
            self.assertEqual(dst.read_bytes(),raw)
            self.assertEqual(json.loads(dst.with_suffix(".sigmf-meta").read_text()), metadata)

    def test_recording_save_keeps_nominal_frequency_gain(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"from-recording.sigmf-data"
            self.record(self.a).save(path)
            _,meta=studio.read_sigmf(path)
            self.assertEqual(meta["captures"][0]["core:frequency"],915e6)
            self.assertEqual(meta["captures"][0]["fluxbench:rx_gain_db"],12)

    def test_ci16_and_hash_roundtrip_and_modified_data_rejected(self):
        import hashlib
        with tempfile.TemporaryDirectory() as tmp:
            src=Path(tmp)/"source.sigmf-data"; dst=Path(tmp)/"dest.sigmf-data"
            raw=np.asarray([123,-456]*5000,dtype="<i2").tobytes()
            src.write_bytes(raw)
            metadata={"global":{"core:datatype":"ci16_le","core:version":"1.0.0","core:sample_rate":1e6,
                                "core:sha512":hashlib.sha512(raw).hexdigest()},
                "captures":[{"core:sample_start":0}],"annotations":[{"core:sample_start":10,"core:sample_count":10}]}
            src.with_suffix(".sigmf-meta").write_text(json.dumps(metadata))
            samples, info=studio.read_sigmf(src)
            studio.write_iq(dst,samples,sigmf_metadata=info)
            self.assertEqual(dst.read_bytes(),raw)
            samples[0]=0j
            with self.assertRaisesRegex(ValueError,"digest"):
                studio.write_iq(Path(tmp)/"bad.sigmf-data",samples,sigmf_metadata=info)
            self.assertFalse((Path(tmp)/"bad.sigmf-data").exists())

    def test_explicit_window_cli_and_negative_delay_cfo(self):
        delay,cfo=-4.41,-1302.52
        shifted=np.fft.ifft(np.fft.fft(self.a)*np.exp(-2j*np.pi*self.freq*delay))
        b=shifted*.9*np.exp(1j*(-.28+2*np.pi*cfo*np.arange(self.n)/self.rate))
        with tempfile.TemporaryDirectory() as tmp:
            actual=Path(tmp)/"actual.cf32"; ref=Path(tmp)/"ref.cf32"
            actual.write_bytes(b.astype("<c8").tobytes());ref.write_bytes(self.a.astype("<c8").tobytes())
            repo=Path(__file__).resolve().parents[2]
            args=[sys.executable,"-m","fluxbench.validation",str(actual),str(ref),
                  "--sample-rate","1000000","--center-frequency","915000000",
                  "--start","0","--count",str(self.n),"--max-delay","10","--max-cfo","10000",
                  "--remove","delay","cfo","phase","gain"]
            proc=subprocess.run(args,env={**os.environ,"PYTHONPATH":str(repo/"python")},capture_output=True,text=True)
            self.assertEqual(proc.returncode,0,proc.stderr)
            report=json.loads(proc.stdout)
            self.assertLess(abs(report["estimated"]["delay_samples"]-delay),.02)
            self.assertLess(abs(report["estimated"]["cfo_hz"]-cfo),5)
            self.assertLess(report["corrected_evm_pct"],.5)
            self.assertIsNone(report["passed"])
            self.assertFalse(report["hardware_validated"])

    def test_sparse_periodic_sample_stimulus_has_ambiguous_cfo(self):
        # Distinct delay peak but repeated time-grid pulses alias CFO.
        signal=np.zeros(self.n,dtype=np.complex128)
        signal[::128]=.5
        with self.assertRaisesRegex(ValueError,"ambiguous"):
            validation.align_recordings(self.record(signal),self.record(signal),
                max_delay_samples=8,max_cfo_hz=20000,corrections=("cfo",))
