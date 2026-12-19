"""Fixed stock UHD pair through the selected saved Workbench graph."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import selectors
import stat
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

def command(runtime, fixture, sources, rx_window, sample_rate):
    # The sandbox compiler can see one fixed source; vendor binaries and input
    # are read-only and the vendor's output stays in bounded disposable tmpfs.
    argv=uhd.client_jail(runtime,HERE/'stock_supervisor.cpp')
    mount_at=argv.index('--chdir')
    if sample_rate != 1_000_000:
        argv[mount_at:mount_at]=["--setenv","FLUXBENCH_PAIR_SAMPLE_RATE",str(sample_rate)]
    if rx_window is not None:
        argv[mount_at:mount_at]=['--setenv','FLUXBENCH_RX_WINDOW','%d:%d' % rx_window]
    if sources:
        tx,rx=sources
        argv[mount_at:mount_at]=['--ro-bind',str(tx),'/input/tx.cpp','--ro-bind',str(rx),'/input/rx.cpp']
    else:
        argv[mount_at:mount_at]=['--ro-bind',str(fixture),'/input/ettus-input.sc16']
    script=(
        'test ! -e /dev/bus/usb && test ! -e /sys && test ! -e /home; '
        'test "$(readlink /proc/self/ns/net)" != "$1"; '
        'test "$(grep -c : /proc/net/dev)" = 1; '
        '/usr/bin/g++ -std=c++17 -Wall -Wextra -Werror -O2 /input/client.cpp -o /run/supervisor; ')
    if sources:
        script+=(uhd.UHD_COMPILE_FUNCTION +
                 'compile /input/tx.cpp /run/tx-client "$2"; compile /input/rx.cpp /run/rx-client "$2"; '
                 'exec /run/supervisor local-pair')
    else:
        script+='exec /run/supervisor'
    return [*argv,'/bin/sh','-ec',script,'fluxbench-stock-workbench',
            str(Path('/proc/self/ns/net').readlink()),f'/flux-runtime/sysroot/{uhd.LIB}']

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

def execute(runtime, project_bytes, tx_id, *, clients=None, observe=None, rx_window=None, sample_rate=1_000_000):
    if sample_rate not in (1_000_000, 2_000_000) or (sample_rate != 1_000_000 and not clients):
        raise uhd.Unavailable("Unsupported sample rate for this UHD run mode.")
    uhd.verify_manifest(runtime)
    node=uhd.find_node()
    with tempfile.TemporaryDirectory(prefix='fluxbench-uhd-workbench-') as name:
        work=Path(name)
        project=work/'project.json'
        project.write_bytes(project_bytes)
        sources=None
        fixture=None
        reference=None
        if clients:
            preflight=subprocess.run([node,HERE/'stock_graph.mjs',project,tx_id,'check-project',str(sample_rate)],
                                     capture_output=True,text=True,timeout=5)
            # stock_graph uses 3 for a bad --tx-id after the project parses.
            if preflight.returncode == 3:
                raise uhd.Unavailable(preflight.stderr.strip()[:240])
            if preflight.returncode:
                detail=next((line for line in preflight.stderr.splitlines() if line.startswith(
                    ('Error: ', 'TypeError: ', 'SyntaxError: '))), '')
                raise uhd.Unavailable('Invalid Workbench project.'+(f' {detail[:240]}' if detail else ''))
            if any(path.suffix.lower()!='.cpp' for path in clients):
                raise uhd.Unavailable('Select two trusted local .cpp files.')
            sources=(work/'tx.cpp',work/'rx.cpp')
            for source,snapshot in zip(clients,sources):
                uhd.snapshot_source(source,snapshot)
        else:
            uhd.command([node,HERE/'route.mjs',work,'fixture'])
            fixture=work/'input.sc16'
            reference=fixture.read_bytes()
            if hashlib.sha256(reference).hexdigest()!=uhd.INPUT_HASH:
                raise RuntimeError('Stock UHD input did not match the pinned fixture.')
        graph_args=[node,HERE/'stock_graph.mjs',project,tx_id]
        if sources:
            graph_args.extend(['local-pair', str(sample_rate)])
        ceiling=4*uhd.MAX_CAPTURE_SAMPLES
        wall=uhd.CLIENT_WALL_SECONDS if sources else 12
        with tempfile.TemporaryFile() as logs, subprocess.Popen(command(runtime,fixture,sources,rx_window,sample_rate),stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,stderr=logs,bufsize=0,start_new_session=True) as peers, subprocess.Popen(
            graph_args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0,
            start_new_session=True) as graph:
            def cancel(*_):
                for child in (peers,graph):
                    if child.poll() is None:
                        try:
                            os.killpg(child.pid,signal.SIGKILL)
                        except ProcessLookupError:
                            pass
            old=signal.signal(signal.SIGTERM,cancel)
            deadline=time.monotonic()+wall
            timer=threading.Timer(wall,cancel)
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
                    if n>256 or len(incoming)+4*n>ceiling:
                        raise RuntimeError('Invalid native stream packet.')
                    raw=take(peers.stdout,n*4,deadline)
                    send(graph,header,raw)
                    output_header=take(graph.stdout,2,deadline)
                    count,=struct.unpack('<H',output_header)
                    if count not in (0,n):
                        raise RuntimeError('Unexpected graph output length.')
                    output=take(graph.stdout,4*count,deadline)
                    if len(forwarded)+len(output)>ceiling:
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
                    if frame.get('sampleRate')!=sample_rate or frame.get('kind')!='frame' or frame.get('first')!=len(incoming)//4 or frame.get('end')!=len(incoming)//4+n:
                        raise RuntimeError('Misaligned Workbench observation.')
                    incoming.extend(raw)
                    forwarded.extend(output)
                    if observe is not None:
                        observe(frame)
                pairs,=struct.unpack('<H',take(peers.stdout,2,deadline))
                if pairs>2048:
                    raise RuntimeError('Unexpected native receive length.')
                received=take(peers.stdout,pairs*4,deadline)
                graph.stdin.close()
                expected=forwarded
                if rx_window is not None:
                    start,count=rx_window
                    if len(forwarded)!=len(incoming) or 4*(start+count)>len(forwarded):
                        raise RuntimeError('Expected RX window is outside a complete Workbench waveform.')
                    expected=forwarded[4*start:4*(start+count)]
                if (peers.wait(timeout=2)!=0 or graph.wait(timeout=2)!=0 or not incoming or
                    (reference is not None and incoming!=reference) or received!=expected):
                    raise RuntimeError('Independent Ettus receiver disagreed with the Workbench.')
                result={'kind':'done','txPairs':len(incoming)//4,'rxPairs':pairs,
                        'rxSha256':hashlib.sha256(received).hexdigest()}
                if rx_window is not None:
                    result['rxStartSample']=rx_window[0]
                if sources:
                    result['sampleRate']=sample_rate
                    result['txSha256']=hashlib.sha256(incoming).hexdigest()
                return result
            except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as error:
                if sources:
                    logs.seek(0)
                    detail=logs.read(uhd.CLIENT_LOG_LIMIT).decode('utf-8','replace').strip()
                    raise uhd.Unavailable(str(error)+(f'\n{detail}' if detail else '')) from error
                raise
            finally:
                timer.cancel()
                cancel()
                signal.signal(signal.SIGTERM,old)

def run_project_pair(runtime, project, tx_id, clients, *, rx_window=None, sample_rate=1_000_000):
    if not 1<=len(tx_id)<=100:
        raise uhd.Unavailable('Select one transmitter id.')
    fd=os.open(project,os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd,'rb') as f:
        info=os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or not 1<=info.st_size<=PROJECT_LIMIT:
            raise uhd.Unavailable('Select a regular Workbench project of at most 64 KiB.')
        payload=f.read(PROJECT_LIMIT+1)
    if not payload or len(payload)!=info.st_size:
        raise uhd.Unavailable('Workbench project size changed while reading.')
    return execute(runtime,payload,tx_id,clients=clients,rx_window=rx_window,sample_rate=sample_rate)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime',type=Path,required=True)
    parser.add_argument('--tx',required=True)
    args=parser.parse_args()
    payload=sys.stdin.buffer.read(PROJECT_LIMIT+1)
    if not payload or len(payload)>PROJECT_LIMIT or not 1<=len(args.tx)<=100:
        return 2
    try:
        publish(execute(args.runtime.resolve(),payload,args.tx,observe=publish))
        return 0
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError) as error:
        print(str(error)[:300],file=sys.stderr)
        return 2

if __name__=='__main__':
    raise SystemExit(main())
