"""Multi-channel proactive mobile & IM push notifications with signed remote quick-actions."""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import json
import secrets
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote
from uuid import uuid4

from runtime.platform.assistant_duties import AssistantDutyStore, is_assistant_globally_paused
from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path
from runtime.safety.auth.url_guard import check_url, safe_httpx_request

PUSH_SCHEMA = "echo.assistant_push.v1"
VALID_PUSH_KINDS = frozenset(
    {"ntfy", "bark", "webhook", "feishu", "dingtalk", "slack", "telegram"}
)
VALID_PUSH_EVENTS = frozenset({"briefing", "email_draft", "watch_alert", "pause_change"})
VALID_REMOTE_ACTIONS = frozenset(
    {"approve_briefing", "dismiss_briefing", "pause_assistant", "resume_assistant"}
)
_SECRET_CONFIG_KEYS = frozenset({"bot_token", "device_key", "secret", "auth_token"})
_REDACT_MASK = "••••••"
_MAX_TARGETS = 25
_MAX_DELIVERIES = 30
_MAX_REMOTE_TOKENS = 200
_LOCK = threading.RLock()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _active_scope(explicit: TenantScope | None) -> TenantScope | None:
    if explicit is not None:
        return explicit
    with contextlib.suppress(Exception):
        from runtime.platform.capabilities.tenant_context import (
            current_capability_scope,
        )

        return current_capability_scope()
    return None


def _default_state() -> dict[str, Any]:
    return {
        "schema": PUSH_SCHEMA,
        "signing_secret": secrets.token_hex(32),
        "targets": [],
        "deliveries": [],
        "remote_tokens": {},
        "updated_at": _now_iso(),
    }


