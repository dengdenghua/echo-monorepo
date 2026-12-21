"""One isolated page session's cache for explicitly public static responses.

Routing disables Chromium's normal HTTP cache. Reuse only completely received,
fresh assets, never a document, a data request, a private response or a failed
fetch. Retain the original response so Chromium sees the same bytes, MIME
type, CSP and integrity checks as on its first visit.
"""

from __future__ import annotations

import contextlib
import math
import re
import time
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import urlsplit

_LIMIT = 3 * 1024 * 1024
_SINGLE = 768 * 1024
_MIME = {
    "stylesheet": {"text/css"},
    "script": {
        "application/javascript",
        "text/javascript",
        "application/ecmascript",
        "text/ecmascript",
    },
}
_REQUEST_BLOCK = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "cookie",
        "cache-control",
        "pragma",
        "range",
        "if-match",
        "if-none-match",
        "if-modified-since",
        "if-unmodified-since",
        "if-range",
    }
)
_RESPONSE_BLOCK = frozenset(
    {
        "set-cookie",
        "set-cookie2",
        "vary",
        "www-authenticate",
        "proxy-authenticate",
        "content-range",
        "content-encoding",
        "transfer-encoding",
        "pragma",
        "clear-site-data",
        "refresh",
        "location",
    }
)


def _fresh_seconds(headers: dict[str, str], *, now: float) -> float:
    """Honor only one unambiguous public max-age. Never serve stale on error."""
    if _RESPONSE_BLOCK.intersection(headers):
        return 0
    parts = [p.strip().lower() for p in headers.get("cache-control", "").split(",")]
    if parts.count("public") != 1:
        return 0
    ages = []
    for part in parts:
        if part in {"public", "immutable", "must-revalidate", "no-transform"}:
            continue
        m = re.fullmatch(r"max-age=(\d{1,10})", part, re.ASCII)
        if not m:
            return 0
        ages.append(int(m[1]))
    if len(ages) != 1 or not re.fullmatch("[0-9]{1,10}", headers.get("age", "0")):
        return 0
    try:
        date = parsedate_to_datetime(headers.get("date", ""))
        if date.tzinfo is None or date.timestamp() > now + 60:
            return 0
        age = max(0.0, now - date.timestamp(), float(headers.get("age", "0")))
    except (TypeError, ValueError, OverflowError, OSError):
        return 0
    return max(0.0, min(300.0, ages[0] - age))


@dataclass(frozen=True)
class _Entry:
    response: Any
    deadline: float


class PublicAssets:
    """Never persisted. A fresh browser and a resumed task both start empty."""

    def __init__(self) -> None:
        self._entries: dict[tuple[str, str], _Entry] = {}
        self._size = 0
        self._closed = False
        self._invalidated: set[tuple[str, str]] = set()

    @staticmethod
    def _key(request: Any) -> tuple[str, str] | None:
        kind = request.resource_type
        if kind not in _MIME or request.method != "GET":
            return None
        url = request.url
        parsed = urlsplit(url)
        if (
            parsed.scheme != "https"
            or parsed.username is not None
            or parsed.query
            or parsed.fragment
        ):
            return None
        if not parsed.path.lower().endswith((".js", ".mjs") if kind == "script" else ".css"):
            return None
        return (kind, url)

    def find(self, request: Any) -> Any | None:
        key = self._key(request)
        if not key or key in self._invalidated or (entry := self._entries.get(key)) is None:
            return None
        if _REQUEST_BLOCK.intersection(request.all_headers()):
            # A conditional or private load may change the representation.
            # Do not fall back to an earlier copy even if that load fails.
            self._invalidated.add(key)
            return None
        if self._closed or key in self._invalidated or time.monotonic() >= entry.deadline:
            return None
        return entry.response

    def keep(self, request: Any, response: Any, *, started: float) -> bool:
        """Transfer disposal to this cache exactly once, after successful delivery."""
        key = self._key(request)
        if self._closed or not key or key in self._entries or response.status != 200:
            return False
        headers = response.headers
        size = headers.get("content-length", "")
        if (
            not re.fullmatch("[1-9][0-9]{0,5}", size)
            or int(size) > _SINGLE
            or headers.get("content-type", "").split(";", 1)[0].strip().lower() not in _MIME[key[0]]
            or "attachment" in headers.get("content-disposition", "").lower()
        ):
            return False
        ttl = _fresh_seconds(headers, now=time.time())
        if (
            ttl <= 0
            or not math.isfinite(started)
            or started > time.monotonic()
            or response.url != request.url
        ):
            return False
        if _REQUEST_BLOCK.intersection(request.all_headers()) or len(response.body()) != int(size):
            return False
        # The synchronous browser may have pumped other requests while waiting
        # for headers or body. Recheck both memory and ownership after all I/O.
        if (
            self._closed
            or key in self._entries
            or len(self._entries) >= 48
            or self._size + int(size) > _LIMIT
            or started + ttl <= time.monotonic()
        ):
            return False
        self._entries[key] = _Entry(response, started + ttl)
        self._size += int(size)
        return True

    def close(self) -> None:
        self._closed = True
        entries, self._entries = self._entries, {}
        self._size = 0
        for entry in entries.values():
            with contextlib.suppress(Exception):
                entry.response.dispose()
