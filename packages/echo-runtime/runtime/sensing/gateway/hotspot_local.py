"""Local listener controls without importing the optional A2A server."""

from __future__ import annotations

import json
import os
import secrets
from pathlib import Path

from fastapi import HTTPException, Request

ROOT = Path.home() / ".echo" / "codex-hotspot"
MAX_BODY = 2 * 1024 * 1024
DEFAULT_PORT = 8322
MAX_LOG_BYTES = 2 * 1024 * 1024


def hotspot_port() -> int:
    """Return the configured local hotspot TCP port (defaults to 8322)."""
    raw = os.environ.get("ECHO_HOTSPOT_PORT", "").strip()
    if not raw:
        return DEFAULT_PORT
    try:
        port = int(raw)
    except ValueError:
        return DEFAULT_PORT
    return port if 1 <= port <= 65535 else DEFAULT_PORT


def rotate_service_log(path: Path, max_bytes: int = MAX_LOG_BYTES) -> None:
    """Rotate ``service.log`` -> ``service.log.1`` when it reaches ``max_bytes``."""
    try:
        if not path.is_file() or path.stat().st_size < max_bytes:
            return
        backup = path.with_name(f"{path.name}.1")
        path.replace(backup)
    except OSError:
        # On Windows a running child holds an open append handle; skip rotation until restart.
        return


def owner_token(root: Path) -> str:
    root.mkdir(parents=True, exist_ok=True)
    path = root / "owner.token"
    if not path.exists():
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except (
            FileExistsError
        ):  # intentional: Another process created the token; read that file below.
            pass
        else:
            with os.fdopen(fd, "w") as file:
                file.write(secrets.token_urlsafe(48))
    return path.read_text().strip()


async def bounded_body(request: Request):
    chunks = bytearray()
    async for chunk in request.stream():
        chunks.extend(chunk)
        if len(chunks) > MAX_BODY:
            raise HTTPException(413, "请求过大")
    try:
        request._body = bytes(chunks)
        value = json.loads(chunks)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, "请求必须是 JSON") from None
    if not isinstance(value, dict):
        raise HTTPException(400, "请求必须是 JSON 对象")
    return value
