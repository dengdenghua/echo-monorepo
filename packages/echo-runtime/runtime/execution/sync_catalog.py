"""Unified cross-platform Execution Engine & Role Sync Catalog.

Provides a single canonical schema (``echo.ecosystem_catalog.v1``,
``echo.role_catalog.v1``, ``echo.sync_bootstrap.v1``) consumed uniformly by
AI Web, OS Desktop, OS TV, and Mobile Tentacles.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import re
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Request

from runtime.execution.engines import EngineId, engine_capabilities

SCHEMA_ECOSYSTEM_CATALOG = "echo.ecosystem_catalog.v1"
SCHEMA_ROLE_CATALOG = "echo.role_catalog.v1"
SCHEMA_SYNC_BOOTSTRAP = "echo.sync_bootstrap.v1"

_CATALOG_LOCK = threading.RLock()
_ROLE_CATALOG_VERSION = 1

_ENGINE_DISPLAY_NAMES: dict[str, str] = {
    "echo": "Echo",
    "codex": "Codex",
    "opencode": "OpenCode",
    "codebuddy": "CodeBuddy",
    "antigravity": "Antigravity",
    "dsh": "DeepSeek DSH",
    "acp": "Custom ACP",
    "gemini": "Google Gemini",
}


def current_role_catalog_version() -> int:
    with _CATALOG_LOCK:
        return _ROLE_CATALOG_VERSION


def bump_role_catalog_version(reason: str = "") -> int:
    del reason
    global _ROLE_CATALOG_VERSION
    with _CATALOG_LOCK:
        _ROLE_CATALOG_VERSION += 1
        return _ROLE_CATALOG_VERSION


def _installable_engine_ids() -> set[str]:
    try:
        from runtime.execution.engine_packages.lock import ENGINES

        return set(ENGINES.keys())
    except Exception:  # noqa: BLE001
        return {"codex", "opencode", "codebuddy"}


def _cap_dict(engine_id: EngineId, *, installable: bool) -> dict[str, Any]:
    caps = engine_capabilities(engine_id)
    return {
        "tools": caps.tools,
        "vision": caps.vision,
        "team_orchestration": caps.team_orchestration,
        "free_tier": caps.free_tier,
        "credential_scope": caps.credential_scope,
        "installable": installable,
    }


def _probe_engine_entry(
    engine_id: EngineId,
    *,
    scope: Any,
    installable_ids: set[str],
) -> dict[str, Any]:
    name = _ENGINE_DISPLAY_NAMES.get(engine_id.value, engine_id.value)
    base: dict[str, Any] = {
        "id": engine_id.value,
        "display_name": name,
        "available": False,
        "reason_code": None,
        "reason": None,
        "models": [],
        "default_model": None,
        "profile": None,
        "capabilities": _cap_dict(engine_id, installable=engine_id.value in installable_ids),
    }
    try:
        if engine_id is EngineId.ECHO:
            base["available"] = True
            base["models"] = ["auto"]
            base["default_model"] = "auto"
            return base

        if engine_id is EngineId.CODEX:
            from runtime.execution.engine_packages.status import engine_status

            pkg = engine_status("codex")
            state = pkg.get("state")
            base["available"] = state == "ready"
            base["reason_code"] = None if base["available"] else str(state or "not_installed")
            base["reason"] = None if base["available"] else "Codex CLI 尚未准备就绪"
            return base

        if engine_id is EngineId.OPENCODE:
            from runtime.execution.opencode_backend import inspect_readiness

            ready = inspect_readiness(scope)
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            return base

        if engine_id is EngineId.CODEBUDDY:
            from runtime.execution.codebuddy_backend import (
                inspect_readiness,
                model_catalog,
            )

            ready = inspect_readiness(scope)
            models = list(model_catalog()) if ready.get("available") else []
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            base["models"] = models
            base["default_model"] = models[0] if models else None
            return base

        if engine_id is EngineId.ANTIGRAVITY:
            from runtime.execution.antigravity_backend import (
                inspect_readiness,
                model_catalog,
            )

            ready = inspect_readiness(scope)
            models = list(model_catalog()) if ready.get("available") else []
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            base["models"] = models
            base["default_model"] = models[0] if models else None
            return base

        if engine_id is EngineId.DSH:
            from runtime.execution.dsh_backend import (
                DSH_DEFAULT_MODELS,
                inspect_readiness,
                model_catalog,
            )

            ready = inspect_readiness(scope)
            models = list(model_catalog()) if ready.get("available") else list(DSH_DEFAULT_MODELS)
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            base["models"] = models
            base["default_model"] = models[0] if models else None
            return base

        if engine_id is EngineId.ACP:
            from runtime.execution.acp_custom_backend import (
                inspect_readiness,
                model_catalog,
            )

            ready = inspect_readiness(scope)
            models = list(model_catalog()) if ready.get("available") else []
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            base["models"] = models
            base["default_model"] = models[0] if models else None
            return base

        if engine_id is EngineId.GEMINI:
            from runtime.execution.gemini_backend import (
                GEMINI_DEFAULT_MODELS,
                inspect_readiness,
                model_catalog,
            )

            ready = inspect_readiness(scope)
            models = (
                list(model_catalog()) if ready.get("available") else list(GEMINI_DEFAULT_MODELS)
            )
            base["available"] = bool(ready.get("available"))
            base["reason_code"] = ready.get("reason_code")
            base["reason"] = ready.get("reason")
            base["models"] = models
            base["default_model"] = models[0] if models else None
            return base
    except Exception as exc:  # noqa: BLE001 — isolate broken adapter probe
        base["available"] = False
        base["reason_code"] = "probe_error"
        base["reason"] = str(exc)
    return base


def build_engine_catalog(scope: Any = None) -> dict[str, Any]:
    """Return uniform availability, models, and capabilities for every engine."""
    installable_ids = _installable_engine_ids()
    engines = [
        _probe_engine_entry(engine_id, scope=scope, installable_ids=installable_ids)
        for engine_id in (
            EngineId.OPENCODE,
            EngineId.CODEX,
            EngineId.CODEBUDDY,
            EngineId.ANTIGRAVITY,
            EngineId.DSH,
            EngineId.GEMINI,
            EngineId.ECHO,
        )
    ]
    digest = hashlib.sha256(
        json.dumps(engines, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()[:12]
    return {
        "schema": SCHEMA_ECOSYSTEM_CATALOG,
        "revision": digest,
        "engines": engines,
    }


def _safe_soul_excerpt(agent: Any) -> str:
    raw = str(getattr(agent, "soul", "") or "").strip()
    if len(raw) <= 2000:
        return raw
    return raw[:2000].rstrip()


def _safe_identity_code(agent_id: str) -> str | None:
    try:
        from runtime.execution.agents.loader import default_agents_root
        from runtime.platform.process.utils import parse_jsonc

        profile_path = Path(default_agents_root()) / agent_id / "profile.jsonc"
        if not profile_path.is_file():
            return None
        profile = parse_jsonc(profile_path.read_text(encoding="utf-8"))
        identity = profile.get("identity") if isinstance(profile, dict) else None
        identity_dict = identity if isinstance(identity, dict) else {}
        code = str(
            (profile.get("identity_code") if isinstance(profile, dict) else "")
            or identity_dict.get("code")
            or (profile.get("did") if isinstance(profile, dict) else "")
            or ""
        ).strip()
        return code or None
    except Exception:  # noqa: BLE001
        return None


_SAFE_AGENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


def _resolve_disk_avatar_url(agent_id: str) -> str | None:
    """Resolve an agent's avatar URL directly from disk without importing gateway."""
    clean_id = str(agent_id or "").strip()
    if not _SAFE_AGENT_ID_RE.fullmatch(clean_id):
        return None
    try:
        from runtime.execution.agents.loader import default_agents_root
        from runtime.platform.process.utils import parse_jsonc

        agent_dir = Path(default_agents_root()) / clean_id
        profile_path = agent_dir / "profile.jsonc"
        if profile_path.is_file():
            try:
                parsed = parse_jsonc(profile_path.read_text(encoding="utf-8"))
                if (
                    isinstance(parsed, dict)
                    and "avatar" in parsed
                    and (parsed.get("avatar") is None or parsed.get("avatar") is False)
                ):
                    return None
            # best-effort: fall through to extension probe when manifest icon is unreadable
            except (OSError, ValueError, TypeError):
                pass
        for ext in ("png", "webp", "jpg", "jpeg", "svg"):
            if (agent_dir / f"avatar.{ext}").is_file():
                return f"/api/agents/{clean_id}/avatar"
        return None
    except Exception:  # noqa: BLE001
        return None


