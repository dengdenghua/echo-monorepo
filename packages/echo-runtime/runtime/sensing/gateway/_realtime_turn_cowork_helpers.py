"""Cowork responder resolution helper split from ``_realtime_turn_lifecycle_helpers.py``."""

from __future__ import annotations

import logging
from typing import Any

_logger = logging.getLogger(__name__)


def _resolve_cowork_responder_agent(
    runtime: Any,
    *,
    intent: Any,
    fallback: Any,
) -> Any:
    """Resolve an explicitly @addressed member from the server-owned roster.

    Existing-thread owner pinning protects ordinary chats from forged client
    metadata.  A cowork @mention is different: ``plan_turn`` already validated
    the id against the durable roster, so that responder may safely override
    the thread's default/leader agent for this turn only.
    """
    context = getattr(intent, "user_context", None)
    if not isinstance(context, dict) or not context.get("cowork_group"):
        return fallback
    plan = context.get("cowork_plan")
    addressed = plan.get("addressed") if isinstance(plan, dict) else None
    responders = context.get("cowork_responders")
    if not isinstance(addressed, list) or not isinstance(responders, list):
        return fallback
    responder_ids = [str(value).strip() for value in responders if str(value or "").strip()]
    addressed_ids = {str(value).strip() for value in addressed if str(value or "").strip()}
    if len(responder_ids) != 1 or responder_ids[0] not in addressed_ids:
        return fallback
    responder_id = responder_ids[0]
    if responder_id.startswith("a2a_"):
        # The host agent supplies infrastructure only; the remote fanout lane
        # resolves the registered endpoint and reports missing roles explicitly.
        context["cowork_active_responder_id"] = responder_id
        return fallback
    registry = getattr(runtime, "_agent_registry", None)
    try:
        if registry is not None and registry.has(responder_id):
            context.setdefault("cowork_active_responder_id", responder_id)
            return registry.get(responder_id)
    except Exception as exc:  # noqa: BLE001 — report a clear routing failure below
        _logger.debug("cowork responder registry lookup failed: %s", exc, exc_info=True)
    fallback_id = str(getattr(fallback, "agent_id", "") or "").strip()
    if fallback is not None and fallback_id == responder_id:
        context.setdefault("cowork_active_responder_id", responder_id)
        return fallback
    raise RuntimeError(f"@addressed cowork agent is unavailable: {responder_id}")
