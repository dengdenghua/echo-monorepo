"""Durable, atomic invitation budgets; no upstream credentials in this store."""

from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException

from runtime.platform.io.sqlite_schema import Migration, migrate
from runtime.safety.auth.scope import TenantScope

_SCHEMA = """
CREATE TABLE IF NOT EXISTS task_engines(member TEXT PRIMARY KEY, engine TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS owners(
    member TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, actor_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value INTEGER);
INSERT OR IGNORE INTO settings VALUES('enabled',0);
CREATE TABLE IF NOT EXISTS grants(
    id TEXT PRIMARY KEY, label TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
    expires REAL NOT NULL, max_requests INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0,
    revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS calls(
    id TEXT PRIMARY KEY, member TEXT, mode TEXT, status TEXT,
    started REAL, finished REAL, input_tokens INTEGER, output_tokens INTEGER);
CREATE TABLE IF NOT EXISTS model_receipts(
    member TEXT NOT NULL, request_key TEXT NOT NULL, body_digest TEXT NOT NULL,
    PRIMARY KEY(member, request_key));
"""
_MEMBER_MODELS_SCHEMA = """
CREATE TABLE IF NOT EXISTS member_models(
    member TEXT NOT NULL,
    model TEXT NOT NULL,
    PRIMARY KEY(member, model)
);
"""
_MIGRATIONS = (
    Migration(1, _SCHEMA),
    Migration(2, _MEMBER_MODELS_SCHEMA),
)

MAX_EXTENDED_REQUESTS = 50_000


