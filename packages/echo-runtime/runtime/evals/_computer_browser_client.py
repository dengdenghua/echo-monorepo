"""Optional end-to-end wire for the isolated computer evaluation.

Only the shared product client and the fixed local trial entry point are
loaded in this browser. The sites under test run in separate browser processes.
The launcher never connects to an existing desktop, gateway or signed-in account.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import socket
import subprocess
import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar, copy_context
from pathlib import Path
from queue import Empty, SimpleQueue
from typing import Any

_BUNDLE: ContextVar[tuple[str, bytes] | None] = ContextVar("trial_browser_bundle", default=None)


@contextmanager
def browser_client(target: str) -> Iterator[None]:
    """Build in memory, once per suite. No application entry points or .env files."""
    if not target:
        yield
        return
    if target not in ("ai", "os"):
        raise ValueError("unknown_browser_client")
    repo = Path(__file__).resolve().parents[4]
    path = repo / "packages/web-shared/e2e/build-computer-client.mjs"
    node = shutil.which("node")
    if not node or not path.is_file():
        raise RuntimeError("trial_requires_monorepo_and_node")
    env = {
        k: v
        for k, v in os.environ.items()
        if k.upper()
        in {
            "PATH",
            "PATHEXT",
            "SYSTEMROOT",
            "WINDIR",
            "HOME",
            "USERPROFILE",
            "TEMP",
            "TMP",
            "TMPDIR",
            "LOCALAPPDATA",
            "PROCESSOR_ARCHITECTURE",
        }
    }
    bundle = subprocess.run(
        [node, str(path), target],
        cwd=repo,
        env=env,
        check=True,
        timeout=90,
        stdout=subprocess.PIPE,
    ).stdout
    if not bundle.startswith(b"var EchoTrial=") or len(bundle) > 2_000_000:
        raise RuntimeError("unexpected_browser_build")
    token = _BUNDLE.set((target, bundle))
    try:
        yield
    finally:
        _BUNDLE.reset(token)


def active_browser() -> str:
    bundle = _BUNDLE.get()
    return bundle[0] if bundle else ""


@contextmanager
def _local_gateway(app: Any, bundle: bytes) -> Iterator[str]:
    import uvicorn
    from starlette.responses import HTMLResponse, Response

    server = uvicorn.Server(
        uvicorn.Config(
            app,
            host="127.0.0.1",
            port=0,
            lifespan="off",
            proxy_headers=False,
            access_log=False,
            log_config=None,
            log_level="error",
            timeout_graceful_shutdown=4,
        )
    )
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as channel:
        channel.bind(("127.0.0.1", 0))
        port = channel.getsockname()[1]

        # Serve both resources over the same real TCP origin as the socket.
        # A synthetic document fulfilled by a route has no local IP provenance.
        async def index(_: Any) -> HTMLResponse:
            return HTMLResponse(
                '<!doctype html><meta charset="utf-8"><script src="/client.js"></script>',
                headers={
                    "Content-Security-Policy": "default-src 'none'; script-src 'self'; "
                    f"connect-src ws://127.0.0.1:{port}/api/realtime; frame-ancestors 'none'",
                    "Cache-Control": "no-store",
                },
            )

        async def script(_: Any) -> Response:
            return Response(
                bundle, media_type="text/javascript", headers={"Cache-Control": "no-store"}
            )

        app.add_route("/", index, methods=["GET"])
        app.add_route("/client.js", script, methods=["GET"])
        ctx = copy_context()
        worker = threading.Thread(
            target=ctx.run, args=(server.run, [channel]), name="echo-trial-gateway", daemon=True
        )
        worker.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                if not worker.is_alive() or time.monotonic() >= deadline:
                    raise RuntimeError("trial_gateway_not_ready")
                worker.join(0.02)
            yield f"http://127.0.0.1:{port}"
        finally:
            server.should_exit = True
            worker.join(8)
            if worker.is_alive():
                server.force_exit = True
                worker.join(4)
                if worker.is_alive():
                    raise RuntimeError("trial_gateway_not_stopped")


class _BrowserPeer:
    """Never call Playwright from the tool thread issuing an interrupt."""

    def __init__(self, page: Any) -> None:
        self.page = page
        self.outbound: SimpleQueue[dict[str, Any]] = SimpleQueue()
        self.inbound: deque[dict[str, Any]] = deque()

    def send_json(self, frame: dict[str, Any]) -> None:
        self.outbound.put(frame)

    def receive_json(self) -> dict[str, Any]:
        deadline = time.monotonic() + 600
        while not self.inbound:
            if time.monotonic() > deadline:
                raise TimeoutError("trial_gateway_inactive")
            pending = []
            while True:
                try:
                    pending.append(self.outbound.get_nowait())
                except Empty:
                    break
            frames = self.page.evaluate("frames => EchoTrial.exchange(frames)", pending)
            self.inbound.extend(frames)
        return self.inbound.popleft()


@contextmanager
def browser_socket(app: Any, key: str, audit: dict[str, Any]) -> Iterator[_BrowserPeer]:
    from playwright.sync_api import sync_playwright

    from runtime.execution.suckers.browser_launch import launch_chromium

    from ._computer_chat import _ISOLATED_HOME

    client = _BUNDLE.get()
    if not client or not key or not _ISOLATED_HOME.get():
        raise ValueError("browser_socket_requires_isolation")
    target, bundle = client
    with (
        _local_gateway(app, bundle) as origin,
        sync_playwright() as pw,
        launch_chromium(pw.chromium) as browser,
        browser.new_context(service_workers="block", accept_downloads=False) as context,
    ):
        ws = origin.replace("http://", "ws://") + "/api/realtime"
        connections = []
        page = context.new_page()
        page.on("websocket", lambda connection: connections.append(connection.url))

        response = page.goto(origin + "/", timeout=10000)
        if not response or not response.ok or page.url != origin + "/":
            raise RuntimeError("browser_fixture_unavailable")
        page.evaluate("key => EchoTrial.open(key)", key)
        try:
            yield _BrowserPeer(page)
            if connections != [ws] or not page.evaluate("() => EchoTrial.verified()"):
                raise ValueError("unexpected_trial_connections")
            audit.update(
                browser_client=target,
                browser_version=browser.version,
                client_sha256=hashlib.sha256(bundle).hexdigest(),
                transport="loopback",
                verified_user_item=True,
            )
        finally:
            if not page.is_closed():
                page.evaluate("() => EchoTrial.close()")
