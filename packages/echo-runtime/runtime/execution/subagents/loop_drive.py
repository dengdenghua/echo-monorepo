"""Drive a sub-agent through the MAIN react loop.

The end-state model treats a dispatched sub-agent as its OWN thread running
the same ``stream_react_loop`` machinery as the main conversation — instead of
a bespoke mini-loop. This module is that bridge: it builds a sub-agent
``ParsedIntent``, runs ``stream_react_loop`` on the shared stack, and forwards
the loop's events onto the typed sub-agent event bus + parent emitter so the
workbench independent stream renders it exactly like a first-class thread.

The react loop is synchronous (LLM calls happen inside), so this driver runs
in the caller's worker thread just like the existing ephemeral runner. It is
deliberately additive: callers opt in via ``react_loop_subagent`` in the
sub-agent context, and the legacy mini-loop remains the safe default until the
realtime server is wired to pass its live stack.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from typing import Any

from runtime.core.cerebrum.loop_types import ReActResult
from runtime.core.cerebrum.step_evaluator import build_runtime_step_evaluator
from runtime.execution.agent_loop import stream_unified_agent_loop
from runtime.platform.models import ParsedIntent
from runtime.safety.approval.permission_modes import canonical_permission_mode

# Keep monkeypatchable attribute name ``stream_react_loop`` bound to the
# unified agent loop so legacy test hooks continue to intercept cleanly.
stream_react_loop = stream_unified_agent_loop

try:
    from runtime.safety.approval.approval_gate import (
        ApprovalProvider,
        AutoDenyProvider,
    )
except ImportError:  # pragma: no cover - optional import at runtime
    ApprovalProvider = Any  # type: ignore[misc,assignment]
    AutoDenyProvider = Any  # type: ignore[misc,assignment]

_TERMINAL_KINDS = frozenset(
    {"react_completed", "react_cancelled", "react_error", "react_paused"},
)

# A child with no parent permission context is reviewed automatically
# (Codex-style "approve for me"), never silently pre-approved.
DEFAULT_SUBAGENT_PERMISSION_MODE = "acceptEdits"


def inherited_subagent_permissions(
    parent_metadata: Mapping[str, Any] | None,
) -> tuple[str, bool]:
    """Resolve a react-driven child's ``(permission_mode, auto_approve)``.

    The child runs under its parent turn's permission contract:

    * a full-access parent (``bypassPermissions``, ``approval_policy=never``
      or ``auto_approve``) keeps auto-approve, so work the user already
      authorised at full access is not gated a second time;
    * ``acceptEdits`` / ``default`` / ``plan`` are inherited unchanged; the
      child's gated calls go to the same reviewer the parent uses (the
      automatic reviewer, or the parent's live approver) — once per call;
    * no parent permission context -> ``acceptEdits``.

    Only the parent's server-owned Session metadata is consulted, never the
    dispatch context (which can carry model-authored fields).
    """
    meta = parent_metadata if isinstance(parent_metadata, Mapping) else {}
    raw_mode = meta.get("permission_mode")
    mode = (
        canonical_permission_mode(raw_mode)
        if isinstance(raw_mode, str) and raw_mode.strip()
        else DEFAULT_SUBAGENT_PERMISSION_MODE
    )
    auto_approve = (
        mode == "bypassPermissions"
        or meta.get("auto_approve") is True
        or str(meta.get("approval_policy") or "").strip().lower() == "never"
    )
    return mode, auto_approve


def dispatch_is_restricted(
    context: Mapping[str, Any] | None,
    session_metadata: Mapping[str, Any] | None,
) -> bool:
    """Return True when this dispatch must NOT use the react-drive path.

    Audit F-01: the MAIN react loop does not consume
    ``user_context["tool_allowlist"]`` and does not read the Session's
    ``_locked_write_root``, so the two mini-loop enforcements do not apply
    to react-driven sub-agents:

    * the read-only intersection for judge lanes
      (``tool_allowlist_read_only`` → ``select_tool_specs(read_only=...)``),
    * the write-confinement block for isolated spawns
      (``_locked_write_root`` → ``_ephemeral_write_confine_block``).
    * the durable child→parent ``report`` tool. It is injected dynamically by
      the mini-loop and a successful report terminates that child run; the
      shared ReAct registry cannot safely bind a per-session handler.

    A react-driven judge would therefore receive the full tool surface and
    an isolated spawn would write into the main tree while its envelope
    still claimed ``isolated: true``. Restricted dispatches fall back to
    the mini-loop where both gates are enforced. Fail closed: any marker
    present blocks the react-drive fast path.

    * the durable child→parent ``report`` tool. It is injected dynamically by
      the mini-loop and a successful report terminates that child run; the
      shared ReAct registry cannot safely bind a per-session handler.

    A react-driven judge would therefore receive the full tool surface and
    an isolated spawn would write into the main tree while its envelope
    still claimed ``isolated: true``. Restricted dispatches fall back to
    the mini-loop where both gates are enforced. Fail closed: any marker
    present blocks the react-drive fast path.
    """
    ctx = context or {}
    meta = session_metadata or {}
    return (
        bool(ctx.get("tool_allowlist_read_only"))
        or bool(meta.get("_locked_write_root"))
        or bool(ctx.get("subagent_session_id"))
    )


def build_subagent_intent(
    prompt: str,
    *,
    role_id: str,
    model: str,
    thread_id: str,
    conversation_messages: Iterable[dict[str, Any]] | None = None,
    tool_allowlist: Iterable[str] | None = None,
    metadata: dict[str, Any] | None = None,
    permission_mode: str = DEFAULT_SUBAGENT_PERMISSION_MODE,
    auto_approve: bool = False,
) -> ParsedIntent:
    """Build a sub-agent ``ParsedIntent`` the react loop can drive.

    The prompt is the user turn; the role persona/memory are carried in
    ``conversation_messages`` (the parent already glues role context together
    in ``call.composed_system_prompt``) and the per-role tool allowlist rides
    in ``user_context`` so the executor gates the sub-agent's tool surface.
    ``permission_mode`` / ``auto_approve`` carry the parent's permission
    contract (see :func:`inherited_subagent_permissions`); the default is
    automatic review, not a blanket bypass.
    """
    metadata = dict(metadata or {})
    user_context: dict[str, Any] = {
        "metadata": metadata,
        "mode": "react",
        "model_name": model,
        "workspace_path": str(metadata.get("workspace_path") or ""),
        "thread_id": thread_id,
        "permission_mode": canonical_permission_mode(permission_mode),
        "auto_approve": bool(auto_approve),
        "conversation_messages": list(conversation_messages or []),
    }
    if tool_allowlist:
        user_context["tool_allowlist"] = list(tool_allowlist)
    return ParsedIntent(
        raw=prompt,
        intent_type="task",
        normalized_goal=prompt,
        user_context=user_context,
    )


def _parent_session_metadata() -> Mapping[str, Any]:
    """The dispatching parent's Session metadata (empty when unbound)."""
    try:
        from runtime.platform.process.session import current_session

        metadata = getattr(current_session(), "metadata", None)
    except (ImportError, AttributeError, LookupError):
        return {}
    return metadata if isinstance(metadata, Mapping) else {}


