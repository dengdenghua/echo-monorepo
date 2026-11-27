# ruff: noqa: E402 — module-level imports below are intentionally late
"""Agent Market router · local agent marketplace.

Exposes the built-in agents under `agents/` as a browsable store and
persists install/uninstall state to a lightweight JSON file under the
runtime data directory. This makes the frontend Agent Market usable even
before a remote marketplace exists.
"""

from __future__ import annotations

import asyncio  # noqa: F401
import json  # noqa: F401
import shutil
from pathlib import Path
from typing import Any

try:
    from fastapi import APIRouter, Depends, HTTPException, Query, Request  # noqa: F401
    from fastapi.responses import StreamingResponse  # noqa: F401

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    Depends = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Query = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]
    StreamingResponse = None  # type: ignore[assignment, misc]

from runtime.execution.agents.loader import default_agents_root  # noqa: F401
from runtime.execution.misc.agent_avatar import pixel_agent_avatar_svg
from runtime.platform.io import atomic_write_json, atomic_write_text, read_json_with_backup
from runtime.platform.process.paths import app_paths, extensions_root, resources_root
from runtime.sensing._fastapi_guard import require_fastapi

# ── Re-exports from helper submodule ──────────────────────────────
# The following names are imported from ``_agent_world_helpers`` so that
# ``from runtime.sensing.gateway.agent_world_router import PublicName``
# continues to work.  Functions that are monkey-patched by tests
# (``_template_skill_catalog``) or that read the monkey-patched
# ``_INSTALL_STATE`` (``_read_install_state`` / ``_write_install_state``)
# remain defined in *this* module to preserve patch visibility.
from ._agent_world_helpers import (
    BUILTIN_TEMPLATES,
    _is_safe_agent_id,
    _list_local_agents,  # noqa: F401
    _parse_agent_markdown,
    _read_agent_private_skills,  # noqa: F401
    _read_agent_profile,
    _register_public_prompt_skills,  # noqa: F401
    _require_safe_agent_id,
    _require_safe_skill_name,
    _template_by_id,
    _template_private_skills,
    _template_source_root,
    template_to_agent_dict,
)

_INSTALL_STATE = app_paths().data_dir / "agents-installed.json"
_MARKET_INSTALL_SOURCE = "agent-market-template"


def _read_install_state() -> set[str]:
    data = read_json_with_backup(_INSTALL_STATE, default={})
    if not isinstance(data, dict):
        return set()
    raw = data.get("installed", [])
    if not isinstance(raw, list):
        return set()
    installed: set[str] = set()
    for item in raw:
        agent_id = str(item).strip()
        if _is_safe_agent_id(agent_id):
            installed.add(agent_id)
    return installed


def _write_install_state(installed: set[str]) -> None:
    safe_installed = sorted(agent_id for agent_id in installed if _is_safe_agent_id(agent_id))
    atomic_write_json(
        _INSTALL_STATE,
        {"installed": safe_installed},
        ensure_ascii=False,
        indent=2,
        sort_keys=True,
    )


def _template_skill_catalog(template: dict[str, Any]) -> list[str]:
    raw = template.get("available_skills") or []
    if isinstance(raw, list) and raw:
        return list(dict.fromkeys(str(skill).strip() for skill in raw if str(skill).strip()))
    source_rel = template.get("skill_source_root")
    if not source_rel:
        return _template_private_skills(template)
    source_root = _template_source_root(template) / str(source_rel)
    if not source_root.is_dir():
        return _template_private_skills(template)
    names = [
        path.parent.name for path in sorted(source_root.rglob("SKILL.md")) if path.parent.is_dir()
    ]
    return list(dict.fromkeys(name for name in names if name))


