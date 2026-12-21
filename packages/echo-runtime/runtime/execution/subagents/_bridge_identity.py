"""Sub-agent identity helpers: codename, avatar, tile identity, cheap-model resolution.

Extracted from ``bridge.py`` as part of a structural refactor. These are
pure functions / constants with no dependency on bridge module-level state,
so they are safe to import eagerly.
"""

from __future__ import annotations

import logging
import os
import random
import re
import uuid
from collections.abc import Mapping
from typing import Any

# The bridge's logger: identity lookups moved here from ``bridge.py``.
_log = logging.getLogger("runtime.execution.subagents")

# Cheap-subagent model resolution: operators override via the
# ``ECHO_SUBAGENT_CHEAP_MODEL`` env var or the ``subagent_cheap_model``
# service-provider key; otherwise ``_resolve_cheap_custom_model`` picks a
# self-configured OpenAI-compatible model from ``custom_models.json``. When
# nothing resolves we return None (see ``_resolve_cheap_subagent_model``)
# and the ephemeral runner falls back to the planner/main model — the one
# model we know is configured and working. There is deliberately NO
# hard-coded last resort: a model id the operator never declared would just
# 404 (or land on a fallback endpoint that 404s it), so it is never worth
# inventing one here.


# ── Sub-agent visualisation: codename + avatar ────────────────
#
# Every spawned sub-agent gets a friendly codename ("Spark / Nova /
# Quark / Atlas / ...") and a role-specific emoji avatar. Both flow
# out as ``subagent_spawned`` lifecycle events so the frontend
# Workbench panel can show a card the moment the agent starts —
# instead of waiting for its first tool call to leak the role string
# through ``sub_tool_*`` events.

_CODENAME_POOL: tuple[str, ...] = (
    "Spark",
    "Nova",
    "Quark",
    "Atlas",
    "Echo",
    "Lyra",
    "Vega",
    "Pixel",
    "Halo",
    "Comet",
    "Drift",
    "Ember",
    "Flux",
    "Glow",
    "Helios",
    "Iris",
    "Juno",
    "Kite",
    "Lumen",
    "Maple",
    "Nimbus",
    "Orbit",
    "Prism",
    "Quest",
    "Rune",
    "Sable",
    "Tide",
    "Umbra",
    "Volt",
    "Whisk",
    "Xeno",
    "Yarrow",
    "Zenith",
    "Aurora",
    "Blaze",
    "Cinder",
    "Dune",
    "Frost",
)

# Role → emoji avatar. Falls back to 🐙 (echo mascot) for unknown
# roles. Kept short so the UI doesn't have to ship an icon library
# just for sub-agent tiles.
_ROLE_AVATAR: dict[str, str] = {
    "researcher": "🔍",
    "research": "🔍",
    "explorer": "🧭",
    "fact_checker": "✅",
    "fact-checker": "✅",
    "critic": "🛡️",
    "reviewer": "🛡️",
    "security": "🛡️",
    "security-review": "🛡️",
    "performance": "⚡",
    "style": "🎨",
    "synthesizer": "✍️",
    "writer": "✍️",
    "architect": "🏗️",
    "designer": "📐",
    "implementer": "🔧",
    "coder": "🔧",
    "reproducer": "🐛",
    "hypothesizer": "💡",
    "verifier": "🧪",
    "debugger": "🐛",
    "planner": "📋",
    "evaluator": "⚖️",
    "generator": "✨",
}
# Unknown roles get no glyph: clients draw a neutral monogram (ECHO brand:
# emoji are never icons, and the octopus mascot is retired). Still a string.
_DEFAULT_AVATAR = ""


def _codename_for_role(role: str) -> str:
    """Pick a stable-but-friendly codename for a sub-agent.

    Random within the pool so callers can't accidentally rely on a
    specific name; UI uses the codename only as a display label, not
    an identifier. Counter suffix prevents collisions inside one
    parent turn.
    """
    name = random.choice(_CODENAME_POOL)
    suffix = uuid.uuid4().hex[:3]
    return f"{name}-{suffix}"


def _avatar_for_role(role: str) -> str:
    if not isinstance(role, str):
        return _DEFAULT_AVATAR
    key = role.strip().lower()
    return _ROLE_AVATAR.get(key, _DEFAULT_AVATAR)


# URL markers for single-model "Agent Plan" style endpoints. Cheap-routed
# subagents must never be pointed at these (see _is_agent_plan_endpoint).
_AGENT_PLAN_URL_MARKERS: tuple[str, ...] = (
    "/plan/",
    "/api/plan",
    "agent-plan",
)


def _is_agent_plan_endpoint(base_url: str) -> bool:
    """True when ``base_url`` is a single-model "Agent Plan" style endpoint.

    Volcengine's Agent Plan (``ark.cn-beijing.volces.com/api/plan/v3``)
    answers HTTP 404 for any model id outside its allowlist (kimi-k3 /
    ark-code-latest / ...). Routing an arbitrary cheap model id such as
    ``glm-4-flash`` there fails every call, so the cheap-model picker must
    never select these.
    """
    url = (base_url or "").strip().lower()
    return any(marker in url for marker in _AGENT_PLAN_URL_MARKERS)


