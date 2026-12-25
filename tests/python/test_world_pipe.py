"""Local byte transport through the actual RF World scheduler, not UHD."""
import io
from pathlib import Path
import struct
import sys
import unittest

try:
    import numpy as np
except ImportError:
    raise unittest.SkipTest("RF World requires NumPy")
from fluxbench import World
from fluxbench import world_pipe

REQ=struct.Struct("<4sII")
RESP=struct.Struct("<4sIIQ")
def request(op,count=0,payload=b""):
    return REQ.pack(b"FBW1",op,count)+payload

class WorldPipeTests(unittest.TestCase):
    def make_world(self):
        world=World(seed=2026,trace_samples=0)
        tx=world.add_radio(name="tx",sample_rate=1e6)
        rx=world.add_radio(name="rx",sample_rate=1e6)
        world.connect(tx,rx)
        return world,tx,rx

    def test_partial_reads_backpressure_and_ticks(self):
        w,tx,rx=self.make_world()
        x=np.array([.125+.25j,-.25-.125j,.5j],dtype="<c8")
        command=request(1,3,x.tobytes())+request(1,3,x.tobytes())+request(2,2)+request(1,3,x.tobytes())+request(2,4)+request(3)
        out=io.BytesIO()
        result=world_pipe.serve(w,tx,rx,io.BytesIO(command),out,capacity=4)
        reply=io.BytesIO(out.getvalue())
        def response():
            magic,status,count,tick=RESP.unpack(reply.read(RESP.size))
            self.assertEqual(magic,b"FBW1")
            return status,count,tick
        self.assertEqual(response(),(0,3,0))
        self.assertEqual(response(),(1,0,0))
        self.assertEqual(response(),(0,2,2))
        self.assertEqual(reply.read(16),x[:2].tobytes())
        self.assertEqual(response(),(0,3,2))
        self.assertEqual(response(),(0,4,6))
        self.assertEqual(reply.read(32),np.concatenate((x[2:],x)).astype("<c8").tobytes())
        self.assertEqual(response(),(0,0,6))
        self.assertEqual(reply.read(),b"")
        self.assertEqual(result["sent"],6)
        self.assertEqual(result["received"],6)
        self.assertAlmostEqual(w.time,6e-6)

    def test_bad_frame_and_early_eof_fail_closed(self):
        for command in [b"bad",request(99),request(1,16385),request(2,0),request(1,1,b"x"),
                        request(1,1,np.array([complex(float("nan"),0)],dtype="<c8").tobytes())]:
            w,tx,rx=self.make_world()
            with self.assertRaises(world_pipe.ProtocolError):
                world_pipe.serve(w,tx,rx,io.BytesIO(command),io.BytesIO())
        w,tx,rx=self.make_world()
        with self.assertRaisesRegex(ValueError,"fresh"):
            tx.send([0]);world_pipe.serve(w,tx,rx,io.BytesIO(request(3)),io.BytesIO())

    @unittest.skipUnless(sys.platform.startswith("linux"), "Native pipe fixture verified on Linux only; not checked elsewhere")
    def test_compiled_modem_one_million_pairs_repeatable(self):
        import hashlib
        import os
        import shutil
        import subprocess
        import tempfile
        import threading
        compiler=shutil.which("g++") or shutil.which("c++")
        cmake=shutil.which("cmake")
        if not compiler and not cmake:
            self.skipTest("C++17 compiler unavailable")
        repo=Path(__file__).resolve().parents[2]
        native=repo/"native/world"
        # Independent exact CF32 source generator, compared against all IQ
        # payload bytes returned over the pipe, not against an SDK printout.
        i=np.arange(1000000,dtype=np.int64)
        expected=np.empty(len(i),dtype="<c8")
        expected.real=(i%1024-512)/1024
        expected.imag=((3*i)%2048-1024)/2048
        source_hash=hashlib.sha256(expected.tobytes()).hexdigest()

        class HashingSink:
            def __init__(self,stream):
                self.stream=stream
                self.digest=hashlib.sha256()
                self.bytes=0
            def write(self,data):
                # _REPLY.size=20, CF32 payload lengths are multiples of 8.
                if len(data)!=RESP.size:
                    self.digest.update(data)
                    self.bytes+=len(data)
                size=self.stream.write(data)
                if size!=len(data):
                    raise AssertionError("Unexpected partial buffered pipe write")
                return size
            def flush(self):
                self.stream.flush()

        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            if cmake:
                subprocess.run([cmake,"-S",str(native),"-B",str(root/"build")],check=True,capture_output=True,timeout=60)
                subprocess.run([cmake,"--build",str(root/"build")],check=True,capture_output=True,timeout=60)
                binary=root/"build/fluxbench_world_fixture"
            else:
                binary=root/"fixture"
                subprocess.run([compiler,"-std=c++17","-O2","-Wall","-Wextra","-Werror",
                                str(native/"modem_fixture.cpp"),"-o",str(binary)],check=True,capture_output=True,timeout=60)
            subprocess.run([str(binary),"--check-flush"],check=True,capture_output=True,timeout=5,
                           env={"PATH":os.defpath,"LC_ALL":"C"},cwd=root)
            hashes=[]
            for _ in range(2):
                world,tx,rx=self.make_world()
                # Run only this repository-owned and freshly compiled fixture.
                with subprocess.Popen([str(binary)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                                      env={"PATH":os.defpath,"LC_ALL":"C"},cwd=root) as child:
                    sink=HashingSink(child.stdin)
                    outcome=[]
                    def run():
                        try: outcome.append(world_pipe.serve(world,tx,rx,child.stdout,sink))
                        except BaseException as e: outcome.append(e)
                    thread=threading.Thread(target=run,daemon=True)
                    thread.start()
                    thread.join(30)
                    if thread.is_alive():
                        child.kill()
                        thread.join(3)
                        self.fail("RF World pipe transfer timed out")
                    self.assertEqual(len(outcome),1)
                    if isinstance(outcome[0],BaseException):
                        child.kill();raise outcome[0]
                    self.assertEqual(child.wait(timeout=5),0,child.stderr.read().decode())
                    self.assertEqual(outcome[0]["sent"],1000000)
                    self.assertEqual(outcome[0]["received"],1000000)
                    self.assertEqual(outcome[0]["simulated_time"],1.0)
                    self.assertEqual(sink.bytes,8000000)
                    hashes.append(sink.digest.hexdigest())
            self.assertEqual(hashes,[source_hash,source_hash])
            print("RF World pipe compiled fixture: 2 × 1,000,000 pairs SHA256",source_hash)

    def test_actual_channel_delay_and_gain_include_tail_only_when_sent(self):
        from fluxbench.channels import TappedDelayLine
        w=World(seed=2026,trace_samples=0)
        tx=w.add_radio(name="tx",sample_rate=1e6)
        rx=w.add_radio(name="rx",sample_rate=1e6)
        w.connect(tx,rx,TappedDelayLine([2e-6],[.5],interpolation="linear"))
        source=np.array([.5+.25j,-.25j,.125-.25j,0,0],dtype="<c8")
        commands=(request(1,3,source[:3].tobytes())+request(2,2)
                  +request(1,2,source[3:].tobytes())+request(2,3)+request(3))
        data=io.BytesIO()
        stats=world_pipe.serve(w,tx,rx,io.BytesIO(commands),data)
        reply=io.BytesIO(data.getvalue())
        reply.read(RESP.size) # send ack
        self.assertEqual(RESP.unpack(reply.read(RESP.size)),(b"FBW1",0,2,2))
        first=reply.read(2*8)
        reply.read(RESP.size) # send ack
        self.assertEqual(RESP.unpack(reply.read(RESP.size)),(b"FBW1",0,3,5))
        second=reply.read(3*8)
        expected=np.concatenate((np.zeros(2,dtype="<c8"),source[:3]*.5)).astype("<c8")
        self.assertEqual(first+second,expected.tobytes())
        self.assertEqual(stats["sent"],5)

    def test_selection_rejects_realtime_mismatched_clocks_and_extra_radios(self):
        for case in ("realtime","rate","topology"):
            w,tx,rx=self.make_world()
            if case=="realtime": w.realtime=True
            elif case=="rate": rx.configure(sample_rate=2e6)
            else: w.add_radio(name="extra")
            with self.assertRaises(ValueError):
                world_pipe.serve(w,tx,rx,io.BytesIO(request(3)),io.BytesIO())