def _react_tool_call(event: dict[str, Any]) -> Any:
    """Wrap a react ``tool_start``/``tool_end`` event as a call-like object
    the ephemeral emit helpers understand (they read ``id`` / ``name``)."""
    return _SimpleToolCall(
        call_id=str(event.get("tool_call_id") or ""),
        name=str(event.get("tool_name") or ""),
    )


class _SimpleToolCall:
    __slots__ = ("id", "name")

    def __init__(self, *, call_id: str, name: str) -> None:
        self.id = call_id
        self.name = name


def _tool_args_preview(event: dict[str, Any]) -> str:
    """Best-effort 200-char preview of a react tool call's arguments.

    Mirrors the mini-loop's ``args_preview`` on the emitter so the parent
    timeline / round tracking sees the same shape. Never raises."""
    try:
        import json as _json

        raw = event.get("input")
        if raw is None:
            raw = event.get("args")
        if raw is None:
            return ""
        if isinstance(raw, str):
            return raw[:200]
        return _json.dumps(raw, ensure_ascii=False)[:200]
    except (TypeError, ValueError):
        return ""


def _tool_path_args(event: dict[str, Any]) -> dict[str, Any]:
    """Emit only the write-target path in ``args`` so the bridge's
    file-touch tracking can list it on the finish card without shipping the
    whole tool input (file content) onto the parent timeline."""
    try:
        raw = event.get("input")
        if raw is None:
            raw = event.get("args")
        path = raw.get("path") if isinstance(raw, dict) else None
        return {"path": path} if isinstance(path, str) and path else {}
    except (AttributeError, TypeError):
        return {}


