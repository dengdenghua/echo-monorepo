"""Auto-title service wiring shared by the thread state router."""

from __future__ import annotations

import logging
from typing import Any

_logger = logging.getLogger("runtime.sensing.gateway.thread_state_router")


def _resolve_title_model(
    model_router: Any,
    thread: dict[str, Any],
    default_model: str,
) -> str:
    """Pick a routed model for auto-title instead of hitting an unrouted default."""
    has_route = getattr(model_router, "has", None)
    if not callable(has_route):
        return default_model
    try:
        if has_route(default_model):
            return default_model
    except Exception:  # noqa: BLE001 — keep optional router checks non-fatal
        return default_model
    raw_meta = thread.get("metadata")
    metadata: dict[str, Any] = raw_meta if isinstance(raw_meta, dict) else {}
    last_model = str(metadata.get("last_model") or "").strip()
    if last_model:
        try:
            if has_route(last_model):
                return last_model
        except Exception:  # noqa: BLE001
            pass
    try:
        from runtime.platform.models.rescue_policy import next_custom_model_fallback

        candidate = next_custom_model_fallback("", set(), require_tool_use=False)
        if candidate and has_route(candidate):
            return candidate
    except Exception:  # noqa: BLE001
        pass
    return default_model


def build_auto_title_service(store: Any, *, model_router: Any = None) -> Any:
    """Wire a session-title service for first-turn automatic titles."""
    if store is None:
        return None
    from runtime.memory.threads.session_title import SessionTitleService

    service = SessionTitleService(store)
    if model_router is None:
        return service
    try:
        from runtime.projectos.llm_hooks import DEFAULT_MODEL as _TITLE_MODEL
        from runtime.sensing.model_router import Message, ModelRequest

        def _llm_title_provider(thread: dict[str, Any]) -> str | None:
            values = thread.get("values") or {}
            messages = values.get("messages") or []
            first_human = next(
                (
                    message
                    for message in messages
                    if isinstance(message, dict)
                    and message.get("type") == "human"
                    and isinstance(message.get("content"), str)
                    and message["content"].strip()
                ),
                None,
            )
            if first_human is None:
                return None
            prompt = (
                "You are a session-title assistant. Write a concise "
                "conversation title (under 60 characters, plain text, "
                "no quotes or punctuation at the end) for a thread that "
                "starts with this user message:\n\n"
                f"{first_human['content'].strip()[:400]}"
            )
            from runtime.sensing.gateway.realtime_execution import (
                is_quota_exhausted_text,
                recent_native_quota_exhausted,
                record_native_quota_exhausted,
            )

            if recent_native_quota_exhausted():
                _logger.debug("skipping llm auto-title: native provider in cooldown")
                return None
            try:
                title_model = _resolve_title_model(model_router, thread, _TITLE_MODEL)
                response = model_router.call(
                    ModelRequest(
                        model=title_model,
                        messages=[Message(role="user", content=prompt)],
                        max_tokens=60,
                        temperature=0.2,
                    )
                )
            except Exception as exc:
                if isinstance(exc, RuntimeError) and (
                    "no LLM model configured" in str(exc)
                    or (
                        exc.__cause__ is not None
                        and "no LLM model configured" in str(exc.__cause__)
                    )
                ):
                    _logger.debug("skipping llm auto-title: no native LLM model configured")
                    return None
                if is_quota_exhausted_text(str(exc)):
                    record_native_quota_exhausted()
                    _logger.debug(
                        "skipping llm auto-title: native provider unavailable (%s)",
                        type(exc).__name__,
                    )
                    return None
                raise
            return response.text or None

        service.register_provider("llm", _llm_title_provider, model=_TITLE_MODEL)
    except Exception as exc:  # noqa: BLE001 — auto-title is best-effort
        _logger.warning("session title provider unavailable: %s", exc)
    return service


__all__ = ["build_auto_title_service"]