def _copy_template_private_skills(
    template: dict[str, Any],
    skills_root: Path,
) -> dict[str, list[str]]:
    available_skills = list(
        dict.fromkeys(
            [
                *_template_private_skills(template),
                *_template_skill_catalog(template),
            ]
        )
    )
    source_rel = template.get("skill_source_root")
    result: dict[str, list[str]] = {"copied": [], "skipped": [], "missing": []}
    if not available_skills or not source_rel:
        return result
    source_root = _template_source_root(template) / str(source_rel)
    skills_root.mkdir(parents=True, exist_ok=True)
    pending: list[tuple[Path, Path]] = []
    for skill_name in available_skills:
        skill_name = _require_safe_skill_name(skill_name)
        target = skills_root / skill_name
        if target.exists() or target.is_symlink():
            if (
                target.is_symlink()
                or not (target / "SKILL.md").is_file()
                or any(child.is_symlink() for child in target.rglob("*"))
            ):
                result["missing"].append(skill_name)
            else:
                result["skipped"].append(skill_name)
            continue
        source = source_root / skill_name
        if (
            source.is_symlink()
            or not source.is_dir()
            or not (source / "SKILL.md").is_file()
            or any(child.is_symlink() for child in source.rglob("*"))
        ):
            result["missing"].append(skill_name)
            continue
        pending.append((source, target))
    if result["missing"]:
        raise ValueError(
            "模板缺少技能文件，尚未安装角色；请安装包含技能的完整角色包："
            + ", ".join(result["missing"])
        )
    for source, target in pending:
        shutil.copytree(source, target)
        result["copied"].append(target.name)
    return result


def _is_market_managed_agent(
    agent_root: Path,
    agent_id: str,
    *,
    template: dict[str, Any] | None = None,
    installed: set[str] | None = None,
) -> bool:
    if agent_root.is_symlink() or not agent_root.is_dir():
        return False
    profile = _read_agent_profile(agent_root)
    if not profile:
        return False
    if str(profile.get("id") or agent_root.name).strip() != agent_id:
        return False
    if profile.get("source_kind") == _MARKET_INSTALL_SOURCE:
        return True
    if profile.get("managed_by") == "agent-market":
        return True

    # Backward compatibility for agents installed before the explicit
    # source marker existed: require both persisted install state and
    # catalog-identical metadata before treating the directory as managed.
    if not template or not installed or agent_id not in installed:
        return False
    return (
        str(profile.get("templateId") or "").strip() == agent_id
        and str(profile.get("creator") or "").strip() == str(template.get("author") or "").strip()
    )


def _cleanup_new_agent_root(agent_root: Path, *, created_new: bool) -> None:
    if created_new and agent_root.is_dir() and not agent_root.is_symlink():
        shutil.rmtree(agent_root, ignore_errors=True)


def _install_template_agent(
    agent_id: str,
    agents_root: Path,
    *,
    skills_root: Path | None = None,
) -> Path | None:
    agent_id = _require_safe_agent_id(agent_id)
    template = _template_by_id(agent_id)
    if not template:
        return None
    skills_root = skills_root or resources_root() / "skills" / "public"
    private_skills = _template_private_skills(template)
    available_skills = _template_skill_catalog(template)
    if agents_root.exists() and (agents_root.is_symlink() or not agents_root.is_dir()):
        raise ValueError("agents root must be a real directory")
    agents_root.mkdir(parents=True, exist_ok=True)
    agent_root = agents_root / agent_id
    created_new = not agent_root.exists() and not agent_root.is_symlink()
    if agent_root.exists() or agent_root.is_symlink():
        if not _is_market_managed_agent(
            agent_root,
            agent_id,
            template=template,
            installed=_read_install_state(),
        ):
            raise FileExistsError(
                f"agent directory already exists and is not market-managed: {agent_id}"
            )
        if agent_root.is_symlink() or not agent_root.is_dir():
            raise ValueError("agent directory must be a real directory")
    core = agent_root / "agent-core"
    try:
        core.mkdir(parents=True, exist_ok=True)
        if core.is_symlink() or not core.is_dir():
            raise ValueError("agent-core must be a real directory")
    except Exception:
        _cleanup_new_agent_root(agent_root, created_new=created_new)
        raise
    try:
        skill_bundle = _copy_template_private_skills(template, skills_root)
        from runtime.execution.agents.identity import (
            build_identity_profile,
            generate_identity_code,
        )

        identity_code = generate_identity_code(agents_root)
        profile = {
            "id": template["id"],
            "templateId": template["id"],
            "templateVersion": "1.0.0",
            "source_kind": _MARKET_INSTALL_SOURCE,
            "managed_by": "agent-market",
            "name": template["display_name"],
            "icon": template["icon"],
            "did": identity_code,
            "identity_code": identity_code,
            "identity": build_identity_profile(identity_code),
            "description": template["description"],
            "avatar": "avatar.svg",
            "category": template["category"],
            "tags": template["tags"],
            "model": {"provider": "auto", "name": "auto"},
            "runtime": "local",
            "creator": template["author"],
            "source": template.get("source_url"),
            "key_skills": private_skills,
            "available_skills": available_skills,
            "skill_bundle": skill_bundle,
        }
        atomic_write_json(agent_root / "profile.jsonc", profile, ensure_ascii=False, indent=2)
        atomic_write_text(
            agent_root / "avatar.svg",
            pixel_agent_avatar_svg(template["display_name"]),
            newline=None,
        )
        source_path = template.get("source_path")
        source_body = ""
        if source_path:
            try:
                _meta, source_body = _parse_agent_markdown(
                    _template_source_root(template) / str(source_path),
                )
            except OSError:
                source_body = ""
        soul = source_body or (
            f"You are {template['display_name']}.\n\n"
            f"Primary mission: {template['description']}\n\n"
            f"Specialties: {', '.join(template['tags'])}.\n"
            "Be concise, action-oriented, and precise."
        )
        if template.get("source_url"):
            soul = f"{soul}\n\n---\nSource: {template['source_url']}\n"
        atomic_write_text(core / "SOUL.md", soul, newline=None)
        atomic_write_text(
            core / "IDENTITY.md",
            f"- Name: {template['display_name']}\n- Role: {template['category']} specialist\n",
            newline=None,
        )
        atomic_write_json(
            core / "tool-registry.jsonc",
            {
                "arms": ["fs_writer", "git", "shell"],
                "extra_affinity": template["tags"],
                "private_skills": private_skills,
            },
            ensure_ascii=False,
            indent=2,
        )
    except Exception:
        _cleanup_new_agent_root(agent_root, created_new=created_new)
        raise
    return agent_root


