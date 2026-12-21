"""Engine-neutral outbound governance pipeline for all execution backends.

Applies shared safety sanitization and bounded telemetry to normalized events
from every engine (`echo`, `codex`, `opencode`, `codebuddy`, `antigravity`,
`dsh`, `acp`) without pulling in ReAct-specific loop logic.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Protocol

_logger = logging.getLogger(__name__)

_SECRET_CATEGORIES = frozenset({"api_key", "aws_secret", "private_key", "jwt"})
_TEXT_EVENT_FIELDS: dict[str, tuple[str, ...]] = {
    "tool_end": ("output_preview",),
    "text_delta": ("delta",),
    "commentary_delta": ("delta",),
    "react_completed": ("final_answer", "answer", "output"),
}
_CONTROL_TAG_LINE_RE = re.compile(
    r"^\s*(?:"
    r"<[|｜][^<>\n]{0,24}DSML[^<>\n]*>|"
    r"</?[|｜]DSML[^<>\n]*>|"
    r"</?(?:tool_call|tool_calls|function_call|function_calls|invoke|parameter)\b[^>]*>"
    r")\s*$",
    re.IGNORECASE,
)
_DSML_CONTAINER_BLOCK_RE = re.compile(
    r"<[|｜][^<>\n]{0,16}DSML[^<>\n]{0,16}(function_calls|tool_calls|calls)\b[^>]*>"
    r"[\s\S]*?(?:</[|｜][^<>\n]{0,16}DSML[^<>\n]{0,16}\1\s*>|$)",
    re.IGNORECASE,
)
_DSML_INVOKE_BLOCK_RE = re.compile(
    r"<[|｜][^<>\n]{0,16}DSML[^<>\n]{0,16}invoke\b[^>]*>"
    r"[\s\S]*?(?:</[|｜][^<>\n]{0,16}DSML[^<>\n]{0,16}invoke\s*>|$)",
    re.IGNORECASE,
)
_DSML_ORPHAN_TAG_RE = re.compile(
    r"</?[|｜][^<>\n]{0,16}DSML[^<>\n]*>",
    re.IGNORECASE,
)
_INLINE_TOOL_XML_BLOCK_RE = re.compile(
    r"<(tool_call|function_calls)\b[^>]*>[\s\S]*?</\1>",
    re.IGNORECASE,
)

_TELEMETRY_TTL_S = 300.0
_TELEMETRY_MAX_ENTRIES = 512


@dataclass(frozen=True, slots=True)
class TurnGovernanceContext:
    """Scoped execution metadata supplied to each governance middleware."""

    engine: str
    model: str = ""
    tenant_id: str = "local"
    actor_id: str = "local"
    thread_id: str = ""
    profile: str = "standard"


class GovernanceMiddleware(Protocol):
    """Process a normalized outbound engine event non-destructively."""

    name: str

    def process(self, event: dict[str, Any], ctx: TurnGovernanceContext) -> dict[str, Any]: ...


def _append_finding(event: dict[str, Any], finding: str) -> dict[str, Any]:
    existing = event.get("governance_findings")
    findings = list(existing) if isinstance(existing, list) else []
    if finding not in findings:
        findings.append(finding)
    return {**event, "governance_findings": findings}


class SecretRedactionMiddleware:
    """Scrub high-precision credential leaks across outbound engine events."""

    name = "secret_redaction"

    def __init__(self) -> None:
        self._redactor: Any = None
        self._lock = threading.Lock()

    def _get_redactor(self) -> Any:
        if self._redactor is None:
            with self._lock:
                if self._redactor is None:
                    from runtime.platform.observability.redactor import Redactor

                    self._redactor = Redactor(enabled_categories=_SECRET_CATEGORIES)
        return self._redactor

    def process(self, event: dict[str, Any], ctx: TurnGovernanceContext) -> dict[str, Any]:
        del ctx
        fields = _TEXT_EVENT_FIELDS.get(str(event.get("type") or ""))
        if not fields:
            return event
        redactor = self._get_redactor()
        updated: dict[str, Any] | None = None
        redacted = False
        for key in fields:
            val = event.get(key)
            if not isinstance(val, str) or not val:
                continue
            cleaned = redactor.redact(val)
            if cleaned != val:
                if updated is None:
                    updated = dict(event)
                updated[key] = cleaned
                redacted = True
        if not redacted or updated is None:
            return event
        return _append_finding(updated, "secret_redacted")


def _strip_control_tags_outside_fences(text: str) -> str:
    """Strip unexecuted DSML / XML tool markup outside Markdown code fences."""
    fence = ""
    segments: list[tuple[bool, list[str]]] = []
    current_lines: list[str] = []
    current_fenced = False

    def flush() -> None:
        nonlocal current_lines
        if current_lines:
            segments.append((current_fenced, current_lines))
            current_lines = []

    for line in text.splitlines(keepends=True):
        marker = re.match(r"^\s*(`{3,}|~{3,})", line)
        if marker:
            token = marker.group(1)
            if not fence:
                flush()
                fence = token
                current_fenced = True
                current_lines.append(line)
                continue
            if token[0] == fence[0] and len(token) >= len(fence):
                current_lines.append(line)
                flush()
                fence = ""
                current_fenced = False
                continue
        current_lines.append(line)
    flush()

    rebuilt: list[str] = []
    for is_fenced, lines in segments:
        chunk = "".join(lines)
        if is_fenced:
            rebuilt.append(chunk)
            continue
        had_trailing_nl = chunk.endswith("\n")
        cleaned = _DSML_CONTAINER_BLOCK_RE.sub("", chunk)
        cleaned = _DSML_INVOKE_BLOCK_RE.sub("", cleaned)
        cleaned = _DSML_ORPHAN_TAG_RE.sub("", cleaned)
        cleaned = _INLINE_TOOL_XML_BLOCK_RE.sub("", cleaned)
        kept = [
            ln for ln in cleaned.splitlines(keepends=True) if not _CONTROL_TAG_LINE_RE.match(ln)
        ]
        text_out = "".join(kept)
        if had_trailing_nl and text_out and not text_out.endswith("\n"):
            text_out += "\n"
        rebuilt.append(text_out)
    return "".join(rebuilt).strip()


def strip_control_tags_outside_fences(text: str) -> str:
    """Public alias for :func:`_strip_control_tags_outside_fences`."""
    return _strip_control_tags_outside_fences(text)


class ControlTagSanitizerMiddleware:
    """Strip leaked unexecuted DSML/tool-call markup from completed answers."""

    name = "control_tag_sanitizer"

    def process(self, event: dict[str, Any], ctx: TurnGovernanceContext) -> dict[str, Any]:
        del ctx
        if event.get("type") != "react_completed":
            return event
        updated: dict[str, Any] | None = None
        sanitized = False
        for key in ("final_answer", "answer", "output"):
            val = event.get(key)
            if not isinstance(val, str) or not val:
                continue
            cleaned = _strip_control_tags_outside_fences(val)
            if cleaned != val.strip():
                if updated is None:
                    updated = dict(event)
                updated[key] = cleaned
                sanitized = True
        if not sanitized or updated is None:
            return event
        return _append_finding(updated, "control_tag_sanitized")


class TurnTelemetryMiddleware:
    """Bounded per-principal, per-engine governance telemetry ledger."""

    name = "turn_telemetry"

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._metrics: OrderedDict[tuple[str, str, str], dict[str, Any]] = OrderedDict()

    def reset(self) -> None:
        with self._lock:
            self._metrics.clear()

    def snapshot(self, scope: Any, engine: str) -> dict[str, Any]:
        tenant = str(getattr(scope, "tenant_id", None) or "local")
        actor = str(getattr(scope, "actor_id", None) or "local")
        now = time.monotonic()
        with self._lock:
            record = self._metrics.get((tenant, actor, engine))
            if not record or record["expires"] <= now:
                return {
                    "turns_completed": 0,
                    "turns_failed": 0,
                    "tool_calls": 0,
                    "tool_failures": 0,
                    "secret_redactions": 0,
                    "control_tag_sanitizations": 0,
                    "last_model": None,
                    "updated_at": None,
                }
            return {k: v for k, v in record.items() if k != "expires"}

    def process(self, event: dict[str, Any], ctx: TurnGovernanceContext) -> dict[str, Any]:
        key = (ctx.tenant_id or "local", ctx.actor_id or "local", ctx.engine)
        ev_type = str(event.get("type") or "")
        findings = event.get("governance_findings")
        has_findings = isinstance(findings, list) and bool(findings)
        is_relevant = ev_type in {"react_completed", "tool_end"} or has_findings
        if not is_relevant:
            return event

        now_mono = time.monotonic()
        now_wall = time.time()
        with self._lock:
            rec = self._metrics.get(key)
            if not rec or rec["expires"] <= now_mono:
                rec = {
                    "turns_completed": 0,
                    "turns_failed": 0,
                    "tool_calls": 0,
                    "tool_failures": 0,
                    "secret_redactions": 0,
                    "control_tag_sanitizations": 0,
                    "last_model": None,
                    "updated_at": now_wall,
                    "expires": now_mono + _TELEMETRY_TTL_S,
                }
            if ev_type == "react_completed":
                rec["turns_completed"] += 1
                if event.get("success") is False:
                    rec["turns_failed"] += 1
            elif ev_type == "tool_end":
                rec["tool_calls"] += 1
                success = (
                    event.get("success") is True
                    if "success" in event
                    else event.get("status") == "success"
                )
                if event.get("status") not in {"cancelled", "rejected"} and not success:
                    rec["tool_failures"] += 1
            if has_findings:
                if "secret_redacted" in findings:
                    rec["secret_redactions"] += 1
                if "control_tag_sanitized" in findings:
                    rec["control_tag_sanitizations"] += 1
            if ctx.model:
                rec["last_model"] = ctx.model[:160]
            rec["updated_at"] = now_wall
            rec["expires"] = now_mono + _TELEMETRY_TTL_S
            self._metrics[key] = rec
            self._metrics.move_to_end(key)
            while len(self._metrics) > _TELEMETRY_MAX_ENTRIES:
                self._metrics.popitem(last=False)
        return event


class TurnGovernancePipeline:
    """Ordered, fail-open chain of outbound engine governance middlewares."""

    def __init__(self, middlewares: list[GovernanceMiddleware] | None = None) -> None:
        self._lock = threading.Lock()
        self._middlewares: list[GovernanceMiddleware] = list(middlewares or [])

    def add(self, middleware: GovernanceMiddleware, *, index: int | None = None) -> None:
        with self._lock:
            self._middlewares = [m for m in self._middlewares if m.name != middleware.name]
            if index is None:
                self._middlewares.append(middleware)
            else:
                self._middlewares.insert(index, middleware)

    def remove(self, name: str) -> bool:
        with self._lock:
            before = len(self._middlewares)
            self._middlewares = [m for m in self._middlewares if m.name != name]
            return len(self._middlewares) < before

    @property
    def middleware_names(self) -> tuple[str, ...]:
        with self._lock:
            return tuple(m.name for m in self._middlewares)

    def process(self, event: dict[str, Any], ctx: TurnGovernanceContext) -> dict[str, Any]:
        if os.environ.get("ECHO_TURN_GOVERNANCE", "1").strip() == "0":
            return event
        with self._lock:
            chain = list(self._middlewares)
        current = event
        for mw in chain:
            try:
                next_event = mw.process(current, ctx)
                if isinstance(next_event, dict):
                    current = next_event
            except Exception:  # noqa: BLE001 — governance middleware must fail open
                _logger.debug("turn governance middleware %s failed", mw.name, exc_info=True)
        return current


_DEFAULT_TELEMETRY = TurnTelemetryMiddleware()
_DEFAULT_PIPELINE = TurnGovernancePipeline(
    [
        SecretRedactionMiddleware(),
        ControlTagSanitizerMiddleware(),
        _DEFAULT_TELEMETRY,
    ]
)


def default_turn_governance_pipeline() -> TurnGovernancePipeline:
    return _DEFAULT_PIPELINE


def register_turn_middleware(middleware: GovernanceMiddleware, *, index: int | None = None) -> None:
    _DEFAULT_PIPELINE.add(middleware, index=index)


def engine_governance_snapshot(scope: Any, engine: str) -> dict[str, Any]:
    return _DEFAULT_TELEMETRY.snapshot(scope, engine)


def reset_turn_governance_metrics() -> None:
    _DEFAULT_TELEMETRY.reset()


__all__ = [
    "TurnGovernanceContext",
    "GovernanceMiddleware",
    "SecretRedactionMiddleware",
    "ControlTagSanitizerMiddleware",
    "TurnTelemetryMiddleware",
    "TurnGovernancePipeline",
    "default_turn_governance_pipeline",
    "register_turn_middleware",
    "engine_governance_snapshot",
    "reset_turn_governance_metrics",
    "strip_control_tags_outside_fences",
]
