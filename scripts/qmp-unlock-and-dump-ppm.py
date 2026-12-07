#!/usr/bin/env python3
"""Unlock Echo OS login screen via QMP send-key and capture /work/live-disk/live-screen.ppm."""

import json
import socket
import sys
import time


def recv_json_line(sock: socket.socket) -> dict:
    buf = bytearray()
    while True:
        chunk = sock.recv(4096)
        if not chunk:
            raise RuntimeError("QMP socket closed unexpectedly")
        buf.extend(chunk)
        if b"\n" in buf:
            line, _rest = buf.split(b"\n", 1)
            return json.loads(line.decode("utf-8"))


def qmp_cmd(sock: socket.socket, execute: str, arguments: dict | None = None) -> dict:
    payload: dict = {"execute": execute}
    if arguments is not None:
        payload["arguments"] = arguments
    sock.sendall((json.dumps(payload) + "\n").encode("utf-8"))
    while True:
        msg = recv_json_line(sock)
        if "return" in msg:
            return msg
        if "error" in msg:
            raise RuntimeError(f"QMP error for {execute}: {msg}")


def main() -> int:
    qmp_sock = "/run/echo-live-qmp.sock"
    ppm_path = "/work/live-disk/live-screen.ppm"

    keys_sequence: list[list[str]] = [
        ["tab"],
        ["shift", "a"],
        ["d"],
        ["m"],
        ["i"],
        ["n"],
        ["minus"],
        ["shift", "l"],
        ["o"],
        ["c"],
        ["a"],
        ["l"],
        ["minus"],
        ["2"],
        ["0"],
        ["2"],
        ["6"],
        ["shift", "1"],
        ["ret"],
    ]

    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
        sock.settimeout(20.0)
        sock.connect(qmp_sock)
        greeting = recv_json_line(sock)
        if "QMP" not in greeting:
            raise RuntimeError(f"Unexpected QMP greeting: {greeting}")

        qmp_cmd(sock, "qmp_capabilities")

        for qkeys in keys_sequence:
            qmp_cmd(
                sock,
                "send-key",
                {
                    "keys": [{"type": "qcode", "data": k} for k in qkeys],
                    "hold-time": 50,
                },
            )
            time.sleep(0.08)

        time.sleep(6.0)
        qmp_cmd(sock, "screendump", {"filename": ppm_path})

    print("PPM_UNLOCKED_CAPTURED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