def _validate_state(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != PUSH_SCHEMA:
        raise RuntimeError("assistant push state is invalid")
    if not isinstance(payload.get("targets"), list) or not isinstance(
        payload.get("deliveries"), list
    ):
        raise RuntimeError("assistant push state lists are invalid")


def _redact_target(target: dict[str, Any]) -> dict[str, Any]:
    out = dict(target)
    raw_cfg = target.get("config") if isinstance(target.get("config"), dict) else {}
    safe_cfg: dict[str, Any] = {}
    for k, v in raw_cfg.items():
        if k in _SECRET_CONFIG_KEYS and str(v or "").strip():
            safe_cfg[k] = _REDACT_MASK
        else:
            safe_cfg[k] = v
    out["config"] = safe_cfg
    return out


def _in_quiet_hours(quiet_hours: Any, now_hour: int) -> bool:
    if not isinstance(quiet_hours, dict):
        return False
    start = quiet_hours.get("start_hour")
    end = quiet_hours.get("end_hour")
    if not isinstance(start, int) or not isinstance(end, int):
        return False
    if not (0 <= start <= 23 and 0 <= end <= 23):
        return False
    if start == end:
        return False
    if start < end:
        return start <= now_hour < end
    return now_hour >= start or now_hour < end


def _scope_key(scope: TenantScope | None) -> str:
    if scope is None:
        return "local:local"
    return f"{scope.tenant_id}:{scope.actor_id}"


class AssistantPushStore:
    """Thread-safe JSON store for push targets, delivery history, and remote tokens."""

    def __init__(
        self,
        scope: TenantScope | None = None,
        *,
        path: str | Path | None = None,
    ) -> None:
        self._scope = scope
        self._base_path = Path(path) if path is not None else None

    def _effective_path(self) -> Path:
        base = self._base_path or (app_paths().data_dir / "assistant" / "push_targets.json")
        if self._base_path is not None and self._scope is None:
            return base
        return tenant_scoped_path(base, _active_scope(self._scope))

    def _read(self) -> dict[str, Any]:
        target = self._effective_path()
        with _LOCK:
            data = read_json_file(
                target,
                default_factory=_default_state,
                validate=_validate_state,
            )
            state = dict(data)
            if not state.get("signing_secret"):
                state["signing_secret"] = secrets.token_hex(32)
                self._write(state)
            return state

    def _write(self, state: dict[str, Any]) -> dict[str, Any]:
        target = self._effective_path()
        state["updated_at"] = _now_iso()
        atomic_write_json(target, state)
        return state

    def list_targets(self, *, redact: bool = True) -> list[dict[str, Any]]:
        targets = [dict(t) for t in (self._read().get("targets") or []) if isinstance(t, dict)]
        return [_redact_target(t) for t in targets] if redact else targets

    def list_deliveries(self) -> list[dict[str, Any]]:
        return [dict(d) for d in (self._read().get("deliveries") or []) if isinstance(d, dict)]

    def upsert_target(
        self,
        *,
        kind: str,
        label: str,
        config: dict[str, Any] | None = None,
        events: list[str] | None = None,
        quiet_hours: dict[str, int] | None = None,
        enabled: bool = True,
        target_id: str | None = None,
    ) -> dict[str, Any]:
        clean_kind = (kind or "").strip().lower()
        if clean_kind not in VALID_PUSH_KINDS:
            raise ValueError(f"unsupported push kind: {kind!r}")
        clean_label = (label or "").strip()[:80]
        if not clean_label:
            raise ValueError("push target label must not be empty")
        clean_id = (target_id or f"psh_{uuid4().hex[:10]}").strip().lower()
        clean_events = [
            e for e in (events if events is not None else ["briefing", "email_draft", "watch_alert"])
            if e in VALID_PUSH_EVENTS
        ]
        if not clean_events:
            clean_events = ["briefing", "email_draft"]
        clean_cfg = {str(k): str(v).strip()[:1000] for k, v in (config or {}).items() if v is not None}

        with _LOCK:
            state = self._read()
            targets = list(state.get("targets") or [])
            existing_idx = next(
                (i for i, row in enumerate(targets) if row.get("id") == clean_id), None
            )
            now = _now_iso()
            existing_cfg: dict[str, Any] = (
                dict(targets[existing_idx].get("config") or {})
                if existing_idx is not None
                else {}
            )
            merged_cfg = dict(clean_cfg)
            for sec_key in _SECRET_CONFIG_KEYS:
                if merged_cfg.get(sec_key) == _REDACT_MASK and existing_cfg.get(sec_key):
                    merged_cfg[sec_key] = existing_cfg[sec_key]
            created_at = (
                targets[existing_idx].get("created_at", now)
                if existing_idx is not None
                else now
            )
            record = {
                "id": clean_id,
                "kind": clean_kind,
                "label": clean_label,
                "enabled": bool(enabled),
                "events": clean_events,
                "quiet_hours": (
                    {
                        "start_hour": int(quiet_hours["start_hour"]),
                        "end_hour": int(quiet_hours["end_hour"]),
                    }
                    if isinstance(quiet_hours, dict)
                    and "start_hour" in quiet_hours
                    and "end_hour" in quiet_hours
                    else None
                ),
                "config": merged_cfg,
                "created_at": created_at,
                "updated_at": now,
            }
            if existing_idx is not None:
                targets[existing_idx] = record
            else:
                if len(targets) >= _MAX_TARGETS:
                    raise ValueError(f"maximum push targets ({_MAX_TARGETS}) reached")
                targets.append(record)
            state["targets"] = targets
            self._write(state)
            return _redact_target(record)

    def delete_target(self, target_id: str) -> bool:
        clean_id = (target_id or "").strip().lower()
        with _LOCK:
            state = self._read()
            targets = list(state.get("targets") or [])
            filtered = [t for t in targets if t.get("id") != clean_id]
            if len(filtered) == len(targets):
                return False
            state["targets"] = filtered
            self._write(state)
            return True

    def record_delivery(self, entry: dict[str, Any]) -> None:
        with _LOCK:
            state = self._read()
            deliveries = list(state.get("deliveries") or [])
            deliveries.insert(0, entry)
            state["deliveries"] = deliveries[:_MAX_DELIVERIES]
            self._write(state)

    def mint_token(
        self,
        action: str,
        *,
        item_id: str | None = None,
        ttl_seconds: int = 86400,
    ) -> str:
        if action not in VALID_REMOTE_ACTIONS:
            raise ValueError(f"unsupported remote action: {action!r}")
        if action in {"approve_briefing", "dismiss_briefing"} and not (item_id or "").strip():
            raise ValueError("item_id is required for briefing remote actions")
        nonce = secrets.token_urlsafe(12)
        with _LOCK:
            state = self._read()
            secret_bytes = str(state["signing_secret"]).encode("utf-8")
            sig = hmac.new(secret_bytes, f"{nonce}:{action}".encode(), hashlib.sha256).hexdigest()
            tokens = dict(state.get("remote_tokens") or {})
            now_ts = time.time()
            # Prune expired/used oldest tokens when approaching cap.
            if len(tokens) >= _MAX_REMOTE_TOKENS:
                active = {
                    k: v
                    for k, v in tokens.items()
                    if not v.get("used") and float(v.get("expires_at") or 0) > now_ts
                }
                tokens = dict(list(active.items())[-(_MAX_REMOTE_TOKENS // 2) :])
            tokens[nonce] = {
                "action": action,
                "item_id": (item_id or "").strip().lower() or None,
                "scope_key": _scope_key(_active_scope(self._scope)),
                "expires_at": now_ts + max(60, int(ttl_seconds)),
                "used": False,
                "sig": sig,
            }
            state["remote_tokens"] = tokens
            self._write(state)
        return f"{nonce}.{sig}"

    def consume_token(self, raw_token: str) -> dict[str, Any]:
        parts = (raw_token or "").strip().split(".", 1)
        if len(parts) != 2 or not parts[0] or not parts[1]:
            raise ValueError("malformed remote action token")
        nonce, provided_sig = parts
        with _LOCK:
            state = self._read()
            tokens = dict(state.get("remote_tokens") or {})
            record = tokens.get(nonce)
            if not isinstance(record, dict):
                raise ValueError("remote action token not found")
            secret_bytes = str(state["signing_secret"]).encode("utf-8")
            expected_sig = hmac.new(
                secret_bytes, f"{nonce}:{record.get('action', '')}".encode(), hashlib.sha256
            ).hexdigest()
            if not hmac.compare_digest(expected_sig, provided_sig):
                raise ValueError("invalid remote action signature")
            if record.get("used"):
                raise ValueError("remote action token already used")
            if float(record.get("expires_at") or 0) < time.time():
                raise ValueError("remote action token expired")
            updated = dict(record)
            updated["used"] = True
            updated["used_at"] = _now_iso()
            tokens[nonce] = updated
            state["remote_tokens"] = tokens
            self._write(state)
            return updated


def mint_remote_action_token(
    action: str,
    *,
    item_id: str | None = None,
    scope: TenantScope | None = None,
    ttl_seconds: int = 86400,
    store: AssistantPushStore | None = None,
) -> str:
    """Create a single-use HMAC-signed token for mobile push quick-actions."""
    push_store = store or AssistantPushStore(scope=scope)
    return push_store.mint_token(action, item_id=item_id, ttl_seconds=ttl_seconds)


def execute_remote_action_token(
    token: str,
    *,
    scope: TenantScope | None = None,
    duty_store: AssistantDutyStore | None = None,
    store: AssistantPushStore | None = None,
) -> dict[str, Any]:
    """Verify and consume a remote action token and apply it to AssistantDutyStore."""
    push_store = store or AssistantPushStore(scope=scope)
    duties = duty_store or AssistantDutyStore(scope=scope)
    try:
        record = push_store.consume_token(token)
    except ValueError as primary_err:
        if (
            store is not None
            or scope is not None
            or "not found" not in str(primary_err)
        ):
            raise
        tenants_root = app_paths().data_dir / "assistant" / "tenants"
        matched: tuple[dict[str, Any], AssistantDutyStore] | None = None
        if tenants_root.is_dir():
            for cand in tenants_root.glob("*/push_targets.json"):
                cand_store = AssistantPushStore(path=cand)
                try:
                    rec = cand_store.consume_token(token)
                except ValueError:
                    continue
                matched = (rec, AssistantDutyStore(path=cand.parent / "duties.json"))
                break
        if matched is None:
            raise
        record, duties = matched
    action = str(record["action"])

    if action in {"approve_briefing", "dismiss_briefing"}:
        status = "approved" if action == "approve_briefing" else "dismissed"
        from runtime.platform.assistant_actions import approve_and_execute_briefing

        try:
            outcome = approve_and_execute_briefing(
                str(record.get("item_id") or ""),
                status,
                duty_store=duties,
                scope=scope,
                send_now=(action == "approve_briefing"),
            )
        except KeyError:
            raise ValueError("referenced briefing item no longer exists") from None
        return {"ok": True, "action": action, "item": outcome["item"]}
    if action == "pause_assistant":
        next_state = duties.set_global_paused(True)
        return {"ok": True, "action": action, "global_paused": next_state["global_paused"]}
    if action == "resume_assistant":
        next_state = duties.set_global_paused(False)
        return {"ok": True, "action": action, "global_paused": next_state["global_paused"]}
    raise ValueError(f"unsupported remote action: {action}")


def _build_channel_request(
    target: dict[str, Any],
    *,
    event_kind: str,
    title: str,
    body: str,
    item_id: str | None,
    public_base_url: str,
    push_store: AssistantPushStore,
) -> tuple[str, dict[str, str], dict[str, Any] | None, str | None]:
    kind = str(target.get("kind") or "")
    cfg = target.get("config") or {}
    clean_base = (public_base_url or "").rstrip("/")

    if kind == "ntfy":
        server = str(cfg.get("url") or "https://ntfy.sh").rstrip("/")
        topic = quote(str(cfg.get("topic") or "").strip(), safe="")
        if not topic:
            raise ValueError("ntfy topic is required")
        headers: dict[str, str] = {
            "Title": title[:120],
            "Priority": "high" if event_kind in {"email_draft", "watch_alert"} else "default",
            "Tags": "robot,echo",
        }
        if clean_base and item_id:
            approve_tok = push_store.mint_token("approve_briefing", item_id=item_id)
            dismiss_tok = push_store.mint_token("dismiss_briefing", item_id=item_id)
            headers["Click"] = f"{clean_base}/assistant-mobile"
            headers["Actions"] = (
                f"http, 批准, {clean_base}/api/assistant/remote-action/{approve_tok}, method=POST; "
                f"http, 忽略, {clean_base}/api/assistant/remote-action/{dismiss_tok}, method=POST"
            )
        return f"{server}/{topic}", headers, None, body

    if kind == "bark":
        server = str(cfg.get("url") or "https://api.day.app").rstrip("/")
        device_key = quote(str(cfg.get("device_key") or "").strip(), safe="")
        if not device_key:
            raise ValueError("bark device_key is required")
        return (
            f"{server}/{device_key}",
            {"Content-Type": "application/json"},
            {"title": title, "body": body, "group": "Echo Assistant"},
            None,
        )

    if kind == "feishu":
        url = str(cfg.get("url") or "").strip()
        if not url:
            raise ValueError("feishu webhook url is required")
        return (
            url,
            {"Content-Type": "application/json"},
            {"msg_type": "text", "content": {"text": f"[Echo 助理] {title}\n{body}"}},
            None,
        )

    if kind == "dingtalk":
        url = str(cfg.get("url") or "").strip()
        if not url:
            raise ValueError("dingtalk webhook url is required")
        return (
            url,
            {"Content-Type": "application/json"},
            {"msgtype": "text", "text": {"content": f"[Echo 助理] {title}\n{body}"}},
            None,
        )

    if kind == "slack":
        url = str(cfg.get("url") or "").strip()
        if not url:
            raise ValueError("slack webhook url is required")
        return (
            url,
            {"Content-Type": "application/json"},
            {"text": f"*{title}*\n{body}"},
            None,
        )

    if kind == "telegram":
        bot_token = str(cfg.get("bot_token") or "").strip()
        chat_id = str(cfg.get("chat_id") or "").strip()
        if not bot_token or not chat_id:
            raise ValueError("telegram bot_token and chat_id are required")
        return (
            f"https://api.telegram.org/bot{bot_token}/sendMessage",
            {"Content-Type": "application/json"},
            {"chat_id": chat_id, "text": f"{title}\n\n{body}"},
            None,
        )

    if kind == "webhook":
        url = str(cfg.get("url") or "").strip()
        if not url:
            raise ValueError("webhook url is required")
        payload = {
            "event": event_kind,
            "title": title,
            "body": body,
            "item_id": item_id,
            "ts": _now_iso(),
        }
        headers = {"Content-Type": "application/json"}
        secret = str(cfg.get("secret") or "").strip()
        if secret:
            raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
            sig = hmac.new(secret.encode("utf-8"), raw, hashlib.sha256).hexdigest()
            headers["X-Echo-Signature"] = f"sha256={sig}"
        return url, headers, payload, None

    raise ValueError(f"unsupported push kind: {kind}")


def dispatch_assistant_push(
    event_kind: str,
    title: str,
    body: str,
    *,
    item_id: str | None = None,
    scope: TenantScope | None = None,
    public_base_url: str = "",
    store: AssistantPushStore | None = None,
    http_client: Any = None,
    now_hour: int | None = None,
    target_id: str | None = None,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Fan out an assistant push notification across configured targets."""
    if event_kind != "pause_change" and event_kind != "test" and is_assistant_globally_paused(scope):
        return {"ok": True, "sent": 0, "skipped": "assistant_paused", "results": []}

    push_store = store or AssistantPushStore(scope=scope)
    targets = push_store.list_targets(redact=False)
    current_hour = datetime.now().hour if now_hour is None else int(now_hour)
    results: list[dict[str, Any]] = []
    sent_count = 0

    for target in targets:
        if target_id and target.get("id") != target_id.strip().lower():
            continue
        if not target.get("enabled", True):
            continue
        if event_kind != "test" and event_kind not in (target.get("events") or []):
            continue
        if event_kind != "test" and _in_quiet_hours(target.get("quiet_hours"), current_hour):
            results.append(
                {"target_id": target["id"], "kind": target["kind"], "status": "skipped_quiet_hours"}
            )
            continue

        delivery = {
            "id": f"dlv_{uuid4().hex[:10]}",
            "target_id": target["id"],
            "kind": target["kind"],
            "event_kind": event_kind,
            "title": title[:120],
            "status": "error",
            "http_status": None,
            "error": None,
            "created_at": _now_iso(),
        }
        try:
            url, headers, json_body, text_body = _build_channel_request(
                target,
                event_kind=event_kind,
                title=title,
                body=body,
                item_id=item_id,
                public_base_url=public_base_url,
                push_store=push_store,
            )
            if dry_run:
                verdict = check_url(url, allow_private=False, resolve_dns=False)
                if not verdict.allow:
                    raise ValueError(f"url_guard rejected: {verdict.reason}")
                delivery["status"] = "dry_run_ok"
                delivery["http_status"] = 0
                sent_count += 1
            elif http_client is not None:
                kwargs: dict[str, Any] = {"headers": headers}
                if json_body is not None:
                    kwargs["json"] = json_body
                else:
                    kwargs["content"] = text_body or ""
                resp = http_client.post(url, **kwargs)
                status_code = int(getattr(resp, "status_code", 200))
                delivery["http_status"] = status_code
                delivery["status"] = "sent" if 200 <= status_code < 400 else "http_error"
                if delivery["status"] == "sent":
                    sent_count += 1
                else:
                    delivery["error"] = f"HTTP {status_code}"
            else:
                resp = safe_httpx_request(
                    "POST",
                    url,
                    headers=headers,
                    json=json_body,
                    data=text_body if json_body is None else None,
                    timeout=8.0,
                    read_cap_bytes=32_768,
                )
                delivery["http_status"] = resp.status_code
                delivery["status"] = "sent" if 200 <= resp.status_code < 400 else "http_error"
                if delivery["status"] == "sent":
                    sent_count += 1
                else:
                    delivery["error"] = f"HTTP {resp.status_code}"
        except Exception as exc:  # noqa: BLE001 — isolate channel failures
            delivery["error"] = str(exc)[:300]

        push_store.record_delivery(delivery)
        results.append(delivery)

    return {"ok": True, "sent": sent_count, "results": results}


__all__ = [
    "AssistantPushStore",
    "PUSH_SCHEMA",
    "VALID_PUSH_EVENTS",
    "VALID_PUSH_KINDS",
    "VALID_REMOTE_ACTIONS",
    "dispatch_assistant_push",
    "execute_remote_action_token",
    "mint_remote_action_token",
]
