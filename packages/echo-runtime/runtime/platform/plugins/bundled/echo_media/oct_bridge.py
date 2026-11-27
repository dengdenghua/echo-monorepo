"""Read-only bridge between ``echo_media`` and the user's linked OCT (Echo) account."""

from __future__ import annotations

import os
from typing import Any

DEFAULT_OCT_BASE_URL = "https://api.echo-age.com"


def normalize_v1_url(base_url: str) -> str:
    """Ensure OpenAI-compatible gateway URLs carry the ``/v1`` prefix."""

    cleaned = str(base_url or "").strip().rstrip("/")
    if not cleaned:
        return f"{DEFAULT_OCT_BASE_URL}/v1"
    if cleaned.endswith(("/v1", "/v3")):
        return cleaned
    return f"{cleaned}/v1"


def resolve_oct_base_url() -> str:
    """Resolve the OCT media gateway base URL from server/default config only."""

    candidate = os.environ.get("ECHO_OCT_BASE_URL", "").strip() or DEFAULT_OCT_BASE_URL
    return normalize_v1_url(candidate)


def _candidate_actors(explicit_actor: str | None = None) -> list[str]:
    candidates: list[str] = []
    if explicit_actor and explicit_actor.strip():
        candidates.append(explicit_actor.strip())
    try:
        from runtime.platform.process.session import current_session

        session = current_session()
        if session is not None and session.actor:
            candidates.append(str(session.actor).strip())
    except (
        ImportError,
        AttributeError,
        RuntimeError,
    ):  # expected: no active process session context
        pass
    try:
        from runtime.sensing.model_router.actor_context import current_actor

        actor = current_actor.get()
        if actor:
            candidates.append(str(actor).strip())
    except (ImportError, LookupError, RuntimeError):  # expected: no active actor contextvar
        pass
    return list(dict.fromkeys(c for c in candidates if c))


def _resolve_link(actor_id: str | None = None) -> tuple[str, Any, Any] | None:
    try:
        from runtime.adapters.integrations.oct.links import OctLinkStore

        store = OctLinkStore()
    except (ImportError, OSError, RuntimeError):
        return None

    for actor in _candidate_actors(actor_id):
        link = store.get(actor)
        if link is not None:
            return actor, link, store

    try:
        actor_ids = store.all_actor_ids()
    except (OSError, RuntimeError):
        return None
    if len(actor_ids) == 1:
        sole = actor_ids[0]
        link = store.get(sole)
        if link is not None:
            return sole, link, store
    return None


def extract_surplus_credits(snapshot: dict[str, Any] | None) -> float | None:
    """Extract numeric surplus credits from an OCT ``credits_snapshot`` payload."""

    if not isinstance(snapshot, dict):
        return None
    for key in ("surplusCredits", "credits"):
        val = snapshot.get(key)
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            return float(val)
    paid = snapshot.get("paidCredits")
    gift = snapshot.get("giftCredits")
    if isinstance(paid, (int, float)) or isinstance(gift, (int, float)):
        return float(paid or 0) + float(gift or 0)
    return None


def public_oct_status(actor_id: str | None = None) -> dict[str, Any]:
    """Return UI-safe OCT account & credits metadata without any JWT."""

    resolved = _resolve_link(actor_id)
    if resolved is None:
        return {
            "linked": False,
            "email": None,
            "token_invalid": False,
            "surplus_credits": None,
        }
    _actor, link, _store = resolved
    return {
        "linked": True,
        "email": getattr(link, "email", None),
        "token_invalid": bool(getattr(link, "token_invalid", False)),
        "surplus_credits": extract_surplus_credits(getattr(link, "credits_snapshot", None)),
    }


def oct_gateway_credentials(
    *,
    actor_id: str | None = None,
) -> dict[str, Any] | None:
    """Resolve active server-side OCT credentials (never sent to the frontend)."""

    resolved = _resolve_link(actor_id)
    if resolved is None:
        return None
    actor, link, store = resolved
    token = str(getattr(link, "oct_token", "") or "").strip()
    if not token or getattr(link, "token_invalid", False):
        return None
    return {
        "base_url": resolve_oct_base_url(),
        "api_key": token,
        "actor": actor,
        "store": store,
    }
