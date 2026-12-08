"""Catalog selection and schema canonicalization helpers for :mod:`host_tool_broker`."""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from types import SimpleNamespace
from typing import Any

from runtime.execution.misc.skill_policy import coerce_skill_names

_logger = logging.getLogger(__name__)

_MAX_SELECTED_PLUGINS = 32
_SAFE_PLUGIN_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/\-]{0,127}\Z")


def _selected_plugin_ids(goal: str, context: Mapping[str, Any]) -> tuple[str, ...]:
    """Return bounded, explicit Echo plugin selections for this turn.

    ``plugin_grants`` is the standard delegated-agent context field. Direct
    turns use the same ``@plugin:...`` / ``plugin://...`` mention parser as
    Cerebrum. Values are identifiers only: neither this function nor the
    loader accepts a caller-supplied filesystem root.
    """

    candidates = coerce_skill_names(context.get("plugin_grants"))
    try:
        from runtime.core.cerebrum.input_mentions import parse_input_mentions

        candidates.extend(parse_input_mentions(goal).plugins)
    except (
        ImportError,
        AttributeError,
        TypeError,
        ValueError,
    ):  # best-effort: explicit grants remain
        pass

    selected: list[str] = []
    seen: set[str] = set()
    for raw in candidates:
        plugin_id = str(raw or "").strip()
        canonical = plugin_id.casefold()
        if (
            not _SAFE_PLUGIN_ID.fullmatch(plugin_id)
            or canonical in seen
            or len(selected) >= _MAX_SELECTED_PLUGINS
        ):
            continue
        seen.add(canonical)
        selected.append(plugin_id)
    return tuple(selected)


def _load_selected_plugin_actions(
    registry: Any,
    *,
    goal: str,
    context: Mapping[str, Any],
    role_skills: tuple[str, ...] = (),
) -> tuple[str, ...]:
    """Load only prompt actions from explicitly selected Codex plugins.

    The shared loader deliberately ignores plugin MCP servers, apps, commands,
    hooks and agents. We additionally verify every returned action against the
    live tenant-filtered registry and its ``plugin://`` provenance before it
    can become an allowlist grant.
    """

    explicit = _selected_plugin_ids(goal, context)
    # Role-owned plugin actions are also explicit bindings. Loading their package
    # must not grant its other actions; only user-selected packages grant siblings.
    bound = tuple(
        dict.fromkeys(
            name.split("__", 1)[0]
            for name in role_skills
            if "__" in name and _SAFE_PLUGIN_ID.fullmatch(name.split("__", 1)[0])
        )
    )
    selected = tuple(dict.fromkeys((*explicit, *bound)))[:_MAX_SELECTED_PLUGINS]
    if not selected:
        return ()
    try:
        from runtime.execution.suckers.codex_plugin_skills import (
            load_codex_plugin_skills,
        )

        report = load_codex_plugin_skills(registry, selected)
    except (ImportError, AttributeError, OSError, TypeError, ValueError) as exc:
        _logger.warning(
            "Selected Codex plugin skills could not be loaded (%s)",
            type(exc).__name__,
        )
        return ()

    actions: list[str] = []
    for load in report.loads:
        if not load.found or load.error:
            continue
        expected_source = f"plugin://{load.plugin_id}/"
        for action in (*load.loaded_actions, *load.already_registered):
            if load.plugin_id not in explicit and action not in role_skills:
                continue
            if action in actions:
                continue
            try:
                skill = registry.get(action)
                enabled = registry.is_enabled(action)
            except (AttributeError, KeyError, TypeError, ValueError):
                continue
            source = str(getattr(skill, "trusted_source", "") or "")
            if enabled and source.startswith(expected_source):
                actions.append(action)
    return tuple(actions)


def _catalog_agent(agent: Any, policy: Any) -> Any:
    """Present an effective policy to the shared tool-spec builder."""

    if policy.allow_all:
        return None
    return SimpleNamespace(
        agent_id=str(getattr(agent, "agent_id", "") or "engine-role"),
        arms=(
            SimpleNamespace(
                arm_id="engine-effective-turn-policy",
                allowed_skills=tuple(policy.allowed),
            ),
        ),
        extra_skills=(),
    )


def _canonicalize_schema(value: Any) -> Any:
    """Recursively sort mapping keys so advertised MCP tool schemas stay stable."""
    if isinstance(value, Mapping):
        return {
            str(key): _canonicalize_schema(value[key])
            for key in sorted(value, key=lambda item: str(item))
        }
    if isinstance(value, list):
        return [_canonicalize_schema(item) for item in value]
    return value


__all__ = [
    "_MAX_SELECTED_PLUGINS",
    "_SAFE_PLUGIN_ID",
    "_canonicalize_schema",
    "_catalog_agent",
    "_load_selected_plugin_actions",
    "_selected_plugin_ids",
]
