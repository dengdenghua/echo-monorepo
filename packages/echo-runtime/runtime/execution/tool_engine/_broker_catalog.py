"""Catalog selection and schema canonicalization helpers for :mod:`host_tool_broker`."""

from __future__ import annotations

import json
import logging
import os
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


DEFERRED_DISCOVERY_TOOL_NAME = "echo_discover_tools"
_CORE_TOOL_NAMES = frozenset(
    {
        "read_file",
        "write_file",
        "edit_file",
        "run_shell",
        "search_files",
        "list_dir",
        "call_agent",
        "web_search",
        "web_fetch",
        "echo_ask_user",
        "echo_status",
        "memory_search",
        "memory_get",
        "task_status",
        "task_update",
    }
)


def deferred_tool_threshold() -> int:
    """Return opt-in deferred tool discovery threshold (0 disables tiering)."""
    raw = os.environ.get("ECHO_DEFERRED_TOOL_THRESHOLD", "").strip()
    if not raw:
        return 0
    try:
        parsed = int(raw)
    except ValueError:
        return 0
    return parsed if parsed > 0 else 0


def deferred_discovery_tool_spec() -> dict[str, Any]:
    """Return canonical function spec for on-demand deferred tool discovery."""
    return {
        "type": "function",
        "name": DEFERRED_DISCOVERY_TOOL_NAME,
        "description": (
            "Search and load full JSON schemas for deferred Echo tools not shown in the "
            "initial compact catalog. Pass keyword query or omit query to list deferred tools."
        ),
        "inputSchema": _canonicalize_schema(
            {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "Optional keyword or tool name fragment to search.",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "Maximum deferred tool schemas to return (1-20).",
                        "default": 8,
                    },
                },
                "additionalProperties": False,
            }
        ),
    }


def partition_tiered_specs(
    advertised_specs: list[dict[str, Any]],
    *,
    threshold: int,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Split advertised specs into upfront core tools and deferred lookup map."""
    if threshold <= 0 or len(advertised_specs) <= threshold:
        return list(advertised_specs), {}
    upfront_cap = max(1, threshold - 1)
    core_specs = [
        spec for spec in advertised_specs if str(spec.get("name") or "") in _CORE_TOOL_NAMES
    ]
    non_core_specs = [
        spec for spec in advertised_specs if str(spec.get("name") or "") not in _CORE_TOOL_NAMES
    ]
    ordered = core_specs + non_core_specs
    upfront = list(ordered[:upfront_cap])
    deferred = {
        str(spec["name"]): dict(spec)
        for spec in ordered[upfront_cap:]
        if str(spec.get("name") or "")
    }
    return upfront, deferred


def search_deferred_specs(
    deferred_map: Mapping[str, Mapping[str, Any]],
    *,
    query: str = "",
    limit: int = 8,
) -> dict[str, Any]:
    """Return matching deferred tool specs ordered by relevance then name."""
    bounded_limit = max(1, min(20, int(limit)))
    tokens = [tok for tok in re.split(r"[\s,/_-]+", str(query or "").strip().lower()) if tok]
    scored: list[tuple[int, str, Mapping[str, Any]]] = []
    for name in sorted(deferred_map):
        spec = deferred_map[name]
        desc = str(spec.get("description") or "")
        props = ""
        schema = spec.get("inputSchema")
        if isinstance(schema, Mapping) and isinstance(schema.get("properties"), Mapping):
            props = " ".join(str(k) for k in schema["properties"])
        haystack = f"{name} {desc} {props}".lower()
        if not tokens:
            scored.append((0, name, spec))
            continue
        score = 0
        for tok in tokens:
            if tok == name.lower():
                score += 10
            elif tok in name.lower():
                score += 5
            elif tok in props.lower():
                score += 3
            elif tok in haystack:
                score += 1
        if score > 0:
            scored.append((-score, name, spec))
    scored.sort(key=lambda item: (item[0], item[1]))
    selected = [
        {
            "name": name,
            "description": str(spec.get("description") or ""),
            "inputSchema": json.loads(json.dumps(spec.get("inputSchema") or {})),
        }
        for _, name, spec in scored[:bounded_limit]
    ]
    return {
        "deferred_total": len(deferred_map),
        "matched": len(selected),
        "tools": selected,
    }


__all__ = [
    "DEFERRED_DISCOVERY_TOOL_NAME",
    "_MAX_SELECTED_PLUGINS",
    "_SAFE_PLUGIN_ID",
    "_canonicalize_schema",
    "_catalog_agent",
    "_load_selected_plugin_actions",
    "_selected_plugin_ids",
    "deferred_discovery_tool_spec",
    "deferred_tool_threshold",
    "partition_tiered_specs",
    "search_deferred_specs",
]
