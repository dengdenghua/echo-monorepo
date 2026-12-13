from __future__ import annotations

import logging
import os
import subprocess
import sys

from runtime.platform.ui.server_options import (
    SensitiveQueryRedactionFilter,
    install_sensitive_query_log_redaction,
)


def test_desktop_cors_only_for_explicit_local_shell(monkeypatch):
    import pytest
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.websockets import WebSocketDisconnect

    from runtime.platform.ui.local_origin_guard import LocalOriginGuardMiddleware
    from runtime.platform.ui.server_options import _desktop_app

    app = FastAPI()
    app.add_middleware(LocalOriginGuardMiddleware)

    @app.post("/test")
    def submit():
        return {"ok": True}

    monkeypatch.delenv("ECHO_DESKTOP_UI_ORIGIN", raising=False)
    monkeypatch.setenv("ECHO_DESKTOP", "1")
    assert _desktop_app(app, "127.0.0.1") is app
    for invalid in (
        "http://127.0.0.1:65536",
        "http://127.0.0.1:1010",
        "http://localhost:8080",
        "*",
    ):
        monkeypatch.setenv("ECHO_DESKTOP_UI_ORIGIN", invalid)
        assert _desktop_app(app, "127.0.0.1") is app
    trusted = "http://127.0.0.1:53764"
    monkeypatch.setenv("ECHO_DESKTOP_UI_ORIGIN", trusted)
    assert _desktop_app(app, "0.0.0.0") is app
    with TestClient(_desktop_app(app, "127.0.0.1"), base_url="http://127.0.0.1") as client:
        headers = {
            "Origin": trusted,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        }
        response = client.options("/test", headers=headers)
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == trusted
        assert response.headers["access-control-allow-credentials"] == "true"
        assert client.post("/test", headers={"Origin": trusted}).status_code == 200
        assert client.post("/test").status_code == 200
        for origin in (
            "null",
            "app://other",
            "https://untrusted.example",
            "http://127.0.0.1:53765",
        ):
            denied = client.options("/test", headers={**headers, "Origin": origin})
            assert "access-control-allow-origin" not in denied.headers
            assert client.post("/test", headers={"Origin": origin}).status_code == 403
            with (
                pytest.raises(WebSocketDisconnect) as refused,
                client.websocket_connect("/channel", headers={"Origin": origin}),
            ):
                raise AssertionError("unexpected connection")
            assert refused.value.code == 1008
    monkeypatch.delenv("ECHO_DESKTOP")
    assert _desktop_app(app, "127.0.0.1") is app


def test_managed_desktop_pipe_close_runs_lifespan_shutdown(tmp_path):
    code = """
from fastapi import FastAPI
from contextlib import asynccontextmanager
from runtime.platform.ui.server_options import run_uvicorn

@asynccontextmanager
async def lifetime(app):
    print("started", flush=True)
    yield
    print("stopped", flush=True)

run_uvicorn(FastAPI(lifespan=lifetime), host="127.0.0.1", port=0)
"""
    process = subprocess.Popen(
        [sys.executable, "-c", code],
        env={**os.environ, "ECHO_HOME": str(tmp_path), "ECHO_MANAGED_BACKEND_STDIN": "1"},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        # Wait for startup before closing stdin. A pre-start EOF exercises
        # Uvicorn's separate startup cancellation path.
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=1) as pool:
            try:
                assert pool.submit(process.stdout.readline).result(timeout=20).strip() == "started"
            except BaseException:
                process.kill()
                raise
        out, err = process.communicate(timeout=15)
        assert process.returncode == 0, err
        assert "stopped" in out
    finally:
        if process.poll() is None:
            process.kill()
        process.wait(timeout=5)


def test_sensitive_query_redaction_filter_scrubs_http_and_websocket_paths() -> None:
    record = logging.LogRecord(
        name="uvicorn.error",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "WebSocket %s" [accepted]',
        args=(("127.0.0.1", 5000), "/api/realtime?token=top-secret&mode=live"),
        exc_info=None,
    )

    assert SensitiveQueryRedactionFilter().filter(record) is True
    rendered = record.getMessage()
    assert "top-secret" not in rendered
    assert "/api/realtime?token=[REDACTED]&mode=live" in rendered


def test_sensitive_query_redaction_filter_scrubs_all_supported_key_names() -> None:
    record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="%s",
        args=("/path?access_token=one&auth_token=two&TOKEN=three&safe=value",),
        exc_info=None,
    )

    SensitiveQueryRedactionFilter().filter(record)
    rendered = record.getMessage()
    assert all(secret not in rendered for secret in ("one", "two", "three"))
    assert rendered.endswith("safe=value")


def test_install_sensitive_query_log_redaction_is_idempotent() -> None:
    loggers = [logging.getLogger("uvicorn.access"), logging.getLogger("uvicorn.error")]
    original_filters = [list(logger.filters) for logger in loggers]
    try:
        for logger in loggers:
            logger.filters = [
                item
                for item in logger.filters
                if not isinstance(item, SensitiveQueryRedactionFilter)
            ]

        install_sensitive_query_log_redaction()
        install_sensitive_query_log_redaction()

        for logger in loggers:
            installed = [
                item for item in logger.filters if isinstance(item, SensitiveQueryRedactionFilter)
            ]
            assert len(installed) == 1
    finally:
        for logger, filters in zip(loggers, original_filters, strict=True):
            logger.filters = filters
