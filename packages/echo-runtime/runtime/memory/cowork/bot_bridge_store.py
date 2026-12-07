"""Durable store for PaChat-style external Bot bridges in cowork threads.

Each bridge issues a single-use pairing code that lets an external agent
(e.g. Grok Bot, Claude, OpenClaw) pair over HTTP, pull only its ContextGrant-
authorized thread slice, receive signed webhook wake-ups on explicit @mentions,
and post replies attributed by the server as ``agent`` / ``ai``.
"""

from __future__ import annotations

import hashlib
import json
import os
import secrets
import threading
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

from runtime.memory.threads.event_log import validate_thread_id
from runtime.platform.io.sqlite import connect_closing
from runtime.platform.io.sqlite_schema import Migration, configure, execute_script, migrate
from runtime.safety.auth.url_guard import check_url

BridgeGrantScope = Literal["from_join", "summary", "all"]
VALID_BRIDGE_GRANT_SCOPES: frozenset[str] = frozenset({"from_join", "summary", "all"})
_LOCAL_HTTP_HOSTS: frozenset[str] = frozenset({"localhost", "127.0.0.1", "::1"})

_SCHEMA = """
CREATE TABLE IF NOT EXISTS bot_bridges (
    id              TEXT PRIMARY KEY,
    thread_id       TEXT NOT NULL,
    member_id       TEXT NOT NULL UNIQUE,
    tenant_id       TEXT NOT NULL DEFAULT 'local',
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    grant_scope     TEXT NOT NULL DEFAULT 'from_join',
    webhook_url     TEXT NOT NULL DEFAULT '',
    webhook_secret  TEXT NOT NULL DEFAULT '',
    pair_token_hash TEXT NOT NULL DEFAULT '',
    bot_token_hash  TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'pending',
    created_by      TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    expires_at      TEXT NOT NULL,
    paired_at       TEXT,
    last_seen_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_bot_bridges_thread ON bot_bridges(thread_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_bot_bridges_pair_hash ON bot_bridges(pair_token_hash);
CREATE INDEX IF NOT EXISTS idx_bot_bridges_bot_hash ON bot_bridges(bot_token_hash);

CREATE TABLE IF NOT EXISTS bot_bridge_mentions (
    id                      TEXT PRIMARY KEY,
    bridge_id               TEXT NOT NULL,
    thread_id               TEXT NOT NULL,
    member_id               TEXT NOT NULL,
    sender_name             TEXT NOT NULL DEFAULT '',
    text                    TEXT NOT NULL,
    authorized_history_json TEXT NOT NULL DEFAULT '[]',
    status                  TEXT NOT NULL DEFAULT 'pending',
    created_at              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_bridge_mentions_pending
    ON bot_bridge_mentions(bridge_id, status, created_at);
"""

_MIGRATIONS = (Migration(1, _SCHEMA),)


def _now() -> datetime:
    return datetime.now(UTC)


def _iso(dt: datetime) -> str:
    return dt.isoformat()


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _serialize_bounded_history(history: list[Any] | None, *, max_bytes: int = 32000) -> str:
    items = list(history or [])[-40:]
    while items:
        encoded = json.dumps(items, ensure_ascii=False, default=str)
        if len(encoded.encode("utf-8")) <= max_bytes:
            return encoded
        if len(items) == 1:
            item = items[0]
            if isinstance(item, dict):
                trimmed = {
                    k: (v[:1000] if isinstance(v, str) and len(v) > 1000 else v)
                    for k, v in item.items()
                }
                encoded = json.dumps([trimmed], ensure_ascii=False, default=str)
                if len(encoded.encode("utf-8")) <= max_bytes:
                    return encoded
            elif isinstance(item, str):
                encoded = json.dumps([item[:2000]], ensure_ascii=False)
                if len(encoded.encode("utf-8")) <= max_bytes:
                    return encoded
            return "[]"
        items.pop(0)
    return "[]"


def _clean_text(value: object, *, label: str, max_len: int, allow_empty: bool = False) -> str:
    raw = str(value or "").strip()
    if not raw:
        if allow_empty:
            return ""
        raise ValueError(f"{label} is required")
    if len(raw) > max_len:
        raise ValueError(f"{label} must be at most {max_len} characters")
    if any(ord(ch) < 32 and ch not in "\n\r\t" for ch in raw):
        raise ValueError(f"{label} contains control characters")
    return raw


