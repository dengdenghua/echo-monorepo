"""Shared server options for every Uvicorn entrypoint."""

import logging
import os
import re
import threading
from typing import Any

UVICORN_WEBSOCKET_PROTOCOL = "websockets-sansio"
_SENSITIVE_QUERY_VALUE = re.compile(
    r"([?&](?:token|access_token|auth_token)=)([^&#\s\"']*)",
    flags=re.IGNORECASE,
)


def _redact_sensitive_query_value(value: Any) -> Any:
    """Return a logging argument with credential query values removed."""

    if isinstance(value, str):
        return _SENSITIVE_QUERY_VALUE.sub(r"\1[REDACTED]", value)
    if isinstance(value, tuple):
        return tuple(_redact_sensitive_query_value(item) for item in value)
    if isinstance(value, list):
        return [_redact_sensitive_query_value(item) for item in value]
    if isinstance(value, dict):
        return {key: _redact_sensitive_query_value(item) for key, item in value.items()}
    return value


class SensitiveQueryRedactionFilter(logging.Filter):
    """Scrub credential-like query parameters before Uvicorn formats logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = _redact_sensitive_query_value(record.msg)
        record.args = _redact_sensitive_query_value(record.args)
        return True


def install_sensitive_query_log_redaction() -> None:
    """Protect both HTTP access and WebSocket handshake log channels."""

    for logger_name in ("uvicorn.access", "uvicorn.error"):
        logger = logging.getLogger(logger_name)
        if not any(isinstance(item, SensitiveQueryRedactionFilter) for item in logger.filters):
            logger.addFilter(SensitiveQueryRedactionFilter())


def _desktop_app(app: Any, host: str) -> Any:
    """Only the managed loopback gateway can serve the Echo Shell origin."""
    from starlette.middleware.cors import CORSMiddleware

    from runtime.safety.auth.origin_policy import is_loopback_hostname, scope_header

    origin = os.environ.get("ECHO_DESKTOP_UI_ORIGIN", "")
    match = re.fullmatch(r"http://127\.0\.0\.1:([1-9]\d{3,4})", origin, re.ASCII)
    if (
        not is_loopback_hostname(host)
        or os.environ.get("ECHO_DESKTOP") != "1"
        or not match
        or not 1024 <= int(match[1]) <= 65535
    ):
        return app
    cors = CORSMiddleware(
        app,
        allow_origins=[origin],
        allow_credentials=True,
        allow_methods=["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "ETag", "X-Request-ID"],
    )

    async def desktop(scope, receive, send):
        # CORS alone cannot prevent simple cross-origin writes or WebSockets.
        # Keep non-browser clients such as the host's IPC login working.
        kind = scope["type"]
        if kind in {"http", "websocket"} and scope_header(scope, b"origin") not in (None, origin):
            if kind == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            else:
                await send({"type": "http.response.start", "status": 403, "headers": []})
                await send({"type": "http.response.body", "body": b""})
            return
        await cors(scope, receive, send)

    return desktop


def run_uvicorn(app: Any, **kwargs: Any) -> None:
    """Run Uvicorn on the maintained SansIO WebSocket implementation."""

    # Keep Uvicorn optional at module-import time.  CLI entrypoints perform
    # their own dependency check before building the application, while this
    # late import also keeps embedded/test callers deterministic.
    import uvicorn

    install_sensitive_query_log_redaction()
    if os.environ.pop("ECHO_MANAGED_BACKEND_STDIN", None) == "1":
        # The desktop owns the write end of this dedicated pipe. EOF means
        # either a normal quit or host death. Let Uvicorn run its lifespan
        # shutdown, then let PyInstaller's bootloader remove its extraction.
        app = _desktop_app(app, str(kwargs.get("host") or ""))
        config = uvicorn.Config(app, ws=UVICORN_WEBSOCKET_PROTOCOL, **kwargs)
        server = uvicorn.Server(config)

        def watch_host() -> None:
            try:
                os.read(0, 1)
            except OSError:
                logging.getLogger(__name__).warning("Desktop control pipe closed unexpectedly")
            finally:
                server.should_exit = True

        threading.Thread(target=watch_host, name="echo-desktop-lifetime", daemon=True).start()
        server.run()
        return
    uvicorn.run(app, ws=UVICORN_WEBSOCKET_PROTOCOL, **kwargs)


__all__ = [
    "SensitiveQueryRedactionFilter",
    "UVICORN_WEBSOCKET_PROTOCOL",
    "install_sensitive_query_log_redaction",
    "run_uvicorn",
]
