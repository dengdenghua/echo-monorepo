"""Pydantic request payloads and synthetic recovery connection for task runs."""

from __future__ import annotations

import asyncio
from contextlib import suppress
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator


class TaskTakeoverRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    reason: str | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def _normalize_reason(cls, value: Any) -> str | None:
        text = str(value or "").strip()
        return text or None


_MAX_START_PROMPT_CHARS = 8000
_MAX_START_ATTACHMENTS = 4
_MAX_START_ATTACHMENT_DATA_URL_CHARS = 2_900_000
_ALLOWED_START_ATTACHMENT_KEYS = frozenset(
    {
        "filename",
        "name",
        "mime_type",
        "mediaType",
        "media_type",
        "path",
        "url",
        "data_url",
        "dataUrl",
        "artifact_url",
    }
)
_ALLOWED_AUTOMATION_TARGET_KEYS = frozenset(
    {
        "source",
        "url",
        "app_id",
        "app_name",
        "icon_url",
    }
)


class TaskStartRequest(BaseModel):
    """Start one agent task from a one-line intent (the desktop intent box)."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    computer: bool = False
    execution_engine: Literal[
        "auto", "echo", "codex", "opencode", "codebuddy", "antigravity", "dsh", "acp"
    ] = "codex"
    model: str | None = Field(default=None, max_length=160)
    permission_mode: Literal["default", "acceptEdits", "bypassPermissions", "plan"] = "default"
    network_access: Literal["deny", "common", "full"] = "deny"
    prompt: str = Field(min_length=1, max_length=_MAX_START_PROMPT_CHARS)
    attachments: list[dict[str, Any]] | None = Field(
        default=None, max_length=_MAX_START_ATTACHMENTS
    )
    automation_target: dict[str, Any] | None = Field(
        default=None,
        alias="automationTarget",
    )
    agent_id: str | None = Field(
        default=None,
        alias="agentId",
        max_length=128,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]*$",
    )

    @field_validator("prompt", mode="before")
    @classmethod
    def _normalize_prompt(cls, value: Any) -> str:
        return str(value or "").strip()

    @field_validator("attachments")
    @classmethod
    def _validate_attachments(
        cls, value: list[dict[str, Any]] | None
    ) -> list[dict[str, Any]] | None:
        if value is None:
            return None
        cleaned: list[dict[str, Any]] = []
        for raw_item in value[:_MAX_START_ATTACHMENTS]:
            if not isinstance(raw_item, dict):
                raise ValueError("each attachment must be an object")
            item: dict[str, Any] = {}
            for key in _ALLOWED_START_ATTACHMENT_KEYS:
                if key not in raw_item or raw_item[key] is None:
                    continue
                val = str(raw_item[key]).strip()
                if not val:
                    continue
                if key in {"data_url", "dataUrl"}:
                    lowered = val.lower()
                    if not (
                        lowered.startswith("data:image/jpeg;")
                        or lowered.startswith("data:image/jpg;")
                        or lowered.startswith("data:image/png;")
                        or lowered.startswith("data:image/webp;")
                        or lowered.startswith("data:image/gif;")
                    ):
                        raise ValueError("attachment data_url must be a raster data:image/* URI")
                    if len(val) > _MAX_START_ATTACHMENT_DATA_URL_CHARS:
                        raise ValueError("attachment image exceeds size limit")
                elif len(val) > 2048:
                    raise ValueError(f"attachment field {key!r} exceeds maximum length")
                item[key] = val
            if item:
                cleaned.append(item)
        return cleaned or None

    @field_validator("automation_target")
    @classmethod
    def _validate_automation_target(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("automation_target must be an object")
        kind = str(value.get("kind") or "").strip()
        if kind not in {"browser_tab", "desktop_window"}:
            raise ValueError("automation_target.kind must be 'browser_tab' or 'desktop_window'")
        target_id = str(value.get("id") or "").strip()
        title = str(value.get("title") or "").strip()
        if not target_id or len(target_id) > 512:
            raise ValueError("automation_target.id must be a non-empty string up to 512 chars")
        if not title or len(title) > 512:
            raise ValueError("automation_target.title must be a non-empty string up to 512 chars")
        default_source = "browser_relay" if kind == "browser_tab" else "computer"
        cleaned: dict[str, Any] = {
            "kind": kind,
            "source": default_source,
            "id": target_id,
            "title": title,
        }
        for key in _ALLOWED_AUTOMATION_TARGET_KEYS:
            if key not in value or value[key] is None:
                continue
            val = str(value[key]).strip()
            if not val:
                continue
            if len(val) > 2048:
                raise ValueError(f"automation_target.{key} exceeds maximum length")
            if key == "url":
                scheme = urlsplit(val).scheme.lower()
                if scheme and scheme in {"javascript", "data", "vbscript"}:
                    raise ValueError("automation_target.url uses a disallowed scheme")
            cleaned[key] = val
        return cleaned


class TaskResumeExecutionRequest(BaseModel):
    """One explicit operator request to continue a checkpointed objective."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    reason: str | None = None
    request_id: str | None = Field(
        default=None,
        alias="requestId",
        min_length=8,
        max_length=96,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$",
    )

    @field_validator("reason", mode="before")
    @classmethod
    def _normalize_reason(cls, value: Any) -> str | None:
        text = str(value or "").strip()
        return text or None


class _RecoveryTurnConnection:
    """Minimal authenticated owner for a server-resident recovery turn.

    It captures the durable ``turn/started`` coordinate, forwards that first
    event to any real clients already watching the thread, and then marks
    itself closed.  The gateway's detached emitter consequently routes all
    later output and every approval request only to real live clients; this
    synthetic owner can never approve an action.
    """

    def __init__(
        self,
        *,
        gateway: Any,
        thread_id: str,
        actor_id: str | None,
        tenant_id: str | None,
        started: asyncio.Future[dict[str, Any]],
    ) -> None:
        self._gateway = gateway
        self._thread_id = thread_id
        self.actor_id = actor_id
        self.tenant_id = tenant_id
        self.watched_threads: set[str] = set()
        self._started = started
        self._closed = False

    async def notify(self, method: Any, params: dict[str, Any]) -> None:
        method_value = getattr(method, "value", method)
        if self._closed or method_value != "turn/started":
            return
        payload = dict(params)
        if not self._started.done():
            self._started.set_result(payload)

        # The detached emitter targets its live owner exclusively. Mirror the
        # one startup event to already-connected watchers before detaching so
        # the workbench does not miss the turn coordinate.
        can_access = getattr(self._gateway, "_connection_can_access_thread", None)
        targets = [
            conn
            for conn in list(getattr(self._gateway, "_connections", ()))
            if self._thread_id in getattr(conn, "watched_threads", ())
            and not getattr(conn, "_closed", False)
            and (not callable(can_access) or can_access(self._thread_id, conn))
        ]
        if targets:
            await asyncio.gather(
                *(self._notify_safely(conn, method, payload) for conn in targets),
            )
        self._closed = True

    @staticmethod
    async def _notify_safely(target: Any, method: Any, params: dict[str, Any]) -> None:
        with suppress(Exception):
            await target.notify(method, params)

    async def request_approval(self, *_args: Any, **_kwargs: Any) -> Any:
        raise ConnectionError("recovery trigger is not an approval channel")
