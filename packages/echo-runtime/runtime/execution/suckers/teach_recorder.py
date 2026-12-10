"""Teach-a-Task live browser recorder session store and step coalescer."""

from __future__ import annotations

import contextlib
import re
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.suckers.teach_task import (
    VALID_STEP_ACTIONS,
    TaughtSkillStore,
    compile_demonstration,
)
from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path

RECORDER_SCHEMA = "echo.teach_recorder.v1"
_MAX_RECORDED_STEPS = 80
_SECRET_FIELD_HINT = re.compile(
    r"(?:password|passwd|pwd|secret|token|pin|cvv|otp|api_key|passcode)",
    re.IGNORECASE,
)
_LOCK = threading.RLock()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _default_session() -> dict[str, Any]:
    now = _now_iso()
    return {
        "schema": RECORDER_SCHEMA,
        "session_id": "",
        "status": "idle",
        "title": "",
        "start_url": "",
        "steps": [],
        "started_at": None,
        "updated_at": now,
    }


def _validate_session(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != RECORDER_SCHEMA:
        raise RuntimeError("teach recorder session is invalid")
    if not isinstance(payload.get("steps"), list):
        raise RuntimeError("teach recorder steps must be a list")


def _active_scope(explicit: TenantScope | None) -> TenantScope | None:
    if explicit is not None:
        return explicit
    with contextlib.suppress(Exception):
        from runtime.platform.capabilities.tenant_context import (
            current_capability_scope,
        )

        return current_capability_scope()
    return None


def _normalize_step(raw: dict[str, Any]) -> dict[str, Any]:
    action = str(raw.get("action") or "").strip().lower()
    if action not in VALID_STEP_ACTIONS:
        raise ValueError(f"unsupported recorder step action: {action!r}")

    step: dict[str, Any] = {
        "id": str(raw.get("id") or f"stp_{uuid4().hex[:8]}"),
        "action": action,
        "parameterize": bool(raw.get("parameterize", False)),
        "is_secret": bool(raw.get("is_secret", False)),
    }
    for key in ("url", "selector", "label", "param_name"):
        val = raw.get(key)
        if isinstance(val, str) and val.strip():
            step[key] = val.strip()[:400]

    hint_blob = f"{step.get('selector', '')} {step.get('label', '')} {step.get('param_name', '')}"
    secret_handle = str(raw.get("secret_handle") or "").strip()
    is_secret = bool(step["is_secret"] or secret_handle or _SECRET_FIELD_HINT.search(hint_blob))

    if is_secret:
        # Zero-plaintext guard: drop literal typed secrets during capture.
        step["is_secret"] = True
        step["value"] = ""
        step["secret_handle"] = secret_handle or "vault://site.password"
    else:
        if raw.get("value") is not None:
            step["value"] = str(raw.get("value"))[:1000]
        if action == "wait":
            step["ms"] = min(30000, max(50, int(raw.get("ms") or 500)))

    return step


def _selector_from_relay_target(target: Any) -> str:
    if not isinstance(target, dict):
        return ""
    if target.get("id"):
        return f"#{target['id']}"
    tag = str(target.get("tag") or "div").lower()
    if target.get("name"):
        return f"{tag}[name='{target['name']}']"
    if target.get("aria_label"):
        return f"[aria-label='{target['aria_label']}']"
    return tag


class TeachRecorderStore:
    """Thread-safe persistence and normalization for live Teach-a-Task recording."""

    def __init__(
        self,
        scope: TenantScope | None = None,
        *,
        path: str | Path | None = None,
    ) -> None:
        self._scope = scope
        self._base_path = Path(path) if path is not None else None

    def _effective_path(self) -> Path:
        base = self._base_path or (app_paths().data_dir / "assistant" / "teach_recorder.json")
        if self._base_path is not None and self._scope is None:
            return base
        return tenant_scoped_path(base, _active_scope(self._scope))

    def _read(self) -> dict[str, Any]:
        with _LOCK:
            return dict(
                read_json_file(
                    self._effective_path(),
                    default_factory=_default_session,
                    validate=_validate_session,
                )
            )

    def _write(self, session: dict[str, Any]) -> dict[str, Any]:
        session["updated_at"] = _now_iso()
        atomic_write_json(self._effective_path(), session)
        return session

    def get_session(self) -> dict[str, Any]:
        return self._read()

    def start_session(self, *, title: str = "", start_url: str = "") -> dict[str, Any]:
        clean_title = (title or "").strip()[:120] or "新建录制流程"
        clean_url = (start_url or "").strip()[:400]
        now = _now_iso()
        steps: list[dict[str, Any]] = []
        if clean_url:
            steps.append(
                _normalize_step({"action": "navigate", "url": clean_url, "label": "起始页面"})
            )
        session = {
            "schema": RECORDER_SCHEMA,
            "session_id": f"rec_{uuid4().hex[:10]}",
            "status": "recording",
            "title": clean_title,
            "start_url": clean_url,
            "steps": steps,
            "started_at": now,
            "updated_at": now,
        }
        with _LOCK:
            return self._write(session)

    def append_step(
        self,
        raw_step: dict[str, Any],
        *,
        auto_start: bool = False,
    ) -> dict[str, Any]:
        normalized = _normalize_step(raw_step)
        with _LOCK:
            session = self._read()
            if session.get("status") != "recording":
                if not auto_start:
                    raise ValueError("teach recorder is not active; start a session first")
                session = self.start_session(
                    title=str(raw_step.get("session_title") or "浏览器录制流程"),
                    start_url="",
                )
            steps = list(session.get("steps") or [])
            if (
                normalized["action"] == "type"
                and steps
                and steps[-1].get("action") == "type"
                and steps[-1].get("selector")
                and steps[-1].get("selector") == normalized.get("selector")
                and steps[-1].get("url", "") == normalized.get("url", "")
            ):
                # Coalesce consecutive typing in the same input instead of per-keystroke clutter.
                prev = dict(steps[-1])
                prev["value"] = normalized.get("value", "")
                if normalized.get("is_secret"):
                    prev["is_secret"] = True
                    prev["value"] = ""
                    prev["secret_handle"] = normalized.get("secret_handle") or prev.get(
                        "secret_handle"
                    )
                steps[-1] = prev
            else:
                if len(steps) >= _MAX_RECORDED_STEPS:
                    raise ValueError(f"maximum recorded steps ({_MAX_RECORDED_STEPS}) reached")
                steps.append(normalized)
            session["steps"] = steps
            return self._write(session)

    def import_relay_activity(
        self,
        activities: list[dict[str, Any]],
        *,
        active_tab: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        with _LOCK:
            session = self._read()
            if session.get("status") != "recording":
                url = str((active_tab or {}).get("url") or "")
                title = str((active_tab or {}).get("title") or "浏览器示范流程")
                session = self.start_session(title=title, start_url=url)
            for event in activities:
                if not isinstance(event, dict):
                    continue
                kind = str(event.get("kind") or "").lower()
                selector = _selector_from_relay_target(event.get("target"))
                url = str(event.get("url") or (active_tab or {}).get("url") or "")
                target = event.get("target") if isinstance(event.get("target"), dict) else {}
                label = str(target.get("aria_label") or target.get("text") or "").strip()[:120]
                if kind == "pointerdown" and selector:
                    self.append_step(
                        {"action": "click", "selector": selector, "url": url, "label": label}
                    )
                elif kind in {"input", "paste"} and selector:
                    self.append_step(
                        {
                            "action": "type",
                            "selector": selector,
                            "url": url,
                            "label": label,
                            "value": str(event.get("value") or ""),
                        }
                    )
            return self._read()

    def update_step(self, index: int, patch: dict[str, Any]) -> dict[str, Any]:
        with _LOCK:
            session = self._read()
            steps = list(session.get("steps") or [])
            if not (0 <= index < len(steps)):
                raise IndexError("step index out of range")
            merged = dict(steps[index])
            for key in (
                "action",
                "url",
                "selector",
                "label",
                "value",
                "param_name",
                "secret_handle",
                "parameterize",
                "is_secret",
                "ms",
            ):
                if key in patch and patch[key] is not None:
                    merged[key] = patch[key]
            steps[index] = _normalize_step(merged)
            session["steps"] = steps
            return self._write(session)

    def remove_step(self, index: int) -> dict[str, Any]:
        with _LOCK:
            session = self._read()
            steps = list(session.get("steps") or [])
            if not (0 <= index < len(steps)):
                raise IndexError("step index out of range")
            steps.pop(index)
            session["steps"] = steps
            return self._write(session)

    def stop_and_compile(
        self,
        *,
        title: str = "",
        description: str = "",
        skill_store: TaughtSkillStore | None = None,
    ) -> dict[str, Any]:
        with _LOCK:
            session = self._read()
            steps = list(session.get("steps") or [])
            if not steps:
                raise ValueError("cannot compile an empty recording session")
            final_title = (title or session.get("title") or "").strip() or "录制自动化流程"
            compiled = compile_demonstration(
                title=final_title,
                description=description,
                steps=steps,
            )
            store = skill_store or TaughtSkillStore(scope=self._scope)
            saved = store.save_compiled(compiled)
            stopped = _default_session()
            self._write(stopped)
            return {"skill": saved, "session": stopped}


__all__ = [
    "RECORDER_SCHEMA",
    "TeachRecorderStore",
]
