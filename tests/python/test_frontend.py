"""Analytic reference checks for RF noise, PA and deterministic OFDM replay."""

from dataclasses import replace
import math
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "python"))
from fluxbench import Recording, run_ofdm
from fluxbench.frontend import (Blocker, FrontEnd, PACurve, cascade, measure_noise_figure,
                                noise_figure_y_factor, noise_power_dbm, run_frontend)

CFG = dict(sampleRate=1e6)
STAGE = FrontEnd(drive_dbm=-10, path_loss_db=20, gain_db=10, full_scale_dbm=0,
                 noise_figure_db=3, noise_seed=77)
PA = PACurve(((-30, -10, 170), (-10, 6, -170), (0, 7, -150)), "Synthetic CW")


class NoiseTest(unittest.TestCase):
    def test_friis_cascade(self):
        # A matched attenuator at 290 K before an LNA adds its loss to NF.
        front = cascade([(-3, 3), (20, 1)])
        self.assertAlmostEqual(front["gainDb"], 17)
        self.assertAlmostEqual(front["noiseFigureDb"], 4)
        after = cascade([(20, 1), (-3, 3)])
        expected = 10 * math.log10(10**.1 + (10**.3 - 1) / 100)
        self.assertAlmostEqual(after["noiseFigureDb"], expected)
        self.assertAlmostEqual(after["stages"][0]["cumulativeNoiseFigureDb"], 1)
        for invalid in ([], [(1, -3)], [(200, 1), (200, 1)]):
            with self.assertRaises(ValueError):
                cascade(invalid)

    def test_available_noise_at_290_k(self):
        self.assertAlmostEqual(noise_power_dbm(1, 0), -173.97518719422808)
        self.assertAlmostEqual(noise_power_dbm(20e6, 5), -95.964887, places=5)
        # 2x receiver factor adds 290 K at the input, independent of source temp.
        self.assertAlmostEqual(noise_power_dbm(1e6, 10 * math.log10(2), 20),
                               noise_power_dbm(1e6, 0, 310))

    def test_known_enr_and_temperature(self):
        # A 10 dB difference means Y=10. For F=2 a source with ENR=18 suffices.
        self.assertAlmostEqual(noise_figure_y_factor(-70, -80, 10 * math.log10(18)),
                               10 * math.log10(2))
        # Nonstandard cold temperature and a known receiver temperature.
        cold, receiver, excess = 260, 100, 25
        y = 1 + excess * 290 / (cold + receiver)
        self.assertAlmostEqual(noise_figure_y_factor(-60 + 10 * math.log10(y), -60,
                                                    10 * math.log10(excess), cold_k=cold),
                               10 * math.log10(1 + receiver / 290))
        with self.assertRaises(ValueError):
            noise_figure_y_factor(-70, -70, 10)
        with self.assertRaises(ValueError):
            noise_figure_y_factor(-40, -70, 10)

    def test_recording_y_factor_and_uncertainty(self):
        cold = Recording([0.01, -0.01j], 20e6, 915e6, 12, "Synthetic")
        hot = replace(cold, samples=[0.01 * math.sqrt(10), -0.01j * math.sqrt(10)])
        args = dict(enr_db=10 * math.log10(18), reference="Synthetic", cold_u_k=0,
                    enr_u_db=.2, ratio_u_db=.1)
        result = measure_noise_figure(hot, cold, **args)
        self.assertAlmostEqual(result["noiseFigureDb"], 10 * math.log10(2))
        self.assertAlmostEqual(result["standardUncertaintyDb"], math.hypot(.2, 1 / 9))
        for bad in (replace(hot, frequency=1e9), replace(hot, gain=10),
                    replace(hot, samples=[1j]), replace(hot, rate=1e6)):
            with self.assertRaises(ValueError):
                measure_noise_figure(bad, cold, **args)

    def test_complex_gaussian_power_and_reference_planes(self):
        # The received signal is below thermal noise. Both I and Q contribute.
        source = replace(STAGE, drive_dbm=-180, full_scale_dbm=-90, clip=False)
        result = source.analyze([1j] * 65536, CFG)
        self.assertAlmostEqual(result["desiredInputDbm"], -200)
        for channel in ("real", "imag"):
            component = [getattr(x, channel) for x in result["samples"]]
            power = sum(v*v for v in component) / len(component)
            expected = result["noiseInputDbm"] + source.gain_db - source.full_scale_dbm
            self.assertAlmostEqual(10 * math.log10(2 * power), expected, delta=.08)


