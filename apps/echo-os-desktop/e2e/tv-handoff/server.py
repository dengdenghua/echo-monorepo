"""Loopback-only TV API for two isolated Playwright browser contexts."""

from __future__ import annotations

import json
import os
import secrets
import socket
import sys
import threading
import time
from contextlib import chdir
from pathlib import Path
from tempfile import TemporaryDirectory


def main() -> None:
    repo = Path(__file__).resolve().parents[4]
    sys.path[:0] = [str(repo / "packages" / name) for name in ("echo-appliance", "echo-runtime")]
    with TemporaryDirectory(prefix="echo-tv-handoff-") as temporary, chdir(temporary), socket.socket() as sock:
        os.environ.update(ECHO_HOME=temporary, ECHO_DATA_DIR=temporary, ECHO_CONFIG_DIR=temporary)

        import uvicorn
        from appliance.agent_api.auth import session_cookie_name
        from appliance.security import ApplianceAuthenticator
        from appliance.tv_os import TVOSService, create_tv_os_router
        from fastapi import FastAPI
        from fastapi.responses import HTMLResponse
        from runtime.safety.auth.identity import encode_jwt_hs256

        secret = secrets.token_hex(32)
        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        app.include_router(
            create_tv_os_router(service=TVOSService(temporary), authenticator=ApplianceAuthenticator(secret))
        )

        @app.get("/", response_class=HTMLResponse)
        async def shell() -> str:
            return '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><main></main>'

        sock.bind(("127.0.0.1", 0))
        sock.listen()
        server = uvicorn.Server(
            uvicorn.Config(app, access_log=False, log_level="warning", timeout_graceful_shutdown=3)
        )

        def watch_parent() -> None:
            # EOF also tears down the fixture when the runner is interrupted.
            sys.stdin.buffer.read(1)
            server.should_exit = True

        threading.Thread(target=watch_parent, daemon=True).start()
        now = int(time.time())
        # Send the short-lived session over the test runner's private pipe.
        # There is no HTTP endpoint to mint a token and no developer account.
        session = {
            "origin": f"http://127.0.0.1:{sock.getsockname()[1]}",
            "name": session_cookie_name(),
            "value": encode_jwt_hs256({"sub": "tv-e2e", "iat": now, "exp": now + 120}, secret=secret),
        }
        print(json.dumps(session), flush=True)
        server.run(sockets=[sock])


if __name__ == "__main__":
    main()
