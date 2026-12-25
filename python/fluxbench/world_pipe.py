"""Synchronous binary IPC for an explicitly supplied local RF World.

No device discovery, sockets, subprocess execution or code loading. A trusted
caller owns both binary streams and the fresh single-link World. The protocol
uses fixed little-endian headers and bounded CF32 frames.
"""
from __future__ import annotations

import math
import struct
import numpy as np

_MAGIC = b"FBW1"
_REQUEST = struct.Struct("<4sII")
_REPLY = struct.Struct("<4sIIQ")
MAX_FRAME = 16384
MAX_CAPACITY = 262144
DEFAULT_CAPACITY = 65536
_HELLO, _SEND, _RECEIVE, _STOP = range(4)
_OK, _BLOCKED = range(2)


class ProtocolError(ValueError):
    """Malformed or incomplete session; never a successful transfer."""


def _read_exact(stream, size):
    parts = bytearray()
    while len(parts) < size:
        block = stream.read(size-len(parts))
        if not block:
            raise ProtocolError("Incomplete RF World pipe frame or session")
        parts.extend(block)
    return bytes(parts)


def _write_exact(stream, data):
    pending = memoryview(data)
    while pending:
        size = stream.write(pending)
        if not isinstance(size,int) or not 0 < size <= len(pending):
            raise ProtocolError("Incomplete RF World pipe write")
        pending = pending[size:]


def serve(world, tx, rx, source, sink, *, capacity=DEFAULT_CAPACITY):
    """Serve one trusted local synchronous client; return counters on STOP.

    Capacity counts accepted but unread IQ pairs. A SEND that cannot fit is
    rejected atomically with status BLOCKED; the caller retains all samples.
    RECEIVE yields up to the requested count from accepted TX only, and the
    simulated clock advances exactly by the number returned.
    """
    if type(capacity) is not int or not 1 <= capacity <= MAX_CAPACITY:
        raise ValueError("Invalid RF World pipe capacity")
    if tx is rx or tx.world is not world or rx.world is not world or world.realtime or world._started:
        raise ValueError("RF World pipe requires fresh distinct radios on a non-realtime World")
    snapshot = world.inspect()
    if (len(snapshot["radios"]) != 2 or len(snapshot["links"]) != 1
        or snapshot["links"][0]["tx"] != tx.name or snapshot["links"][0]["rx"] != rx.name
        or tx.rate != rx.rate or not math.isfinite(rx.rate) or rx.rate <= 0):
        raise ValueError("RF World pipe supports exactly one directional equal-clock link")
    sent = received = 0

    def reply(status,count=0,payload=b""):
        _write_exact(sink,_REPLY.pack(_MAGIC,status,count,received))
        if payload:
            _write_exact(sink,payload)
        sink.flush()

    while True:
        magic,op,count = _REQUEST.unpack(_read_exact(source,_REQUEST.size))
        if magic != _MAGIC or op not in (_HELLO,_SEND,_RECEIVE,_STOP):
            raise ProtocolError("Unknown RF World pipe protocol or operation")
        if op in (_HELLO,_STOP):
            if count:
                raise ProtocolError("Control request count must be zero")
        elif not 1 <= count <= MAX_FRAME:
            raise ProtocolError("RF World pipe frame exceeds sample bound")
        if op == _HELLO:
            reply(_OK,capacity)
        elif op == _SEND:
            samples=np.frombuffer(_read_exact(source,count*8),dtype="<c8")
            if not np.isfinite(samples).all():
                raise ProtocolError("Nonfinite IQ is unsupported")
            if count > capacity-(sent-received):
                reply(_BLOCKED)
                continue
            if tx.send(samples) != count:
                raise ProtocolError("RF World did not accept complete TX frame")
            sent += count
            reply(_OK,count)
        elif op == _RECEIVE:
            count=min(count,sent-received)
            if not count:
                reply(_BLOCKED)
                continue
            samples=np.asarray(rx.receive(count),dtype="<c8")
            if samples.shape != (count,) or not np.isfinite(samples).all():
                raise ProtocolError("RF World did not produce complete finite RX frame")
            received += count
            if abs(world.time*rx.rate-received) > 1e-5:
                raise ProtocolError("RF World pipe clock diverged from returned samples")
            reply(_OK,count,samples.tobytes())
        elif sent != received:
            reply(_BLOCKED)
        else:
            reply(_OK)
            return dict(sent=sent,received=received,simulated_time=world.time)
