"""@-mention autocomplete builder for the meta router.

Extracted from ``meta_router.py`` in the god-file split campaign. The
handler body was large enough that it was the single biggest chunk of the
closure factory; moving it here keeps ``meta_router.py`` under the
1000-line gate.
"""

from __future__ import annotations

from contextlib import suppress
from typing import Any

from runtime.sensing.gateway._meta_skill_metadata import _resolve_thread_active_agents


def _load_mention_history_boost(actor: str) -> dict[tuple[str, str], int]:
    """Best-effort lookup of cross-thread @-mention usage counts for ``actor``."""
    history_boost: dict[tuple[str, str], int] = {}
    if not actor:
        return history_boost
    try:
        from runtime.memory.users.mention_history import get_mention_history_store

        store = get_mention_history_store()
        for stat in store.top_for_actor(actor, limit=50):
            history_boost[(stat.type, stat.identifier)] = stat.count
    except (ImportError, AttributeError, OSError):
        history_boost = {}
    return history_boost


def _append_agent_mentions(
    items: list[dict[str, Any]],
    *,
    registry: Any,
    thread_id: str,
    max_items: int,
    matches_fn: Any,
) -> None:
    try:
        agents_iter = list(registry.iter_agents()) if hasattr(registry, "iter_agents") else []
    except (AttributeError, TypeError):
        agents_iter = []
    active_agent_ids: set[str] = set()
    if thread_id:
        with suppress(Exception):
            active_agent_ids = _resolve_thread_active_agents(thread_id, registry)
    ranked: list[tuple[bool, dict[str, Any]]] = []
    for agent in agents_iter:
        agent_id = str(getattr(agent, "id", "") or getattr(agent, "name", ""))
        if not agent_id:
            continue
        display = str(getattr(agent, "display_name", "") or agent_id)
        desc = str(getattr(agent, "description", "") or "")
        if not (matches_fn(agent_id) or matches_fn(display) or matches_fn(desc)):
            continue
        ranked.append(
            (
                agent_id in active_agent_ids,
                {
                    "type": "agent",
                    "label": display,
                    "value": f"@agent:{agent_id}",
                    "description": desc[:120],
                    "icon": "agent",
                },
            )
        )
    ranked.sort(key=lambda pair: (not pair[0], pair[1]["label"].lower()))
    for _is_active, payload in ranked:
        items.append(payload)
        if len(items) >= max_items:
            break


def _append_plugin_and_skill_mentions(
    items: list[dict[str, Any]],
    *,
    registry: Any,
    category_filter: str,
    type_prefix: str,
    max_items: int,
    matches_fn: Any,
) -> None:
    if (
        (category_filter in {"all", "plugin"})
        and (not type_prefix or type_prefix == "plugin")
        and len(items) < max_items
    ):
        try:
            plugin_router_module = __import__(
                "runtime.sensing.gateway.plugins_router",
                fromlist=["_LATEST_PLUGINS"],
            )
            plugins_list = getattr(plugin_router_module, "_LATEST_PLUGINS", []) or []
        except (ImportError, AttributeError):
            plugins_list = []
        for plugin in plugins_list:
            pid = str(plugin.get("id") or plugin.get("name") or "")
            if not pid:
                continue
            name = str(plugin.get("name") or pid)
            desc = str(plugin.get("description") or "")
            if not (matches_fn(pid) or matches_fn(name) or matches_fn(desc)):
                continue
            items.append(
                {
                    "type": "plugin",
                    "label": name,
                    "value": f"@plugin:{pid}",
                    "description": desc[:120],
                    "icon": "plugin",
                }
            )
            if len(items) >= max_items:
                break

    if (
        (category_filter in {"all", "skill"})
        and (not type_prefix or type_prefix == "skill")
        and len(items) < max_items
    ):
        try:
            skill_iter = list(registry.iter_skills()) if hasattr(registry, "iter_skills") else []
        except (AttributeError, TypeError):
            skill_iter = []
        for skill in skill_iter:
            sname = str(getattr(skill, "name", "") or "")
            if not sname:
                continue
            sdesc = str(getattr(skill, "description", "") or "")
            if not (matches_fn(sname) or matches_fn(sdesc)):
                continue
            items.append(
                {
                    "type": "skill",
                    "label": sname,
                    "value": f"@skill:{sname}",
                    "description": sdesc[:120],
                    "icon": "skill",
                }
            )
            if len(items) >= max_items:
                break


def _append_pack_mentions(
    items: list[dict[str, Any]],
    *,
    max_items: int,
    matches_fn: Any,
) -> None:
    try:
        from runtime.execution.suckers.delegation_skills import _DYNAMIC_SKILL_PACKS

        pack_dict = _DYNAMIC_SKILL_PACKS
    except (ImportError, AttributeError):
        pack_dict = {}
    for pack_name, pack_skills in pack_dict.items():
        pdesc = f"Bundled skills: {', '.join(pack_skills[:6])}" + (
            "..." if len(pack_skills) > 6 else ""
        )
        if not (matches_fn(pack_name) or matches_fn(pdesc)):
            continue
        items.append(
            {
                "type": "pack",
                "label": pack_name,
                "value": f"@pack:{pack_name}",
                "description": pdesc[:120],
                "icon": "pack",
            }
        )
        if len(items) >= max_items:
            break


def _build_mentions_autocomplete(
    *,
    registry: Any,
    q: str,
    workspace: str,
    thread_id: str,
    actor: str,
    scope: str,
    limit: int,
) -> dict[str, Any]:
    """Autocomplete suggestions for @-mentions in chat input."""
    del workspace
    max_items = max(1, min(100, int(limit or 20)))
    query = (q or "").strip().lower()
    category_filter = (scope or "all").strip().lower()
    if query.startswith("@"):
        query = query[1:]

    type_prefix = ""
    if ":" in query:
        type_prefix, _, query = query.partition(":")

    history_boost = _load_mention_history_boost(actor)
    items: list[dict[str, Any]] = []

    def _matches(haystack: str) -> bool:
        return True if not query else query in (haystack or "").lower()

    if (category_filter in {"all", "agent"}) and (not type_prefix or type_prefix == "agent"):
        _append_agent_mentions(
            items,
            registry=registry,
            thread_id=thread_id,
            max_items=max_items,
            matches_fn=_matches,
        )

    _append_plugin_and_skill_mentions(
        items,
        registry=registry,
        category_filter=category_filter,
        type_prefix=type_prefix,
        max_items=max_items,
        matches_fn=_matches,
    )

    if (
        (category_filter in {"all", "pack"})
        and (not type_prefix or type_prefix == "pack")
        and len(items) < max_items
    ):
        _append_pack_mentions(items, max_items=max_items, matches_fn=_matches)

    if history_boost:
        items.sort(
            key=lambda item: (
                0
                if (str(item.get("type", "")), str(item.get("value", "")).split(":", 1)[-1])
                in history_boost
                else 1,
                -history_boost.get(
                    (str(item.get("type", "")), str(item.get("value", "")).split(":", 1)[-1]),
                    0,
                ),
            )
        )

    return {"items": items[:max_items], "count": len(items[:max_items])}
