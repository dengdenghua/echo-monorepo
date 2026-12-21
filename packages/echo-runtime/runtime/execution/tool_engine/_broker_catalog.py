"""Catalog selection and schema canonicalization helpers for :mod:`host_tool_broker`."""

from __future__ import annotations

import json
import logging
import math
import os
import re
from collections import Counter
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
DEFAULT_DEFERRED_TOOL_THRESHOLD = 48
DEFAULT_DEFERRED_DESC_CHARS = 80_000
DEFAULT_CATALOG_SUMMARY_MAX_CHARS = 2_400

_CORE_TOOL_NAMES = frozenset(
    {
        "read_file",
        "read_file_range",
        "write_file",
        "write_text_file",
        "edit_file",
        "multi_edit_file",
        "run_shell",
        "exec_shell",
        "run_tests",
        "lint_check",
        "search_files",
        "grep_text",
        "glob_files",
        "list_dir",
        "list_cwd",
        "run_code_query",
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
    """Return deferred tool discovery threshold (defaults to 48; 0 disables)."""
    raw = os.environ.get("ECHO_DEFERRED_TOOL_THRESHOLD", "").strip()
    if not raw:
        return DEFAULT_DEFERRED_TOOL_THRESHOLD
    try:
        parsed = int(raw)
    except ValueError:
        return DEFAULT_DEFERRED_TOOL_THRESHOLD
    return parsed if parsed > 0 else 0


def deferred_description_char_budget() -> int:
    """Return serialized tool-catalog char budget triggering tiering (0 disables)."""
    raw = os.environ.get("ECHO_DEFERRED_TOOL_DESC_CHARS", "").strip()
    if not raw:
        return DEFAULT_DEFERRED_DESC_CHARS
    try:
        parsed = int(raw)
    except ValueError:
        return DEFAULT_DEFERRED_DESC_CHARS
    return parsed if parsed > 0 else 0


def _spec_serialized_chars(spec: Mapping[str, Any]) -> int:
    return len(json.dumps(spec, ensure_ascii=False, separators=(",", ":")))


def _namespace_for_tool(name: str, group_counts: Mapping[str, int]) -> str:
    if name.startswith("mcp_"):
        parts = name.split("_", 2)
        if len(parts) >= 2 and parts[1]:
            return f"mcp:{parts[1]}"
    if "__" in name:
        prefix, _rest = name.split("__", 1)
        if prefix:
            return f"plugin:{prefix}"
    if "_" in name:
        prefix = name.split("_", 1)[0]
        if prefix and group_counts.get(prefix, 0) >= 2:
            return prefix
    return "other"


def build_deferred_catalog_summary(
    deferred_map: Mapping[str, Mapping[str, Any]],
    *,
    max_chars: int = DEFAULT_CATALOG_SUMMARY_MAX_CHARS,
) -> str:
    """Render a compact namespace-grouped index of deferred tools within ``max_chars``."""
    if not deferred_map or max_chars <= 0:
        return ""
    prefix_counts: Counter[str] = Counter()
    for name in deferred_map:
        if not name.startswith("mcp_") and "__" not in name and "_" in name:
            prefix = name.split("_", 1)[0]
            if prefix:
                prefix_counts[prefix] += 1
    grouped: dict[str, list[str]] = {}
    for name in sorted(deferred_map):
        ns = _namespace_for_tool(name, prefix_counts)
        grouped.setdefault(ns, []).append(name)
    ordered_groups = sorted(grouped.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    header = f"Deferred catalog ({len(deferred_map)} tools across {len(ordered_groups)} groups):"
    lines = [header]
    used = len(header)
    for ns, names in ordered_groups:
        samples = ", ".join(names[:4])
        suffix = f", +{len(names) - 4} more" if len(names) > 4 else ""
        line = f"- {ns} ({len(names)}): {samples}{suffix}"
        if used + 1 + len(line) > max_chars:
            remaining = len(ordered_groups) - (len(lines) - 1)
            tail = f"- ... ({remaining} more groups)"
            if used + 1 + len(tail) <= max_chars:
                lines.append(tail)
            break
        lines.append(line)
        used += 1 + len(line)
    return "\n".join(lines)[:max_chars]


def deferred_discovery_tool_spec(
    deferred_map: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Return canonical function spec for on-demand deferred tool discovery."""
    description = (
        "Search and load full JSON schemas for deferred Echo tools not shown in the "
        "initial compact catalog. Pass keyword query or omit query to list deferred tools."
    )
    if deferred_map:
        summary = build_deferred_catalog_summary(deferred_map)
        if summary:
            description = f"{description}\n{summary}"
    return {
        "type": "function",
        "name": DEFERRED_DISCOVERY_TOOL_NAME,
        "description": description,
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
    max_description_chars: int | None = None,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Split advertised specs into upfront core tools and deferred lookup map."""
    if threshold <= 0:
        return list(advertised_specs), {}
    total_chars = sum(_spec_serialized_chars(spec) for spec in advertised_specs)
    char_budget_exceeded = (
        max_description_chars is not None
        and max_description_chars > 0
        and total_chars > max_description_chars
    )
    if len(advertised_specs) <= threshold and not char_budget_exceeded:
        return list(advertised_specs), {}

    upfront_cap = max(1, threshold - 1)
    core_specs = [
        spec for spec in advertised_specs if str(spec.get("name") or "") in _CORE_TOOL_NAMES
    ]
    non_core_specs = [
        spec for spec in advertised_specs if str(spec.get("name") or "") not in _CORE_TOOL_NAMES
    ]
    ordered = core_specs + non_core_specs
    upfront: list[dict[str, Any]] = []
    deferred_list: list[dict[str, Any]] = []
    used_chars = 0
    for spec in ordered:
        name = str(spec.get("name") or "")
        is_core = name in _CORE_TOOL_NAMES
        spec_chars = _spec_serialized_chars(spec)
        can_take = len(upfront) < upfront_cap and (
            is_core
            or max_description_chars is None
            or max_description_chars <= 0
            or not upfront
            or used_chars + spec_chars <= max_description_chars
        )
        if can_take:
            upfront.append(spec)
            used_chars += spec_chars
        else:
            deferred_list.append(spec)
    if not deferred_list:
        return list(advertised_specs), {}
    deferred = {
        str(spec["name"]): dict(spec) for spec in deferred_list if str(spec.get("name") or "")
    }
    return upfront, deferred


_ASCII_TOKEN_RE = re.compile(r"[a-z0-9]+")
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")


def _tokenize_tool_text(text: str) -> list[str]:
    """Tokenize tool names, descriptions, and queries across ASCII and CJK text."""
    lowered = str(text or "").lower()
    tokens: list[str] = _ASCII_TOKEN_RE.findall(lowered)
    for run in _CJK_RUN_RE.findall(lowered):
        tokens.extend(run)
        if len(run) >= 2:
            tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
    return tokens


def _deferred_doc_tokens(name: str, spec: Mapping[str, Any]) -> list[str]:
    desc = str(spec.get("description") or "")
    props = ""
    schema = spec.get("inputSchema")
    if isinstance(schema, Mapping) and isinstance(schema.get("properties"), Mapping):
        props = " ".join(str(k) for k in schema["properties"])
    name_tokens = _tokenize_tool_text(name)
    prop_tokens = _tokenize_tool_text(props)
    desc_tokens = _tokenize_tool_text(desc)
    return (name_tokens * 3) + (prop_tokens * 2) + desc_tokens


def search_deferred_specs(
    deferred_map: Mapping[str, Mapping[str, Any]],
    *,
    query: str = "",
    limit: int = 8,
) -> dict[str, Any]:
    """Return matching deferred tool specs ranked by BM25 relevance then name."""
    bounded_limit = max(1, min(20, int(limit)))
    raw_query = str(query or "").strip().lower()
    query_tokens = list(dict.fromkeys(_tokenize_tool_text(raw_query)))
    sorted_names = sorted(deferred_map)
    if not query_tokens:
        selected = [
            {
                "name": name,
                "description": str(deferred_map[name].get("description") or ""),
                "inputSchema": json.loads(json.dumps(deferred_map[name].get("inputSchema") or {})),
            }
            for name in sorted_names[:bounded_limit]
        ]
        return {
            "deferred_total": len(deferred_map),
            "matched": len(selected),
            "tools": selected,
        }

    docs: list[tuple[str, Mapping[str, Any], Counter[str], int]] = []
    df: Counter[str] = Counter()
    total_len = 0
    for name in sorted_names:
        spec = deferred_map[name]
        tokens = _deferred_doc_tokens(name, spec)
        tf = Counter(tokens)
        docs.append((name, spec, tf, len(tokens)))
        total_len += len(tokens)
        for tok in query_tokens:
            if tok in tf:
                df[tok] += 1

    n_docs = max(1, len(docs))
    avgdl = max(1.0, total_len / n_docs)
    k1 = 1.5
    b = 0.75
    scored: list[tuple[float, str, Mapping[str, Any]]] = []
    for name, spec, tf, dl in docs:
        score = 0.0
        for tok in query_tokens:
            freq = tf.get(tok, 0)
            if freq <= 0:
                continue
            idf = math.log(1.0 + (n_docs - df[tok] + 0.5) / (df[tok] + 0.5))
            denom = freq + k1 * (1.0 - b + b * (dl / avgdl))
            score += idf * ((freq * (k1 + 1.0)) / denom)
        if raw_query == name.lower():
            score += 12.0
        elif raw_query and raw_query in name.lower():
            score += 4.0
        if score > 0.0:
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
    "DEFAULT_DEFERRED_DESC_CHARS",
    "DEFAULT_DEFERRED_TOOL_THRESHOLD",
    "DEFERRED_DISCOVERY_TOOL_NAME",
    "_MAX_SELECTED_PLUGINS",
    "_SAFE_PLUGIN_ID",
    "_canonicalize_schema",
    "_catalog_agent",
    "_load_selected_plugin_actions",
    "_selected_plugin_ids",
    "build_deferred_catalog_summary",
    "deferred_description_char_budget",
    "deferred_discovery_tool_spec",
    "deferred_tool_threshold",
    "partition_tiered_specs",
    "search_deferred_specs",
]