def run_subagent_react_loop(
    stack: Any,
    *,
    prompt: str,
    role_id: str,
    model: str,
    thread_id: str,
    session_id: str = "",
    emitter: Any = None,
    agent: Any = None,
    max_iterations: int = 30,
    approval_provider: ApprovalProvider | None = None,
    conversation_messages: Iterable[dict[str, Any]] | None = None,
    tool_allowlist: Iterable[str] | None = None,
    metadata: dict[str, Any] | None = None,
    steering_drain: Callable[[], list[str]] | None = None,
    permission_mode: str | None = None,
    auto_approve: bool | None = None,
) -> ReActResult | None:
    """Run ``stream_react_loop`` for a sub-agent, forwarding events to the bus.

    Returns the ``ReActResult`` so callers can read ``final_answer`` /
    ``success``. Events are best-effort mirrors: losing telemetry never breaks
    the run.
    """
    from runtime.execution.suckers._ephemeral_events import (
        _current_subagent_codename,
        _emit_sub_text_delta,
        _emit_sub_tool_event,
        _publish_to_bus,
        _safe_ctx_emit,
    )

    inherited_mode, inherited_auto = inherited_subagent_permissions(_parent_session_metadata())
    intent = build_subagent_intent(
        prompt,
        role_id=role_id,
        model=model,
        thread_id=thread_id,
        conversation_messages=conversation_messages,
        tool_allowlist=tool_allowlist,
        metadata=metadata,
        permission_mode=permission_mode or inherited_mode,
        auto_approve=inherited_auto if auto_approve is None else auto_approve,
    )
    # A child asks whoever its parent asks. Without one (no interactive
    # parent) gated actions are refused, exactly like the main loop.
    provider = approval_provider or AutoDenyProvider()

    gen = stream_react_loop(
        stack,
        intent,
        agent,
        model=model,
        thread_id=thread_id,
        max_iterations=max_iterations,
        approval_provider=provider,
        step_evaluator=build_runtime_step_evaluator(),
        steering_drain=steering_drain,
    )

    result: ReActResult | None = None
    round_no = 0
    failure: str | None = None
    try:
        while True:
            try:
                evt = next(gen)
            except StopIteration as stop:
                result = stop.value
                break
            if not isinstance(evt, dict):
                continue
            kind = evt.get("type")
            if kind == "text_delta":
                delta = evt.get("delta")
                if delta:
                    _emit_sub_text_delta(
                        role_id,
                        round_no + 1,
                        str(delta),
                        session_id=session_id,
                        emitter=emitter,
                    )
            elif kind == "tool_start":
                round_no += 1
                _emit_sub_tool_event(
                    "sub_tool_start",
                    role_id=role_id,
                    tool_call=_react_tool_call(evt),
                    iteration=round_no,
                )
                _safe_ctx_emit(
                    emitter,
                    {
                        "type": "sub_tool_start",
                        "agent_id": role_id,
                        "round": round_no,
                        "skill": str(evt.get("tool_name") or ""),
                        "tool_call_id": str(evt.get("tool_call_id") or ""),
                        "args_preview": _tool_args_preview(evt),
                    },
                )
            elif kind == "tool_end":
                _is_error = str(evt.get("status")) in ("error", "rejected", "failed")
                _emit_sub_tool_event(
                    "sub_tool_end",
                    role_id=role_id,
                    tool_call=_react_tool_call(evt),
                    iteration=round_no,
                    is_error=_is_error,
                    duration_ms=evt.get("duration_ms"),
                )
                _safe_ctx_emit(
                    emitter,
                    {
                        "type": "sub_tool_end",
                        "agent_id": role_id,
                        "round": round_no,
                        "skill": str(evt.get("tool_name") or ""),
                        "tool_call_id": str(evt.get("tool_call_id") or ""),
                        "args": _tool_path_args(evt),
                        "status": "failed" if _is_error else "success",
                        "duration_ms": evt.get("duration_ms"),
                        "output_preview": str(evt.get("output") or "")[:1000],
                    },
                )
            elif kind == "react_error":
                failure = str(evt.get("message") or "react loop error")
                _publish_to_bus(
                    "sub_failed",
                    {
                        "role": role_id,
                        "codename": _current_subagent_codename(),
                        "ok": False,
                        "error": failure,
                    },
                )
            elif kind == "react_cancelled":
                failure = "sub-agent cancelled"
                _publish_to_bus(
                    "sub_failed",
                    {
                        "role": role_id,
                        "codename": _current_subagent_codename(),
                        "ok": False,
                        "error": failure,
                    },
                )
    except Exception as exc:  # noqa: BLE001 - surface as a sub-agent failure
        failure = f"{type(exc).__name__}: {exc}"
        _publish_to_bus(
            "sub_failed",
            {
                "role": role_id,
                "codename": _current_subagent_codename(),
                "ok": False,
                "error": failure,
            },
        )
        return None

    if result is None or not getattr(result, "success", True):
        reason = failure or (getattr(result, "terminated_reason", None) or "incomplete")
        _publish_to_bus(
            "sub_failed",
            {
                "role": role_id,
                "codename": _current_subagent_codename(),
                "ok": False,
                "error": reason,
                "iteration_count": round_no,
            },
        )
        return result

    _publish_to_bus(
        "sub_concluded",
        {
            "role": role_id,
            "codename": _current_subagent_codename(),
            "ok": True,
            "iteration_count": round_no,
        },
    )
    return result


__all__ = [
    "DEFAULT_SUBAGENT_PERMISSION_MODE",
    "build_subagent_intent",
    "inherited_subagent_permissions",
    "run_subagent_react_loop",
]
