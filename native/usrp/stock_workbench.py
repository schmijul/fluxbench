"""Fixed stock UHD pair through the selected saved Workbench graph."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import selectors
import signal
import struct
import subprocess
import sys
import tempfile
import threading
import time

import run as uhd

HERE=Path(__file__).resolve().parent
PROJECT_LIMIT=65536
MAX_FRAME=96*1024

def command(runtime, fixture):
    # The sandbox compiler can see one fixed source; vendor binaries and input
    # are read-only and the vendor's output stays in bounded disposable tmpfs.
    argv=uhd.client_jail(runtime,HERE/'stock_supervisor.cpp')
    argv[argv.index('--chdir'):argv.index('--chdir')]=['--ro-bind',str(fixture),'/input/ettus-input.sc16']
    script=(
        'test ! -e /dev/bus/usb && test ! -e /sys && test ! -e /home; '
        'test "$(readlink /proc/self/ns/net)" != "$1"; '
        'test "$(grep -c : /proc/net/dev)" = 1; '
        '/usr/bin/g++ -std=c++17 -Wall -Wextra -Werror -O2 /input/client.cpp -o /run/supervisor; '
        'exec /run/supervisor')
    return [*argv,'/bin/sh','-ec',script,'fluxbench-stock-workbench',
            str(Path('/proc/self/ns/net').readlink())]

def send(process, *payload):
    for content in payload:
        pending=memoryview(content)
        while pending:
            n=os.write(process.stdin.fileno(), pending)
            if not n:
                raise RuntimeError('Virtual UHD pipe closed.')
            pending=pending[n:]

def take(stream, n, deadline):
    payload=bytearray()
    with selectors.DefaultSelector() as selector:
        selector.register(stream,selectors.EVENT_READ)
        while len(payload)<n:
            if not selector.select(max(0,deadline-time.monotonic())):
                raise RuntimeError('Virtual UHD did not respond in time.')
            block=os.read(stream.fileno(),n-len(payload))
            if not block:
                raise RuntimeError('Virtual UHD ended before sending the expected data.')
            payload.extend(block)
    return bytes(payload)

def publish(value):
    print(json.dumps(value,separators=(',',':')),flush=True)

def execute(runtime, project_bytes, tx_id):
    uhd.verify_manifest(runtime)
    node=uhd.find_node()
    with tempfile.TemporaryDirectory(prefix='fluxbench-stock-workbench-') as name:
        work=Path(name)
        project=work/'project.json'
        project.write_bytes(project_bytes)
        uhd.command([node,HERE/'route.mjs',work,'fixture'])
        fixture=work/'input.sc16'
        reference=fixture.read_bytes()
        if hashlib.sha256(reference).hexdigest()!=uhd.INPUT_HASH:
            raise RuntimeError('Stock UHD input did not match the pinned fixture.')
        with tempfile.TemporaryFile() as logs, subprocess.Popen(command(runtime,fixture),stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,stderr=logs,bufsize=0,start_new_session=True) as peers, subprocess.Popen(
            [node,HERE/'stock_graph.mjs',project,tx_id],stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0,start_new_session=True) as graph:
            def cancel(*_):
                for child in (peers,graph):
                    if child.poll() is None:
                        try:
                            os.killpg(child.pid,signal.SIGKILL)
                        except ProcessLookupError:
                            pass
            old=signal.signal(signal.SIGTERM,cancel)
            deadline=time.monotonic()+12
            timer=threading.Timer(12,cancel)
            timer.daemon=True
            timer.start()
            incoming=bytearray()
            forwarded=bytearray()
            try:
                while True:
                    header=take(peers.stdout,2,deadline)
                    n,=struct.unpack('<H',header)
                    if n==0:
                        break
                    if n>256 or len(incoming)+4*n>len(reference):
                        raise RuntimeError('Invalid native stream packet.')
                    raw=take(peers.stdout,n*4,deadline)
                    send(graph,header,raw)
                    output_header=take(graph.stdout,2,deadline)
                    count,=struct.unpack('<H',output_header)
                    if count not in (0,n):
                        raise RuntimeError('Unexpected graph output length.')
                    output=take(graph.stdout,4*count,deadline)
                    if len(forwarded)+len(output)>len(reference):
                        raise RuntimeError('Unexpected total graph output length.')
                    send(peers,output_header,output)
                    # Drain the bounded side channel, after forwarding RF data.
                    # Browser reads HTTP later, never supplies graph clock or samples.
                    with selectors.DefaultSelector() as selector:
                        selector.register(graph.stderr,selectors.EVENT_READ)
                        if not selector.select(max(0,deadline-time.monotonic())):
                            raise RuntimeError('Missing Workbench observation.')
                    line=graph.stderr.readline(MAX_FRAME+1)
                    if len(line)>MAX_FRAME or not line.endswith(b'\n'):
                        raise RuntimeError('Invalid Workbench observation.')
                    frame=json.loads(line)
                    if frame.get('kind')!='frame' or frame.get('first')!=len(incoming)//4 or frame.get('end')!=len(incoming)//4+n:
                        raise RuntimeError('Misaligned Workbench observation.')
                    incoming.extend(raw)
                    forwarded.extend(output)
                    publish(frame)
                pairs,=struct.unpack('<H',take(peers.stdout,2,deadline))
                if pairs>2048:
                    raise RuntimeError('Unexpected native receive length.')
                received=take(peers.stdout,pairs*4,deadline)
                graph.stdin.close()
                if peers.wait(timeout=2)!=0 or graph.wait(timeout=2)!=0 or incoming!=reference or received!=forwarded:
                    raise RuntimeError('Independent Ettus receiver disagreed with the Workbench.')
                publish({'kind':'done','txPairs':len(incoming)//4,'rxPairs':pairs,
                         'rxSha256':hashlib.sha256(received).hexdigest()})
            finally:
                timer.cancel()
                cancel()
                signal.signal(signal.SIGTERM,old)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime',type=Path,required=True)
    parser.add_argument('--tx',required=True)
    args=parser.parse_args()
    payload=sys.stdin.buffer.read(PROJECT_LIMIT+1)
    if not payload or len(payload)>PROJECT_LIMIT or not 1<=len(args.tx)<=100:
        return 2
    try:
        execute(args.runtime.resolve(),payload,args.tx)
        return 0
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as error:
        print(str(error)[:300],file=sys.stderr)
        return 2

if __name__=='__main__':
    raise SystemExit(main())