class HotspotStore:
    def __init__(self, root: Path):
        root.mkdir(parents=True, exist_ok=True)
        self.path = root / "hotspot.db"
        with self.connect() as db:
            migrate(db, _MIGRATIONS, name="hotspot", shared=True)

    def task_engine(self, member):
        with self.connect() as db:
            row = db.execute("SELECT engine FROM task_engines WHERE member=?", (member,)).fetchone()
            return row[0] if row else "codex"

    def set_task_engine(self, member, engine):
        if engine not in {"codex", "opencode"}:
            raise ValueError("unsupported task engine")
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO task_engines VALUES(?,?)", (member, engine))

    def set_allowed_models(self, member: str, models: list[str] | None) -> list[str]:
        """Restrict a member grant to specific model IDs, or clear restrictions if empty."""
        cleaned: list[str] = []
        if models:
            if not isinstance(models, list) or len(models) > 100:
                raise ValueError("allowed_models must be a list of at most 100 models")
            for item in models:
                if not isinstance(item, str):
                    raise ValueError("invalid model identifier")
                name = item.strip()
                if not name or len(name) > 200 or any(ord(ch) < 32 for ch in name):
                    raise ValueError("invalid model identifier")
                if name not in cleaned:
                    cleaned.append(name)
        with self.connect() as db:
            db.execute("DELETE FROM member_models WHERE member=?", (member,))
            for model in cleaned:
                db.execute("INSERT INTO member_models(member, model) VALUES(?,?)", (member, model))
        return cleaned

    def allowed_models(self, member: str) -> list[str]:
        with self.connect() as db:
            rows = db.execute(
                "SELECT model FROM member_models WHERE member=? ORDER BY rowid",
                (member,),
            ).fetchall()
        return [str(r["model"]) for r in rows]

    def is_model_allowed(self, member: str, model: str) -> bool:
        with self.connect() as db:
            restricted = db.execute(
                "SELECT 1 FROM member_models WHERE member=? LIMIT 1",
                (member,),
            ).fetchone()
            if restricted is None:
                return True
            allowed = db.execute(
                "SELECT 1 FROM member_models WHERE member=? AND model=? LIMIT 1",
                (member, model),
            ).fetchone()
        return allowed is not None

    def set_owner(self, member, owner):
        """Who opened this role: an identity, never a credential."""
        if owner is None:
            return
        tenant_id = owner.get("tenant_id") if isinstance(owner, dict) else None
        actor_id = owner.get("actor_id") if isinstance(owner, dict) else None
        if not all(isinstance(v, str) and 0 < len(v) <= 200 for v in (tenant_id, actor_id)):
            raise ValueError("invalid owner")
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO owners VALUES(?,?,?)", (member, tenant_id, actor_id))

    def owner_scope(self, member) -> TenantScope | None:
        with self.connect() as db:
            row = db.execute(
                "SELECT tenant_id, actor_id FROM owners WHERE member=?", (member,)
            ).fetchone()
        return TenantScope(row["tenant_id"], row["actor_id"]) if row else None

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def enabled(self):
        with self.connect() as db:
            return bool(db.execute("SELECT value FROM settings WHERE key='enabled'").fetchone()[0])

    def set_enabled(self, value: bool):
        with self.connect() as db:
            db.execute("UPDATE settings SET value=? WHERE key='enabled'", (int(value),))

    def invite(self, label: str, hours: int = 8, max_requests: int = 100):
        if (
            not label.strip()
            or len(label) > 80
            or not 1 <= hours <= 168
            or not 1 <= max_requests <= 10000
        ):
            raise HTTPException(400, "名称、有效期或调用上限无效")
        token = secrets.token_urlsafe(40)
        grant_id = secrets.token_hex(12)
        with self.connect() as db:
            db.execute(
                "INSERT INTO grants(id,label,digest,expires,max_requests) VALUES(?,?,?,?,?)",
                (
                    grant_id,
                    label.strip(),
                    hashlib.sha256(token.encode()).hexdigest(),
                    time.time() + hours * 3600,
                    max_requests,
                ),
            )
        return {"id": grant_id, "token": token}

    def authorize(
        self, token: str, *, reserve: bool = False, request_key: str = "", body_digest: str = ""
    ):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT value FROM settings WHERE key='enabled'").fetchone()[0]:
                raise HTTPException(503, "热点已关闭")
            grant = db.execute(
                "SELECT * FROM grants WHERE digest=?", (hashlib.sha256(token.encode()).hexdigest(),)
            ).fetchone()
            if grant is None or grant["revoked"] or grant["expires"] <= time.time():
                raise HTTPException(401, "邀请无效、已撤销或已过期")
            if request_key and reserve:
                receipt = db.execute(
                    "SELECT body_digest FROM model_receipts WHERE member=? AND request_key=?",
                    (grant["id"], request_key),
                ).fetchone()
                if receipt:
                    detail = "此请求已接收，不会再次执行；请检查首次请求结果"
                    if receipt["body_digest"] != body_digest:
                        detail = "同一请求标识不能用于不同内容"
                    raise HTTPException(409, detail)
            if reserve and grant["used"] >= grant["max_requests"]:
                raise HTTPException(429, "此邀请的调用次数已用完")
            if reserve:
                db.execute("UPDATE grants SET used=used+1 WHERE id=?", (grant["id"],))
                if request_key:
                    db.execute(
                        "INSERT INTO model_receipts VALUES(?,?,?)",
                        (grant["id"], request_key, body_digest),
                    )
            return dict(grant)

    def active(self, grant_id: str) -> bool:
        with self.connect() as db:
            row = db.execute(
                "SELECT (SELECT value FROM settings WHERE key='enabled') AS enabled, "
                "revoked, expires FROM grants WHERE id=?",
                (grant_id,),
            ).fetchone()
        return (
            row is not None
            and bool(row["enabled"])
            and not row["revoked"]
            and row["expires"] > time.time()
        )

    def revoke(self, grant_id: str):
        with self.connect() as db:
            db.execute("UPDATE grants SET revoked=1 WHERE id=?", (grant_id,))

    def extend(
        self,
        grant_id: str,
        *,
        add_hours: int = 0,
        add_requests: int = 0,
    ) -> dict[str, object]:
        """Extend expiration and/or request budget for an unrevoked invitation."""
        if (
            type(add_hours) is not int
            or type(add_requests) is not int
            or not 0 <= add_hours <= 168
            or not 0 <= add_requests <= 10_000
            or (add_hours == 0 and add_requests == 0)
        ):
            raise HTTPException(400, "续期小时数 (0-168) 或追加次数 (0-10000) 无效")
        now = time.time()
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            grant = db.execute(
                "SELECT id, label, expires, max_requests, used, revoked FROM grants WHERE id=?",
                (grant_id,),
            ).fetchone()
            if grant is None:
                raise HTTPException(404, "邀请不存在")
            if grant["revoked"]:
                raise HTTPException(409, "已撤销的邀请不能续期")
            new_expires = (
                max(now, float(grant["expires"])) + add_hours * 3600
                if add_hours
                else float(grant["expires"])
            )
            new_max = min(MAX_EXTENDED_REQUESTS, int(grant["max_requests"]) + add_requests)
            db.execute(
                "UPDATE grants SET expires=?, max_requests=? WHERE id=?",
                (new_expires, new_max, grant_id),
            )
            engine_row = db.execute(
                "SELECT engine FROM task_engines WHERE member=?", (grant_id,)
            ).fetchone()
            model_rows = db.execute(
                "SELECT model FROM member_models WHERE member=? ORDER BY rowid", (grant_id,)
            ).fetchall()
        updated = dict(grant)
        updated["expires"] = new_expires
        updated["max_requests"] = new_max
        updated["task_engine"] = str(engine_row["engine"]) if engine_row else "codex"
        updated["allowed_models"] = [str(r["model"]) for r in model_rows]
        return updated

    def list(self):
        with self.connect() as db:
            grants = [
                dict(r)
                for r in db.execute(
                    "SELECT g.id, g.label, g.expires, g.max_requests, g.used, g.revoked, "
                    "COALESCE(te.engine, 'codex') AS task_engine "
                    "FROM grants g LEFT JOIN task_engines te ON te.member = g.id "
                    "ORDER BY g.expires DESC"
                )
            ]
            model_map: dict[str, list[str]] = {}
            for row in db.execute("SELECT member, model FROM member_models ORDER BY rowid"):
                model_map.setdefault(str(row["member"]), []).append(str(row["model"]))
        for grant in grants:
            grant["allowed_models"] = model_map.get(str(grant["id"]), [])
        return grants

    def audit(self, call_id: str, member: str, mode: str, status: str, usage=None):
        usage = usage if isinstance(usage, dict) else {}
        with self.connect() as db:
            db.execute(
                "INSERT OR IGNORE INTO calls(id,member,mode,status,started) VALUES(?,?,?,?,?)",
                (call_id, member, mode, status, time.time()),
            )
            db.execute(
                "UPDATE calls SET status=?,finished=?,input_tokens=?,output_tokens=? WHERE id=?",
                (
                    status,
                    None if status == "running" else time.time(),
                    usage.get("input_tokens"),
                    usage.get("output_tokens"),
                    call_id,
                ),
            )

    def usage(self):
        with self.connect() as db:
            return [
                dict(r) for r in db.execute("SELECT * FROM calls ORDER BY started DESC LIMIT 100")
            ]