def _resolve_cheap_custom_model() -> str | None:
    """Pick a cheap-routable model id from ``custom_models.json``, or None.

    Only entries the operator tagged ``tier: "economy"`` (the cost tier of a
    ``performance`` / ``balanced`` / ``economy`` scale; legacy ``"cheap"`` is
    accepted too) are candidates — we never guess cheapness from a model id,
    since a name marker (``flash``/``mini``/…) or alphabetical order says
    nothing about price and can route cheap work onto the most expensive
    model. A candidate must also be OpenAI-compatible (provider ``openai`` /
    empty), declare a ``base_url``, and NOT be a single-model Agent-Plan
    endpoint — those 404 for any model id outside their allowlist. The pick
    is deterministic (model ids sorted) so operators and tests get a stable
    choice. Returns ``None`` when no entry is tagged economy; callers then
    leave ``model_name`` unset so the ephemeral runner falls back to the
    planner/main model (the one guaranteed to be configured).
    """
    try:
        from runtime.platform.models.custom_model_flags import read_custom_models

        data = read_custom_models()
    except Exception:  # noqa: BLE001 — best-effort, never break dispatch
        return None
    if not isinstance(data, dict):
        return None
    candidates: list[str] = []
    for entry in data.values():
        if not isinstance(entry, dict):
            continue
        provider = str(entry.get("provider") or "").lower()
        if provider not in ("openai", ""):
            continue
        base_url = entry.get("base_url")
        if not isinstance(base_url, str) or not base_url.strip():
            continue
        if _is_agent_plan_endpoint(base_url):
            continue
        # Cheapness is an explicit operator declaration, not a heuristic:
        # only entries tagged ``economy`` (the legacy ``cheap`` value is
        # accepted too) are candidates for cheap subagent routing.
        tier = str(entry.get("tier") or "").strip().lower()
        if tier not in ("economy", "cheap"):
            continue
        model_id = str(entry.get("id") or entry.get("name") or "").strip()
        if not model_id:
            raw_models = entry.get("models")
            if isinstance(raw_models, list) and raw_models:
                model_id = str(raw_models[0]).strip()
        if model_id:
            candidates.append(model_id)
    if not candidates:
        return None
    candidates.sort()
    return candidates[0]


ASYMMETRIC_CHEAP_ROLES: frozenset[str] = frozenset(
    {
        "explorer",
        "researcher",
        "research",
        "fact_checker",
        "fact-checker",
        "verifier",
        "style",
        "synthesizer",
        "summarizer",
        "scout",
        "indexer",
    }
)


def should_use_asymmetric_cheap_model(
    agent_id: str,
    *,
    explicit: bool | None = None,
    role: str = "",
    context: Mapping[str, Any] | None = None,
) -> bool:
    """Route read-only exploration/verification roles to a cheaper tier unless opted out."""
    if explicit is True:
        return True
    if explicit is False:
        return False
    env_flag = os.environ.get("ECHO_ASYMMETRIC_SUBAGENT_ROUTING", "1").strip().lower()
    if env_flag in {"0", "false", "off", "no"}:
        return False
    if isinstance(context, Mapping) and (
        context.get("model_name") or context.get("force_main_model")
    ):
        return False
    candidates = [str(agent_id or "").strip().lower(), str(role or "").strip().lower()]
    if isinstance(context, Mapping) and context.get("role"):
        candidates.append(str(context.get("role") or "").strip().lower())
    return any(cand in ASYMMETRIC_CHEAP_ROLES for cand in candidates if cand)


def _resolve_cheap_subagent_model() -> str | None:
    """Resolve the model name used for cheap-routed subagent calls.

    Resolution order:
    1. ``ECHO_SUBAGENT_CHEAP_MODEL`` env var (operator override)
    2. ``subagent_cheap_model`` service-provider config key
    3. ``ECHO_MODEL_VALUE`` env var / ``smart_routing.value`` config key
    4. a ``custom_models.json`` entry the operator explicitly declared
       cheap (``tier: "cheap"``) — the only trustworthy signal, since a
       hard-coded default used to land on a single-model Agent-Plan
       endpoint and 404 every call
    5. ``None`` — the bridge leaves ``model_name`` unset and the ephemeral
       runner falls back to the planner/main model. Deliberately NO hard-
       coded last resort: a model id the operator never configured would
       only 404, while the planner default is the one model we know works.
    """
    env_val = os.environ.get("ECHO_SUBAGENT_CHEAP_MODEL")
    if env_val and env_val.strip():
        return env_val.strip()
    try:
        from runtime.platform.process.service_provider import get_provider

        provider = get_provider()
        cfg_val = provider.get("subagent_cheap_model")
        if isinstance(cfg_val, str) and cfg_val.strip():
            return cfg_val.strip()
        value_env = os.environ.get("ECHO_MODEL_VALUE")
        if value_env and value_env.strip():
            return value_env.strip()
        value_cfg = provider.get("smart_routing.value")
        if isinstance(value_cfg, str) and value_cfg.strip():
            return value_cfg.strip()
    except Exception:  # noqa: BLE001 — config lookup is best-effort
        value_env = os.environ.get("ECHO_MODEL_VALUE")
        if value_env and value_env.strip():
            return value_env.strip()
    custom = _resolve_cheap_custom_model()
    if custom:
        return custom
    # No cheap model configured anywhere → leave model_name unset so the
    # ephemeral runner uses its default (the planner/main model). Better
    # than inventing a model id the operator may not have — that 404s.
    return None


