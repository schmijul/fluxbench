"""One real UHD product entry point; no fixture or replay substituted."""
import base64
import hashlib
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import unittest

REPO = Path(__file__).resolve().parents[2]
FIXTURE = REPO / 'dist/examples/rf-spectrum-probe.fluxbench.json'
RUNTIME = os.environ.get('FLUXBENCH_UHD_RUNTIME')
NARROW_HASH = 'ff50a10331fe1616e8ef1559a5bc9d8b10b8d81aa74c474298d8c0acad1bd033'
WIDE_HASH = '6414ffadc1e5ea4c40a922a70cca171f9a911fe628a95b1d30e5fc91885f1627'
BYPASS_HASH = '6024da0705f1fd9eecd9f1ca6a69780bda004aad716c49710ce36b6e242e6bd5'


@unittest.skipUnless(RUNTIME, 'no local pinned UHD runtime')
class StockWorkbench(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = subprocess.Popen(
            ['node', 'scripts/serve-fpga.mjs', '--usrp-runtime', str(Path(RUNTIME).resolve()), '--port','0'],
            cwd=REPO, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        cls.addClassCleanup(cls.close_server)
        cls.server.stdout.readline()
        cls.origin=cls.server.stdout.readline().strip()
        assert cls.origin.startswith('http://127.0.0.1:'),cls.origin

    @classmethod
    def close_server(cls):
        if cls.server.poll() is None:
            cls.server.terminate()
            cls.server.wait(timeout=5)
        cls.server.stdout.close()
        cls.server.stderr.close()

    def post(self, project=None, origin=None, payload=None):
        if payload is None:
            payload=json.dumps({'project':json.dumps(project) if project is not None else FIXTURE.read_text(),'txId':'tx'})
        c=HTTPConnection(self.origin.removeprefix('http://'),timeout=20)
        c.request('POST','/__usrp_virtual/run',body=payload,headers={'Content-Type':'application/json','Origin':origin or self.origin})
        return c,c.getresponse()

    def collect(self, project):
        c,r=self.post(project)
        try:
            self.assertEqual(r.status,200,r.reason)
            decoded=[json.loads(line) for line in r]
        finally:
            c.close()
        self.assertEqual(len(decoded),9,decoded[-1])
        self.assertEqual([(x['first'],x['end']) for x in decoded[:-1]],[(i,i+256) for i in range(0,2048,256)])
        self.assertEqual(decoded[-1]['kind'],'done')
        self.assertEqual(decoded[-1]['txPairs'],2048)
        return decoded

    def test_native_bypass_narrow_wide_and_disconnected(self):
        for case,digest in [('bypass',BYPASS_HASH),('narrow',NARROW_HASH),('wide',WIDE_HASH),
                           ('open',hashlib.sha256(b'').hexdigest())]:
            with self.subTest(case=case):
                project=json.loads(FIXTURE.read_text())
                if case=='bypass':
                    project['parts'][1]['props'].update(passbandMHz=2,insertionLoss=0)
                    project['parts'][2]['props']['gain']=0
                    for w in project['wires']:w['lossPerM']=0
                if case=='wide':project['parts'][1]['props']['passbandMHz']=.6
                if case=='open':project['wires'].pop(1)
                frames=self.collect(project)
                self.assertEqual(frames[-1]['rxSha256'],digest)
                self.assertEqual(frames[-1]['rxPairs'],0 if case=='open' else 2048)
                for frame in frames[:-1]:
                    wires={w['id']:w for w in frame['wires']}
                    if case=='open':
                        self.assertNotIn('after-amp',wires)
                    else:
                        self.assertEqual(len(base64.b64decode(wires['after-amp']['iq'])),256*16)

    def test_cancel_releases_one_run_lock_and_next_live_run_is_clean(self):
        c,r=self.post()
        try:
            self.assertEqual(r.status,200)
            # A second valid request is rejected while the first owns the only
            # local job; disconnect before receiving the first sample.
            other,res=self.post()
            try:
                self.assertEqual(res.status,409,res.reason)
                res.read()
            finally:
                other.close()
            r.close()
        finally:
            c.close()
        deadline=time.monotonic()+4
        while True:
            next_c,next_r=self.post()
            if next_r.status!=409:
                break
            next_r.read();next_c.close()
            self.assertLess(time.monotonic(),deadline,'Canceled run never released its lock')
            time.sleep(.02)
        try:
            self.assertEqual(next_r.status,200,next_r.reason)
            complete=[json.loads(line) for line in next_r]
            self.assertEqual(complete[-1]['rxSha256'],NARROW_HASH)
            self.assertEqual(complete[0]['first'],0)
        finally:
            next_c.close()

    def test_slow_reader_does_not_drive_the_native_clocks(self):
        c,r=self.post()
        try:
            self.assertEqual(r.status,200)
            # Do not consume the bounded response until after the fixed
            # 1-second stock TX setup and the complete eight-frame stream.
            time.sleep(2.5)
            transcript=[json.loads(line) for line in r]
            self.assertEqual(transcript[-1]['rxSha256'],NARROW_HASH)
            self.assertEqual(transcript[-1]['rxPairs'],2048)
        finally:
            c.close()

    def test_incomplete_upload_times_out_without_locking_the_server(self):
        c=HTTPConnection(self.origin.removeprefix('http://'),timeout=6)
        c.putrequest('POST','/__usrp_virtual/run')
        c.putheader('Origin',self.origin)
        c.putheader('Content-Type','application/json')
        c.putheader('Content-Length','40')
        c.endheaders()
        c.send(b'{')
        try:
            from http.client import RemoteDisconnected
            with self.assertRaises((RemoteDisconnected,ConnectionResetError)):
                c.getresponse()
        finally:
            c.close()
        check=HTTPConnection(self.origin.removeprefix('http://'),timeout=5)
        try:
            check.request('GET','/__usrp_virtual/status')
            status=check.getresponse()
            self.assertEqual(status.status,200,status.reason)
            self.assertTrue(json.loads(status.read())['virtualOnly'])
        finally:
            check.close()

    def test_bad_origin_and_project_bound_fail_without_starting_uhd(self):
        for origin,body,status in [('http://test.invalid','{}',403),(None,'[',400),
                                   (None,'x'*65537,413)]:
            c,r=self.post(origin=origin,payload=body)
            try:
                self.assertEqual(r.status,status,r.reason)
                r.read()
            finally:
                c.close()

    def test_old_empty_post_no_longer_runs_a_separate_comparison(self):
        c=HTTPConnection(self.origin.removeprefix('http://'),timeout=5)
        try:
            c.request('POST','/__usrp_virtual/run',body=b'',headers={'Origin':self.origin})
            response=c.getresponse()
            self.assertEqual(response.status,403,response.reason)
            response.read()
        finally:
            c.close()


if __name__=='__main__':
    unittest.main()