def _template_to_agent_dict(template: dict[str, Any], *, installed: set[str]) -> dict[str, Any]:
    return template_to_agent_dict(
        template,
        installed=installed,
        private_skills=_template_private_skills(template),
        available_skills=_template_skill_catalog(template),
        source_kind=_MARKET_INSTALL_SOURCE,
    )


def create_agent_world_router(
    *,
    registry: Any = None,
    runtime: Any = None,
    skill_registry: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    allow_local_user_plugin_lifecycle: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    require_fastapi(__name__)

    def _auth_dep(request: Request) -> None:
        # Agent market reads templates and can also install/uninstall local
        # agents. Keep dev mode unchanged; in auth-on deployments gate the
        # whole market surface at the router level.
        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic; shared catalog; mutations require _admin_dep

    def _admin_dep(request: Request) -> None:
        """Agent and skill installs: admin-only, but open to any account on the local desktop.

        Workbenches and cloud plugins are machine-wide and use ``_plugin_admin_dep`` instead.
        """
        if allow_local_user_plugin_lifecycle:
            return
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin",),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    from ._workbench_admin import workbench_admin_dependency

    _plugin_admin_dep = workbench_admin_dependency(
        identity_store, require_auth, jwt_secret, jwt_issuer, jwt_audience
    )
    router = APIRouter(tags=["agent-market"], dependencies=[Depends(_auth_dep)])

    from ._agent_world_cloud_routes import (
        register_cloud_catalog_routes,
        register_cloud_plugin_lifecycle_routes,
        register_cloud_store_routes,
    )
    from ._agent_world_market_routes import (
        register_market_lifecycle_routes,
        register_market_store_routes,
    )

    register_market_store_routes(
        router,
        registry=registry,
        skill_registry=skill_registry,
        admin_dep=_admin_dep,
    )
    register_market_lifecycle_routes(
        router,
        registry=registry,
        runtime=runtime,
        skill_registry=skill_registry,
        admin_dep=_admin_dep,
    )
    register_cloud_store_routes(
        router,
        registry=registry,
        runtime=runtime,
        skill_registry=skill_registry,
        admin_dep=_admin_dep,
    )
    register_cloud_catalog_routes(
        router,
        skill_registry=skill_registry,
        admin_dep=_admin_dep,
    )
    register_cloud_plugin_lifecycle_routes(
        router,
        plugin_admin_dep=_plugin_admin_dep,
    )

    return router


__all__ = ["BUILTIN_TEMPLATES", "create_agent_world_router"]