_VIRTUAL_ACRONYMS: frozenset[str] = frozenset(
    {
        "API",
        "AST",
        "CD",
        "CI",
        "CLI",
        "CSS",
        "DB",
        "DOM",
        "E2E",
        "HTML",
        "HTTP",
        "JS",
        "JSON",
        "LLM",
        "MCP",
        "OKR",
        "PR",
        "PRD",
        "PY",
        "QA",
        "SDK",
        "SQL",
        "SSE",
        "TS",
        "UI",
        "UX",
        "WS",
    }
)


def _format_ascii_role_tokens(raw: str) -> str:
    tokens = [part for part in re.split(r"[-_\s]+", raw.strip()) if part]
    if not tokens:
        return ""
    formatted: list[str] = []
    for token in tokens:
        upper = token.upper()
        if upper in _VIRTUAL_ACRONYMS:
            formatted.append(upper)
        elif token.isdigit():
            formatted.append(token)
        else:
            formatted.append(token[0].upper() + token[1:])
    return " ".join(formatted)[:48].strip()


def _format_virtual_subagent_name(
    requested_id: str,
    role_label: str,
    role_display_name: str,
) -> str:
    """Return a deterministic, task-aligned label for an ephemeral virtual subagent."""
    raw = str(requested_id or "").strip()
    role_clean = str(role_label or "").strip().lower()
    display_clean = str(role_display_name or "").strip()
    if raw and raw.lower() != role_clean:
        if role_clean and display_clean:
            numbered = re.fullmatch(rf"{re.escape(role_clean)}[-_\s]+(\d+)", raw, re.IGNORECASE)
            if numbered:
                return f"{display_clean} {numbered.group(1)}"[:48].strip()
        if not raw.isascii() or " " in raw:
            return raw[:48].strip()
        formatted = _format_ascii_role_tokens(raw)
        if formatted:
            return formatted
    if display_clean:
        return display_clean[:48].strip()
    return _format_ascii_role_tokens(role_clean) or "Virtual Agent"


def _resolve_display_identity(
    _role_label: str,
    _requested_agent_id: str,
    *,
    virtual_subagent: bool = False,
) -> tuple[str, str, str, str, str, str]:
    """Codename, avatar and catalog / virtual / installed-HUB identity for a sub-agent tile.

    Returns ``(codename, avatar, role_display_name, role_description,
    market_avatar_url, identity_source)``.
    """
    _codename = _codename_for_role(_role_label)
    _avatar = _avatar_for_role(_role_label)
    # Authoritative role identity from the built-in catalog (co-located with
    # the role's tool allowlist). Free-form labels that don't resolve to a
    # BUILTIN_ROLES entry leave these empty; the frontend falls back to its own
    # role-name / description mapping. Lazy import mirrors `_dispatch` so the
    # module load graph stays acyclic.
    _role_display_name = ""
    _role_description = ""
    try:
        from runtime.execution.suckers.ephemeral_agents import get_role_display

        _role_display = get_role_display(_role_label)
        if _role_display is not None:
            _role_display_name, _role_description = _role_display
    except Exception:  # noqa: BLE001 — identity enrichment is best-effort
        pass
    _market_avatar_url = ""
    _identity_source = ""
    if virtual_subagent:
        _codename = _format_virtual_subagent_name(
            _requested_agent_id,
            _role_label,
            _role_display_name,
        )
        _role_display_name = _codename
        _identity_source = "virtual-subagent"
        return (
            _codename,
            _avatar,
            _role_display_name,
            _role_description,
            _market_avatar_url,
            _identity_source,
        )
    # Installed HUB identity supplies the visible name and avatar. Unknown
    # names must never create a new market installation as a dispatch side effect.
    try:
        from runtime.execution.subagents.market_bridge import resolve_market_identity

        _market = resolve_market_identity(_requested_agent_id or _role_label)
        if _market is not None:
            _role_display_name = _market.display_name
            _role_description = _market.description
            _market_avatar_url = _market.avatar_url
            _avatar = _market.icon
            _identity_source = "agent-market"
    except (OSError, ValueError):
        _log.debug("could not resolve installed role identity", exc_info=True)
    return (
        _codename,
        _avatar,
        _role_display_name,
        _role_description,
        _market_avatar_url,
        _identity_source,
    )
