#!/usr/bin/env python3
"""Capture QMP screendump to /work/live-disk/live-screen.ppm without external deps."""

import json
import socket
import sys

def recv_json(sock: socket.socket) -> dict:
    buf = bytearray()
    while True:
        chunk = sock.recv(4096)
        if not chunk:
            raise RuntimeError("QMP socket closed unexpectedly")
        buf.extend(chunk)
        if b"\n" in buf:
            line, _ = buf.split(b"\n", 1)
            return json.loads(line.decode("utf-8"))

def main() -> int:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(15.0)
        s.connect("/run/echo-live-qmp.sock")
        recv_json(s)
        s.sendall(b'{"execute":"qmp_capabilities"}\n')
        recv_json(s)
        cmd = json.dumps({"execute": "screendump", "arguments": {"filename": "/work/live-disk/live-screen.ppm"}}).encode() + b"\n"
        s.sendall(cmd)
        resp = recv_json(s)
        if "return" not in resp:
            raise RuntimeError(f"screendump failed: {resp}")
    print("PPM_CAPTURED")
    return 0

if __name__ == "__main__":
    sys.exit(main())
