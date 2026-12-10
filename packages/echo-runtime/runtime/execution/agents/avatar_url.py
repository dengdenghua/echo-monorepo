"""Avatar URL discovery and agent-id path safety helpers.

Pure execution/agents helper shared by both ``sync_catalog`` and
``sensing.gateway._agents_helpers`` so catalog sync does not reach
upward into gateway helpers.
"""

from __future__ import annotations

import re
from typing import Any

_SAFE_AGENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")


def normalize_safe_agent_id(agent_id: str) -> str:
    """Validate and canonicalize *agent_id*, raising ValueError if unsafe."""
    value = str(agent_id or "").strip()
    if not _SAFE_AGENT_ID_RE.fullmatch(value):
        raise ValueError(
            "invalid agent_id: only alphanumeric characters, hyphens, and underscores are allowed"
        )
    from runtime.execution.agents.aliases import canonical_agent_id
    from runtime.execution.agents.loader import default_agents_root

    canonical = canonical_agent_id(value)
    if canonical != value:
        root = default_agents_root()
        # Existing installations may still store their role under the old ID.
        # Prefer the migrated role, but do not strand an unmigrated profile.
        if (root / value / "profile.jsonc").is_file() and not (
            root / canonical / "profile.jsonc"
        ).is_file():
            return value
    return canonical


def avatar_url_for(agent_id: str) -> str | None:
    """Return a URL the UI can ``<img>`` load, or None if no avatar on disk.

    Convention: ``agents/<id>/avatar.{png,webp,jpg,svg}`` · served by
    ``GET /api/agents/{id}/avatar``. Keeping the check cheap (``Path.is_file``,
    no read) so every list-agents response doesn't hit the disk hard. If the
    file appears/disappears at runtime the next list call reflects it.
    """
    from runtime.execution.agents.loader import default_agents_root

    safe_id = normalize_safe_agent_id(agent_id)
    try:
        root = default_agents_root()
    except (OSError, ImportError):
        return None
    agent_dir = root / safe_id
    profile_path = agent_dir / "profile.jsonc"
    profile_data: dict[str, Any] = {}
    if profile_path.is_file():
        try:
            from runtime.platform.process.utils import parse_jsonc

            parsed_profile = parse_jsonc(profile_path.read_text(encoding="utf-8"))
            if isinstance(parsed_profile, dict):
                profile_data = parsed_profile
            if "avatar" in profile_data and (
                profile_data.get("avatar") is None or profile_data.get("avatar") is False
            ):
                return None
        except (OSError, ValueError, TypeError):  # noqa: BLE001 — best-effort profile parse; fall through to file-extension detection
            pass
    for ext in ("png", "webp", "jpg", "jpeg", "svg"):
        path = agent_dir / f"avatar.{ext}"
        if path.is_file():
            return f"/api/agents/{safe_id}/avatar?v={int(path.stat().st_mtime)}"
    return None