class FrontEndTest(unittest.TestCase):
    def test_pa_interpolation_across_wrap(self):
        self.assertAlmostEqual(abs(PA.transfer(-10)), 10 ** (16 / 20))
        self.assertAlmostEqual(abs(PA.transfer(-80)), 10)
        self.assertAlmostEqual(PA.transfer(-20).real, -10 ** (18 / 20))
        self.assertAlmostEqual(PA.transfer(-20).imag, 0)
        self.assertAlmostEqual(abs(PA.transfer(0)), 10 ** (7 / 20))
        with self.assertRaisesRegex(ValueError, "Peak exceeds"):
            PA.transfer(0.1)
        s = replace(STAGE, pa=PA, drive_dbm=-20)
        result = s.analyze([1, 1j, -1, -1j], CFG)
        self.assertAlmostEqual(result["paOutputDbm"], -2)
        self.assertAlmostEqual(result["desiredInputDbm"], -22)
        self.assertAlmostEqual(result["samples"][0].real, -10 ** (-12 / 20), delta=.0001)
        self.assertEqual(result["belowTableSamples"], 0)
        self.assertEqual(s.analyze([1e-4, 1], CFG)["belowTableSamples"], 1)

    def test_csv_and_invalid_characterization(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "pa.csv"
            path.write_text("input_dbm,output_dbm,phase_deg\n-30,-10,170\n-10,6,-170\n0,7,-150\n")
            self.assertEqual(PACurve.from_csv(path, reference=PA.reference), PA)
            path.write_text("watts,watts,rad\n1,2,0\n")
            with self.assertRaises(ValueError):
                PACurve.from_csv(path, reference="Synthetic")
        for rows in ([], [(1, 2, 0)], [(1, 2, 0), (1, 4, 1)], [(1, 0, 0), (2, math.nan, 3)]):
            with self.assertRaises(ValueError):
                PACurve(rows, "Synthetic")

    def test_repeatable_blocker_phase_and_adc_overload(self):
        tx = [1] * 4
        tones = (Blocker(-250000, -10, 90),)
        model = replace(STAGE, blockers=tones, clip=False)
        base = STAGE(tx, CFG)
        distorted = model(tx, CFG)
        self.assertEqual(distorted, model(tx, CFG))
        for a, b, delta in zip(base, distorted, (1j, 1, -1j, -1)):
            self.assertAlmostEqual(abs(b - a - delta), 0)
        clipped = replace(model, clip=True).analyze(tx, CFG)
        self.assertGreaterEqual(clipped["adcOverloads"], 1)
        self.assertEqual(clipped["samples"][1].real, 1.0)
        self.assertGreater(clipped["peakComponentBeforeClip"], 1.0)

    def test_invalid_budget_and_waveforms(self):
        for args in (dict(noise_figure_db=-1), dict(clip=0), dict(blockers=[{}]),
                     dict(path_loss_db=math.nan), dict(noise_seed=False)):
            with self.assertRaises(ValueError):
                replace(STAGE, **args)
        for samples in ([], [0j], [math.nan]):
            with self.assertRaises(ValueError):
                STAGE(samples, CFG)
        with self.assertRaisesRegex(ValueError, "blocker offsets"):
            replace(STAGE, blockers=[Blocker(5e5, -10)])([1], CFG)

    def test_studio_round_trip_and_interferer(self):
        settings = dict(channel="ideal", fft=128, cp=16, symbols=4, seed=7, sampleRate=1e6)
        reference = run_ofdm(settings, channel=STAGE, traces=True)
        same = run_frontend(settings, STAGE, traces=True)
        self.assertEqual(reference["rx"], same["rx"])
        self.assertEqual(same["metrics"]["errors"], 0)
        self.assertEqual(same["frontEnd"]["adcOverloads"], 0)
        self.assertEqual(same["source"], "python")
        disturbed = run_frontend(settings, replace(STAGE, blockers=[Blocker(97100, -40)]))
        self.assertGreater(disturbed["metrics"]["evm"], same["metrics"]["evm"])
        self.assertEqual(disturbed["frontEnd"]["blockerCount"], 1)
        self.assertEqual(disturbed["frontEnd"]["model"]["blockers"][0]["offset_hz"], 97100)


if __name__ == "__main__":
    unittest.main()
