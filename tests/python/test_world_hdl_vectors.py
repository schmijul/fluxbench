"""Vector export round trips and independent integer-reference checks."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("requires NumPy")
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"python"))
from fluxbench import World, channels
from fluxbench.hdl_vectors import FixedPoint, quantize_iq, export_hdl_vectors, replay_hdl_vectors

def half(codes):
    return codes.astype(np.int64)//2

class VectorTests(unittest.TestCase):
    def test_signed_rounding_clipping_and_dtype(self):
        samples=np.array([-2+2j, -1.125+1.125j, -.625+.625j,
                          -.375+.375j, -.125+.125j, .875-.875j])
        codes, clipped=quantize_iq(samples,FixedPoint(4,2))
        expected=[[-8,7],[-4,4],[-2,2],[-2,2],[0,0],[4,-4]]
        np.testing.assert_array_equal(codes,expected)
        self.assertEqual(clipped,1)
        self.assertEqual(codes.dtype.str,"<i4")

    def test_real_world_vectors_and_replay(self):
        w=World(seed=73, trace_samples=0)
        tx=w.add_radio(name="tx")
        rx=w.add_radio(name="rx")
        w.connect(tx,rx,channels.AWGN(30))
        waveform=np.array([.5-.25j,-.75+.125j]*512)
        with tempfile.TemporaryDirectory() as d:
            target=Path(d)/"vectors"
            manifest=export_hdl_vectors(target,w,tx,rx,waveform,half,
                                        input_format=FixedPoint(12,10),
                                        reference_format=FixedPoint(12,10),reference_id="half-v1")
            self.assertEqual(w.time,0)
            self.assertEqual(w._started,False)
            self.assertEqual(manifest["seed"],73)
            self.assertFalse(manifest["hardware_validated"])
            self.assertEqual(manifest["comparison_status"],"not checked")
            source=np.load(target/"stimulus.npy",allow_pickle=False)
            ref=np.load(target/"reference.npy",allow_pickle=False)
            self.assertEqual(source.shape,(1024,2))
            np.testing.assert_array_equal(ref,source.astype(np.int64)//2)
            realistic=w.fork()
            realistic["tx"].send(waveform)
            received=realistic["rx"].receive(len(waveform))
            np.testing.assert_array_equal(source,np.clip(np.rint(np.column_stack((received.real,received.imag))*1024),-2048,2047))
            for lane,i in (("i",0),("q",1)):
                np.testing.assert_array_equal(np.load(target/f"reference_{lane}.npy"),ref[:,i])
                np.testing.assert_array_equal(np.load(target/f"stimulus_{lane}.npy"),source[:,i])
            for name,digest in manifest["sha256"].items():
                self.assertEqual(hashlib.sha256((target/name).read_bytes()).hexdigest(),digest)
            replay=Path(d)/"replay"
            self.assertEqual(replay_hdl_vectors(target,replay,half,reference_id="half-v1"),manifest)
            for name in (*manifest["sha256"],"manifest.json"):
                self.assertEqual((target/name).read_bytes(),(replay/name).read_bytes())
            with self.assertRaises(FileExistsError):
                export_hdl_vectors(target,w,tx,rx,waveform,half,reference_id="half-v1")
            with (target/"stimulus.npy").open("ab") as f: f.write(b"x")
            with self.assertRaisesRegex(ValueError,"hash"):
                replay_hdl_vectors(target,Path(d)/"bad",half,reference_id="half-v1")

    def test_invalid_integer_reference_not_exported(self):
        w=World(seed=2,trace_samples=0)
        a=w.add_radio(); b=w.add_radio()
        w.connect(a,b)
        with tempfile.TemporaryDirectory() as d:
            target=Path(d)/"invalid"
            with self.assertRaisesRegex(ValueError,"integer"):
                export_hdl_vectors(target,w,a,b,[.5],lambda x:x*.5,reference_id="bad")
            self.assertFalse(target.exists())
            with self.assertRaisesRegex(ValueError,"range"):
                export_hdl_vectors(target,w,a,b,[.5],lambda x:x.astype(np.int64)*100000,reference_id="bad")
            self.assertFalse(target.exists())