def validate_webhook_url(raw: str | None) -> str:
    """Validate optional webhook callback URL against SSRF vectors."""
    url = str(raw or "").strip()
    if not url:
        return ""
    if len(url) > 2048:
        raise ValueError("webhook_url must be at most 2048 characters")
    if any(ord(ch) < 32 or ch == " " for ch in url):
        raise ValueError("webhook_url contains invalid characters")
    parsed = urlparse(url)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").strip().lower()
    allow_local = os.environ.get("ECHO_BOT_BRIDGE_ALLOW_LOCALHOST", "").strip() == "1"
    if not host or scheme not in {"http", "https"}:
        raise ValueError("webhook_url must use https:// (or localhost http://)")
    if scheme == "http" and (not allow_local or host not in _LOCAL_HTTP_HOSTS):
        raise ValueError("plain http:// webhook_url is allowed only for localhost when opted in")
    if not (allow_local and host in _LOCAL_HTTP_HOSTS):
        verdict = check_url(url, allow_private=False, resolve_dns=False)
        if not verdict.allow:
            raise ValueError(f"webhook_url host address is not permitted: {verdict.reason}")
    return url


def _normalize_grant_scope(scope: object) -> BridgeGrantScope:
    normalized = str(scope or "from_join").strip().lower()
    if normalized not in VALID_BRIDGE_GRANT_SCOPES:
        raise ValueError("grant_scope must be one of from_join, summary, all")
    if normalized == "summary":
        return "summary"
    if normalized == "all":
        return "all"
    return "from_join"


def _public_bridge(row: tuple[Any, ...]) -> dict[str, Any]:
    (
        bridge_id,
        thread_id,
        member_id,
        tenant_id,
        name,
        description,
        grant_scope,
        webhook_url,
        status,
        created_by,
        created_at,
        expires_at,
        paired_at,
        last_seen_at,
    ) = row
    parsed = urlparse(str(webhook_url or "")) if webhook_url else None
    return {
        "id": bridge_id,
        "thread_id": thread_id,
        "member_id": member_id,
        "tenant_id": tenant_id,
        "name": name,
        "description": description,
        "grant_scope": grant_scope,
        "has_webhook": bool(webhook_url),
        "webhook_host": parsed.netloc if parsed and parsed.netloc else "",
        "status": status,
        "created_by": created_by,
        "created_at": created_at,
        "expires_at": expires_at,
        "paired_at": paired_at,
        "last_seen_at": last_seen_at,
    }


def _internal_bridge(row: tuple[Any, ...]) -> dict[str, Any]:
    pub = _public_bridge(row[:-1])
    pub["webhook_url"] = str(row[7] or "")
    pub["webhook_secret"] = str(row[-1] or "")
    return pub


_PUBLIC_COLS = (
    "id, thread_id, member_id, tenant_id, name, description, grant_scope, "
    "webhook_url, status, created_by, created_at, expires_at, paired_at, last_seen_at"
)
_INTERNAL_COLS = f"{_PUBLIC_COLS}, webhook_secret"


