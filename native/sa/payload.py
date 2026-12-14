"""One-way payload probe executed inside a preconfigured RFsimulator test endpoint."""
import hashlib
import json
import socket
import sys
import time

# UDP avoids generating user-plane return traffic in the other scheduling direction.
# Every packet has a distinct index. Loss, undelivered data and duplicates fail closed.
mode, address, peer, port, nonce, role = sys.argv[1:]
count = 128
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
    sock.settimeout(12)
    sock.bind((address, int(port) if mode == 'receive' else 0))
    records = {}
    if mode == "receive":
        print("ready", flush=True)
        for _ in range(count):
            packet, (source, _) = sock.recvfrom(1024)
            if source != peer or len(packet) != 1000:
                raise RuntimeError("Unexpected endpoint or packet length")
            index = int.from_bytes(packet[:4], 'big')
            if index >= count or index in records:
                raise RuntimeError("Duplicate or unknown payload")
            records[index] = packet
    elif mode == 'send':
        for index in range(count):
            token = f"{nonce}-{role}-{index}".encode("ascii")
            packet = index.to_bytes(4, 'big') + hashlib.shake_256(token).digest(996)
            sock.sendto(packet, (peer, int(port)))
            records[index] = packet
            time.sleep(.015)
    else:
        raise ValueError("Unknown role")
    data = b''.join(records[index] for index in range(count))
    print(json.dumps({"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}))