def build_role_catalog(
    agent_registry: Any = None,
    *,
    include_visuals: bool = False,
    avatar_url_resolver: Callable[[str], str | None] | None = None,
) -> dict[str, Any]:
    """Build portable role & persona catalog shared by Web, Desktop, TV, and Mobile."""
    agents: list[Any] = []
    if agent_registry is not None and callable(getattr(agent_registry, "all_agents", None)):
        agents = list(agent_registry.all_agents() or ())

    resolver = avatar_url_resolver or _resolve_disk_avatar_url
    roles: list[dict[str, Any]] = []
    for agent in agents:
        agent_id = str(getattr(agent, "agent_id", "") or "").strip()
        if not agent_id:
            continue
        display_name = getattr(agent, "display_name", None) or agent_id
        description = str(getattr(agent, "description", "") or "")
        caps = dict(getattr(agent, "capabilities", {}) or {})
        default_engine = str(
            caps.get("default_engine") or getattr(agent, "execution_engine", None) or "auto"
        ).strip()
        arms = getattr(agent, "arms", ()) or ()
        tool_groups = [
            str(getattr(arm, "arm_id", "")) for arm in arms if getattr(arm, "arm_id", None)
        ]
        avatar_url = f"/api/agents/{agent_id}/avatar"
        if include_visuals:
            with contextlib.suppress(Exception):
                avatar_url = resolver(agent_id) or avatar_url
        roles.append(
            {
                "id": agent_id,
                "name": agent_id,
                "display_name": display_name,
                "description": description,
                "icon": getattr(agent, "icon", None) or None,
                "avatar_url": avatar_url,
                "model": getattr(agent, "model", None),
                "default_engine": default_engine,
                "tool_groups": tool_groups,
                "capabilities": caps,
                "identity_code": _safe_identity_code(agent_id),
                "persona_card": {
                    "system_prompt": _safe_soul_excerpt(agent) or description,
                    "greeting": "",
                    "style_hint": description[:240],
                },
            }
        )

    digest = hashlib.sha256(
        json.dumps(roles, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()[:10]
    revision = f"v{current_role_catalog_version()}:{digest}"
    return {
        "schema": SCHEMA_ROLE_CATALOG,
        "revision": revision,
        "count": len(roles),
        "roles": roles,
    }


def build_sync_bootstrap(
    agent_registry: Any = None,
    scope: Any = None,
    *,
    include_visuals: bool = False,
    avatar_url_resolver: Callable[[str], str | None] | None = None,
) -> dict[str, Any]:
    return {
        "schema": SCHEMA_SYNC_BOOTSTRAP,
        "engines": build_engine_catalog(scope),
        "roles": build_role_catalog(
            agent_registry,
            include_visuals=include_visuals,
            avatar_url_resolver=avatar_url_resolver,
        ),
    }


def create_ecosystem_sync_router(
    *,
    agent_registry: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    router = APIRouter(tags=["sync"])

    def _scope(request: Request) -> Any:
        from runtime.safety.auth.principal import resolve_principal
        from runtime.safety.auth.scope import scope_from_request

        resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        return scope_from_request(request)

    @router.get("/api/engines/catalog")
    def get_engines_catalog(request: Request) -> dict[str, Any]:
        scope = _scope(request)
        return build_engine_catalog(scope)

    @router.get("/api/roles/catalog")
    def get_roles_catalog(request: Request, include_visuals: bool = False) -> dict[str, Any]:
        _scope(request)
        return build_role_catalog(agent_registry, include_visuals=include_visuals)

    @router.get("/api/sync/bootstrap")
    def get_sync_bootstrap(request: Request, include_visuals: bool = False) -> dict[str, Any]:
        scope = _scope(request)
        return build_sync_bootstrap(
            agent_registry,
            scope,
            include_visuals=include_visuals,
        )

    return router


__all__ = [
    "SCHEMA_ECOSYSTEM_CATALOG",
    "SCHEMA_ROLE_CATALOG",
    "SCHEMA_SYNC_BOOTSTRAP",
    "build_engine_catalog",
    "build_role_catalog",
    "build_sync_bootstrap",
    "bump_role_catalog_version",
    "create_ecosystem_sync_router",
    "current_role_catalog_version",
]
