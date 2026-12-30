import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/"python"))
from fluxbench import (FluxBenchError, run_ofdm, sweep_ofdm, read_iq, write_iq, run_circuit,
                       run_network, run_fpga_iq, compare_capture, compare_hardware,
                       run_stream, touchstone_network, beamform, steering_vector, run_mimo, fit_predistorter, predistort)

IDEAL = dict(fft=128, cp=16, seed=745, symbols=4, channel="ideal")
CIRCUIT = dict(mode="op",probe="out",netlist="V1 in 0 3\nR1 in out 2k\nR2 out 0 1k")
NUMPY = importlib.util.find_spec("numpy") is not None


class StudioTest(unittest.TestCase):
    def test_local_touchstone_network_and_ofdm(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "filter.S2P"
            source.write_text(
                "# MHz S DB R 50\n"
                "910 -40 0 -41 31 -42 0 -40 0\n"
                "914 -40 0 -2 -12 -42 0 -40 0\n"
                "915 -40 0 -2 -12 -42 0 -40 0\n"
                "916 -40 0 -2 -12 -42 0 -40 0\n"
                "920 -40 0 -41 31 -42 0 -40 0\n"
            )
            config = touchstone_network(source, start_mhz=910, stop_mhz=920, marker_mhz=915, count=3)
            rows = run_network(config)
            self.assertEqual([row["hz"] for row in rows], [910e6, 915e6, 920e6])
            for row, expected in zip(rows, [41, 2, 41]):
                self.assertAlmostEqual(row["il"], expected)
            self.assertEqual(run_ofdm(dict(IDEAL, sampleRate=1e6), network=config)["path"]["kind"], "network")
            with self.assertRaisesRegex(FluxBenchError, "Frequency outside Touchstone data"):
                run_network(dict(config, start=909))
            source.write_bytes(b"!" * 600_001)
            with self.assertRaisesRegex(ValueError, "600 kB"):
                touchstone_network(source, start_mhz=910, stop_mhz=920, marker_mhz=915)
            source.write_bytes(b"\xff")
            with self.assertRaisesRegex(ValueError, "UTF-8"):
                touchstone_network(source, start_mhz=910, stop_mhz=920, marker_mhz=915)

    def test_seeded_frame_and_capture(self):
        studio = dict(format="fluxbench-studio",version=1,modules={"signal":IDEAL})
        frame = run_ofdm(studio,traces=True)
        self.assertEqual(frame["txBits"],frame["rxBits"])
        self.assertEqual(len(frame["rxBits"]),frame["metrics"]["bits"])
        self.assertEqual(frame["metrics"],run_ofdm(IDEAL)["metrics"])
        calibrated = compare_capture(studio,[0j]*3+[.5j*s for s in frame["tx"]])
        self.assertEqual(calibrated["measured"]["ber"],0)
        self.assertEqual(calibrated["measured"]["timing"],3)
        self.assertAlmostEqual(calibrated["gain"][1],.5)
        self.assertLess(calibrated["rmsResidualPct"],1e-4)

    def test_cartesian_sweep(self):
        rows = sweep_ofdm({"symbols":3},grid=dict(snr=[0,80],seed=range(3,5)))
        self.assertEqual([r["config"]["seed"] for r in rows],[3,4,3,4])
        self.assertGreater(rows[0]["metrics"]["ber"],rows[2]["metrics"]["ber"])
        self.assertEqual(rows[1]["metrics"],run_ofdm(rows[1]["config"])["metrics"])
        with self.assertRaises(ValueError):
            sweep_ofdm(grid=dict(seed=range(1,514)))
        with self.assertRaisesRegex(FluxBenchError, "Case 1"):
            sweep_ofdm(grid=dict(seed=[1,0]))

    def test_validation(self):
        for opts in (dict(fft=65),dict(seed=True),dict(undefined=42)):
            with self.assertRaises(FluxBenchError):
                run_ofdm(opts)
        with self.assertRaises(ValueError):
            run_ofdm(dict(seed=float("nan")))
        with self.assertRaisesRegex(ValueError,"binary decisions"):
            run_ofdm(IDEAL,receiver=lambda samples,config:[1])
        with self.assertRaisesRegex(ValueError,"finite"):
            run_ofdm(IDEAL,capture=[float("inf")])
        with self.assertRaises(FluxBenchError):
            run_ofdm(IDEAL,capture=[0])

    def test_custom_path(self):
        def channel(tx,cfg):
            self.assertEqual(cfg["fft"],128)
            return (0.25*z for z in tx)
        result = run_ofdm(IDEAL, channel=channel)
        self.assertEqual(result["source"],"python")
        self.assertEqual(result["metrics"]["ber"],0)
        self.assertTrue(result["cf32Sha256"])

    def test_iq_file_roundtrip(self):
        with tempfile.TemporaryDirectory() as work:
            for ext in ["cf32","sc16","csv","sigmf-data"]+(["npy"] if NUMPY else []):
                path = Path(work)/("samples."+ext)
                samples = [0.25+0.125j, -.75j, -1.0]
                write_iq(path,samples,sample_rate=2e6)
                self.assertEqual(read_iq(path),samples)
                with self.assertRaises(FileExistsError):
                    write_iq(path,[.1],sample_rate=2e6)
                if ext=="sigmf-data":
                    with self.assertRaisesRegex(ValueError, "sample rate"):
                        run_ofdm(IDEAL,capture=path)
            with self.assertRaises(ValueError):
                write_iq(Path(work)/"overflow.sc16",[1])
            with self.assertRaises(ValueError):
                write_iq(Path(work)/"bad.cf32",[])

    def test_s21_and_circuit(self):
        network = dict(stages=[dict(type="pad",value=6)],count=3)
        self.assertAlmostEqual(run_network(network)[0]["il"],6)
        metrics = run_ofdm(IDEAL,network=network)["metrics"]
        self.assertAlmostEqual(metrics["txDbfs"]-metrics["rxDbfs"],6,places=4)
        self.assertEqual(run_circuit(CIRCUIT)["op"]["voltages"]["out"],1)
        with self.assertRaises(FluxBenchError):
            run_circuit(dict(CIRCUIT,netlist=".include unknown"))

    @unittest.skipUnless(os.getenv("FLUXBENCH_NGSPICE"),"Optional ngspice")
    def test_native_op(self):
        self.assertAlmostEqual(run_circuit(CIRCUIT,ngspice=True)["voltages"]["out"],1)

    @unittest.skipUnless(os.getenv("CI") or os.getenv("FLUXBENCH_TEST_NATIVE"),"Optional Verilator")
    def test_hdl_channel(self):
        with tempfile.TemporaryDirectory() as work:
            data = run_ofdm(IDEAL,traces=True)
            result = run_fpga_iq(ROOT/"dist/examples/fir.fluxbench.json",data["tx"],
                                 sample_rate=data["config"]["sampleRate"],output_dir=work)
            self.assertEqual(result["status"],"passed")
            self.assertEqual(result["latencyCycles"],0)
            self.assertEqual(len(result["samples"]),len(data["tx"]))
            self.assertEqual(run_ofdm(IDEAL,capture=result["samples"])["source"],"capture")

    def test_multiblock_path(self):
        nodes = [dict(kind="source",id="x",rate=1e6),dict(kind="path",id="y",inputs=["x"],delay=8,phase=90),
                 dict(kind="sum",id="z",inputs=["x","y"])]
        out = run_stream(nodes,{"x":[1]*40000},"z")
        self.assertEqual(out["count"],40000)
        self.assertEqual(out["samples"],[1]*8+[1+1j]*39992)

    def test_hardware_unknown(self):
        status = compare_hardware(dict(frequencyMHz=2450, tx=2, evmPct=5))
        self.assertEqual(next(r for r in status if r["id"]=="B210")["status"],"unknown")
        self.assertEqual(next(r for r in status if r["id"]=="pluto")["status"],"fail")

    def test_cli_and_safe_report(self):
        with tempfile.TemporaryDirectory() as work:
            path = Path(work)/"hardware.json"
            path.write_text(json.dumps(dict(requirements=dict(tx=1),devices=[dict(
                id="device",name="<script>alert(1)</script>",tx=2)])),encoding="utf-8")
            cmd=[sys.executable,"-m","fluxbench","--html","index.html","hardware",str(path)]
            p=subprocess.run(cmd,cwd=work,capture_output=True,env=dict(os.environ,PYTHONPATH=str(ROOT/"python")))
            self.assertEqual(p.returncode,0,p.stderr)
            self.assertEqual(json.loads(p.stdout)[0]["status"],"pass")
            html=(Path(work)/"index.html").read_text(encoding="utf-8")
            self.assertNotIn("<script>",html)
            self.assertIn("&lt;script&gt;",html)


@unittest.skipUnless(NUMPY,"Optional NumPy")
class ArraysTest(unittest.TestCase):
    def test_bpsk_custom_receiver(self):
        import numpy as np
        def receiver(samples,c):
            n,cp = c["fft"],c["cp"]
            data = np.reshape(samples,(-1,n+cp))[2:,cp:]
            edge = int(n*(.5-c["guard"]))
            bins = [i for i in range(-edge+1,edge) if i and (abs(i)-1)%c["pilotSpacing"]]
            return (np.fft.fft(data).real[:,bins]>0).astype("uint8").ravel()
        result = run_ofdm(dict(IDEAL,modulation=2),receiver=receiver)
        self.assertEqual(result["custom"]["ber"],0)

    def test_predistorter_held_out(self):
        import numpy as np
        rng = np.random.default_rng(42)
        x = .15*(rng.normal(size=2500)+1j*rng.normal(size=2500))
        def amplifier(samples):
            return samples/(1+.5*np.abs(samples)**2)
        coeff = fit_predistorter(x[:1000],amplifier(x[:1000]),order=5,depth=2)
        y = x[1000:]
        corrected = amplifier(predistort(y,coeff))
        self.assertLess(np.linalg.norm(corrected-y),np.linalg.norm(amplifier(y)-y)/10)
        with self.assertRaises(ValueError):
            fit_predistorter(np.ones(100),np.ones(100))

    def test_ula(self):
        x=steering_vector(0)[:,None]
        beams = beamform(x,[0,30])
        self.assertAlmostEqual(abs(beams[0,0]),1)
        self.assertAlmostEqual(abs(beams[1,0]),0)

    def test_frequency_selective_mimo(self):
        config = dict(symbols=4,fft=128,cp=16,modulation=16)
        for eq in ("zf","mmse"):
            run=run_mimo(config,[[[1,.1j],[0,.3]],[[.25,0],[1,.1]]],snr=60,equalizer=eq)
            self.assertEqual(run["ber"],0)
            self.assertEqual(run["txCount"],2)
        with self.assertRaisesRegex(ValueError,"Rank-deficient"):
            run_mimo(config,[[1,1],[1,1]],equalizer="zf")


if __name__ == "__main__":
    unittest.main()