class BotBridgeStore:
    """SQLite persistence for external webhook/poll Bot members."""

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or (Path.home() / ".echo" / "bot_bridges.db")
        self._lock = threading.RLock()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as conn:
            migrate(conn, _MIGRATIONS, name="bot_bridge", shared=False)

    def _connect(self):
        conn = connect_closing(self.db_path)
        configure(conn)
        return conn

    def create_bridge(
        self,
        thread_id: str,
        *,
        tenant_id: str,
        name: str,
        created_by: str,
        description: str = "",
        webhook_url: str = "",
        grant_scope: str = "from_join",
        expires_in_seconds: int = 3600,
    ) -> tuple[dict[str, Any], str]:
        tid = validate_thread_id(thread_id)
        clean_tenant = _clean_text(tenant_id or "local", label="tenant_id", max_len=120)
        clean_name = _clean_text(name, label="name", max_len=80)
        clean_desc = _clean_text(description, label="description", max_len=500, allow_empty=True)
        clean_webhook = validate_webhook_url(webhook_url)
        scope = _normalize_grant_scope(grant_scope)
        ttl = max(60, min(7 * 24 * 3600, int(expires_in_seconds)))
        now = _now()
        bridge_id = f"br_{uuid.uuid4().hex[:12]}"
        member_id = f"bot_{uuid.uuid4().hex[:8]}"
        pair_token = f"echo_pair_{secrets.token_urlsafe(24)}"
        webhook_secret = secrets.token_hex(24)
        with self._lock, self._connect() as conn:
            execute_script(conn, "")
            conn.execute(
                "INSERT INTO bot_bridges ("
                "id, thread_id, member_id, tenant_id, name, description, grant_scope, "
                "webhook_url, webhook_secret, pair_token_hash, bot_token_hash, status, "
                "created_by, created_at, expires_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'pending', ?, ?, ?)",
                (
                    bridge_id,
                    tid,
                    member_id,
                    clean_tenant,
                    clean_name,
                    clean_desc,
                    scope,
                    clean_webhook,
                    webhook_secret,
                    _hash_token(pair_token),
                    str(created_by or "local")[:120],
                    _iso(now),
                    _iso(now + timedelta(seconds=ttl)),
                ),
            )
            row = conn.execute(
                f"SELECT {_PUBLIC_COLS} FROM bot_bridges WHERE id = ?",  # nosec B608
                (bridge_id,),
            ).fetchone()
        assert row is not None
        return _public_bridge(row), pair_token

    def list_for_thread(self, thread_id: str, *, tenant_id: str) -> list[dict[str, Any]]:
        tid = validate_thread_id(thread_id)
        clean_tenant = _clean_text(tenant_id or "local", label="tenant_id", max_len=120)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"SELECT {_PUBLIC_COLS} FROM bot_bridges "  # nosec B608
                "WHERE thread_id = ? AND tenant_id = ? ORDER BY created_at DESC",
                (tid, clean_tenant),
            ).fetchall()
        return [_public_bridge(row) for row in rows]

    def get_by_member_id(self, member_id: str) -> dict[str, Any] | None:
        clean_id = str(member_id or "").strip()
        if not clean_id:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                f"SELECT {_INTERNAL_COLS} FROM bot_bridges WHERE member_id = ? AND status = 'active'",  # nosec B608
                (clean_id,),
            ).fetchone()
        return _internal_bridge(row) if row else None

    def list_active_by_member_ids(self, member_ids: list[str]) -> list[dict[str, Any]]:
        ids = [str(mid or "").strip() for mid in member_ids if str(mid or "").strip()]
        if not ids:
            return []
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"SELECT {_PUBLIC_COLS} FROM bot_bridges "  # nosec B608
                f"WHERE status = 'active' AND member_id IN ({placeholders})",
                tuple(ids),
            ).fetchall()
        return [_public_bridge(row) for row in rows]

    def pair_bridge(
        self,
        pair_token: str,
        *,
        display_name: str | None = None,
        description: str | None = None,
        webhook_url: str | None = None,
    ) -> tuple[dict[str, Any], str, str]:
        token = _clean_text(pair_token, label="code", max_len=256)
        token_hash = _hash_token(token)
        now = _now()
        bot_token = f"echo_bot_{secrets.token_urlsafe(32)}"
        with self._lock, self._connect() as conn:
            row = conn.execute(
                f"SELECT {_INTERNAL_COLS} FROM bot_bridges WHERE pair_token_hash = ?",  # nosec B608
                (token_hash,),
            ).fetchone()
            if row is None:
                raise ValueError("pairing code not found or already used")
            bridge = _internal_bridge(row)
            if bridge["status"] != "pending":
                raise ValueError("pairing code is no longer active")
            if datetime.fromisoformat(bridge["expires_at"]) <= now:
                raise ValueError("pairing code expired")
            next_name = (
                _clean_text(display_name, label="display_name", max_len=80)
                if display_name and display_name.strip()
                else bridge["name"]
            )
            next_desc = (
                _clean_text(description, label="description", max_len=500, allow_empty=True)
                if description is not None
                else bridge["description"]
            )
            next_webhook = (
                validate_webhook_url(webhook_url)
                if webhook_url is not None and webhook_url.strip()
                else bridge["webhook_url"]
            )
            now_iso = _iso(now)
            cursor = conn.execute(
                "UPDATE bot_bridges SET "
                "name = ?, description = ?, webhook_url = ?, "
                "pair_token_hash = '', bot_token_hash = ?, status = 'active', "
                "paired_at = ?, last_seen_at = ? "
                "WHERE id = ? AND status = 'pending'",
                (
                    next_name,
                    next_desc,
                    next_webhook,
                    _hash_token(bot_token),
                    now_iso,
                    now_iso,
                    bridge["id"],
                ),
            )
            if cursor.rowcount != 1:
                raise ValueError("pairing code is no longer active")
            updated = conn.execute(
                f"SELECT {_INTERNAL_COLS} FROM bot_bridges WHERE id = ?",  # nosec B608
                (bridge["id"],),
            ).fetchone()
        assert updated is not None
        return _public_bridge(updated[:-1]), bot_token, str(updated[-1] or "")

    def authenticate_bot(self, bot_token: str) -> dict[str, Any] | None:
        raw = str(bot_token or "").strip()
        if not raw:
            return None
        token_hash = _hash_token(raw)
        now_iso = _iso(_now())
        with self._lock, self._connect() as conn:
            row = conn.execute(
                f"SELECT {_INTERNAL_COLS} FROM bot_bridges WHERE bot_token_hash = ? AND status = 'active'",  # nosec B608
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            conn.execute(
                "UPDATE bot_bridges SET last_seen_at = ? WHERE id = ?",
                (now_iso, row[0]),
            )
        bridge = _internal_bridge(row)
        bridge["last_seen_at"] = now_iso
        return bridge

    def revoke_bridge(
        self, bridge_id: str, *, thread_id: str, tenant_id: str
    ) -> dict[str, Any] | None:
        tid = validate_thread_id(thread_id)
        clean_id = _clean_text(bridge_id, label="bridge_id", max_len=80)
        clean_tenant = _clean_text(tenant_id or "local", label="tenant_id", max_len=120)
        with self._lock, self._connect() as conn:
            row = conn.execute(
                f"SELECT {_PUBLIC_COLS} FROM bot_bridges WHERE id = ? AND thread_id = ? AND tenant_id = ?",  # nosec B608
                (clean_id, tid, clean_tenant),
            ).fetchone()
            if row is None:
                return None
            conn.execute(
                "UPDATE bot_bridges SET status = 'revoked', pair_token_hash = '', bot_token_hash = '' WHERE id = ?",
                (clean_id,),
            )
            revoked = conn.execute(
                f"SELECT {_PUBLIC_COLS} FROM bot_bridges WHERE id = ?",  # nosec B608
                (clean_id,),
            ).fetchone()
        return _public_bridge(revoked) if revoked else None

    def record_mention(
        self,
        bridge_id: str,
        *,
        thread_id: str,
        member_id: str,
        sender_name: str,
        text: str,
        authorized_history: list[Any],
    ) -> str:
        mention_id = f"mn_{uuid.uuid4().hex[:12]}"
        payload_json = _serialize_bounded_history(authorized_history)
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO bot_bridge_mentions ("
                "id, bridge_id, thread_id, member_id, sender_name, text, "
                "authorized_history_json, status, created_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
                (
                    mention_id,
                    bridge_id,
                    thread_id,
                    member_id,
                    str(sender_name or "member")[:120],
                    str(text or "")[:16000],
                    payload_json,
                    _iso(_now()),
                ),
            )
        return mention_id

    def list_pending_mentions(self, bridge_id: str, *, limit: int = 20) -> list[dict[str, Any]]:
        capped = max(1, min(100, int(limit)))
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT id, thread_id, member_id, sender_name, text, "
                "authorized_history_json, status, created_at "
                "FROM bot_bridge_mentions WHERE bridge_id = ? AND status = 'pending' "
                "ORDER BY created_at ASC LIMIT ?",
                (bridge_id, capped),
            ).fetchall()
        items: list[dict[str, Any]] = []
        for row in rows:
            try:
                history = json.loads(row[5] or "[]")
            except json.JSONDecodeError:
                history = []
            items.append(
                {
                    "id": row[0],
                    "thread_id": row[1],
                    "member_id": row[2],
                    "sender_name": row[3],
                    "text": row[4],
                    "authorized_history": history if isinstance(history, list) else [],
                    "status": row[6],
                    "created_at": row[7],
                }
            )
        return items

    def mark_mentions_delivered(self, mention_ids: list[str]) -> None:
        ids = [str(mid or "").strip() for mid in mention_ids if str(mid or "").strip()]
        if not ids:
            return
        placeholders = ",".join("?" for _ in ids)
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE bot_bridge_mentions SET status = 'delivered' "
                f"WHERE status = 'pending' AND id IN ({placeholders})",  # nosec B608
                tuple(ids),
            )


_DEFAULT_STORE_LOCK = threading.Lock()
_DEFAULT_STORE: BotBridgeStore | None = None


def default_bot_bridge_store() -> BotBridgeStore:
    global _DEFAULT_STORE
    with _DEFAULT_STORE_LOCK:
        if _DEFAULT_STORE is None:
            _DEFAULT_STORE = BotBridgeStore()
        return _DEFAULT_STORE
