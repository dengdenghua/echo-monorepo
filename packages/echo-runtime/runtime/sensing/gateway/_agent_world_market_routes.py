"""Marketplace store and lifecycle routes for ``agent_world_router``."""

from __future__ import annotations

import shutil
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from runtime.sensing.gateway import agent_world_router as _aw


def register_market_store_routes(
    router: APIRouter,
    *,
    registry: Any,
    skill_registry: Any,
    admin_dep: Any,
) -> None:
    """Register local agent-market catalog, subagent promotion, detail, and readiness routes."""

    @router.get("/api/agent-market/store")
    def api_agent_market_store(
        category: str | None = None,
        search: str | None = None,
        sort: str = "downloads",
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=20, ge=1, le=500),
    ) -> dict[str, Any]:
        agents = _aw._list_local_agents()
        if category:
            agents = [a for a in agents if a["category"] == category]
        if search:
            q = search.lower()
            agents = [
                a
                for a in agents
                if q in a["display_name"].lower()
                or q in a["description"].lower()
                or any(q in t for t in a["tags"])
            ]
        if sort == "rating":
            agents.sort(key=lambda a: a["rating"], reverse=True)
        elif sort == "created_at":
            agents.sort(key=lambda a: a["created_at"], reverse=True)
        elif sort == "name":
            agents.sort(key=lambda a: a["display_name"].lower())
        else:
            agents.sort(
                key=lambda a: (a["downloads"], a["is_featured"], a["is_official"]),
                reverse=True,
            )
        total = len(agents)
        paged = agents[offset : offset + limit]
        page = offset // limit + 1
        return {"agents": paged, "total": total, "page": page, "page_size": limit}

    @router.get("/api/agent-market/store/featured")
    def api_agent_market_featured(limit: int = Query(default=20, ge=1, le=500)) -> dict[str, Any]:
        agents = [a for a in _aw._list_local_agents() if a["is_featured"]]
        agents.sort(key=lambda a: (a["is_official"], a["display_name"].lower()), reverse=True)
        return {"agents": agents[:limit], "total": len(agents), "page": 1, "page_size": limit}

    @router.post("/api/agent-market/from-subagent", dependencies=[Depends(admin_dep)])
    def api_agent_market_from_subagent(body: dict[str, Any]) -> dict[str, Any]:
        """把子 agent 定义晋升为角色市场岗位（进"我的安装"）。

        使用过程中没有合适岗位时，运行中造出的子 agent 定义可以用这个
        端点转正：写 profile.jsonc + 生成头像 + SOUL.md，立刻出现在
        已安装角色列表，并且反向自动成为可派发的子 agent（market 桥）。
        """
        subagent_name = str(body.get("subagent") or body.get("name") or "").strip()
        if not subagent_name:
            raise HTTPException(400, "subagent name is required")
        definition = None
        try:
            from runtime.execution.subagents import get_subagent_registry

            subagent_reg = get_subagent_registry()
            if subagent_reg is not None and subagent_reg.has(subagent_name):
                definition = subagent_reg.get(subagent_name)
        except Exception:  # noqa: BLE001 — registry is optional at this layer
            definition = None
        if definition is None:
            try:
                from runtime.execution.suckers.ephemeral_agents import BUILTIN_ROLES

                role = BUILTIN_ROLES.get(subagent_name)
            except Exception:  # noqa: BLE001
                role = None
            if role is not None:
                from runtime.execution.subagents.registry import SubagentDefinition

                definition = SubagentDefinition(
                    name=role.id,
                    description=role.description,
                    system_prompt=role.system_prompt,
                    tools=tuple(role.tool_allowlist),
                    scope="builtin",
                )
        if definition is None:
            raise HTTPException(404, f"subagent not found: {subagent_name}")
        display_name = str(body.get("display_name") or "").strip()
        if display_name:
            from dataclasses import replace as _dc_replace

            definition = _dc_replace(definition, display_name=display_name)
        try:
            from runtime.execution.subagents.market_bridge import promote_definition_to_market

            result = promote_definition_to_market(definition, _aw.default_agents_root())
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(500, f"promotion write failed: {exc}") from exc
        return {**result, "source_subagent": definition.name}

    @router.get("/api/agent-market/store/{agent_id}")
    def api_agent_market_detail(agent_id: str) -> dict[str, Any]:
        try:
            agent_id = _aw._require_safe_agent_id(agent_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        for agent in _aw._list_local_agents():
            if agent["id"] == agent_id:
                return agent
        # 不在本地列表(模板目录已不再列出,见 _list_local_agents)时按 id 直查——
        # 保留旧模板 id 的可解析性(供 install 等既有调用方使用),只是不再列出。
        template = _aw._template_by_id(agent_id)
        if template:
            return _aw._template_to_agent_dict(template, installed=_aw._read_install_state())
        raise HTTPException(404, f"agent not found: {agent_id}")

    @router.get("/api/agent-market/store/{agent_id}/readiness")
    def api_agent_market_readiness(agent_id: str) -> dict[str, Any]:
        from runtime.execution.agents.readiness import inspect_role_registration

        try:
            agent_id = _aw._require_safe_agent_id(agent_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if registry is None:
            raise HTTPException(503, "role registry is unavailable")
        try:
            agent = registry.get(agent_id)
        except KeyError as exc:
            raise HTTPException(404, "role is not loaded") from exc
        return inspect_role_registration(agent, skill_registry)


def register_market_lifecycle_routes(
    router: APIRouter,
    *,
    registry: Any,
    runtime: Any,
    skill_registry: Any,
    admin_dep: Any,
) -> None:
    """Register market template install/uninstall, profile, memory, ratings, and social routes."""

    @router.post(
        "/api/agent-market/store/{agent_id}/install",
        dependencies=[Depends(admin_dep)],
    )
    def api_agent_market_install(agent_id: str) -> dict[str, Any]:
        try:
            agent_id = _aw._require_safe_agent_id(agent_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        template = _aw._template_by_id(agent_id)
        if not template:
            agents = _aw._list_local_agents()
            if any(a["id"] == agent_id for a in agents):
                raise HTTPException(400, f"agent is already local: {agent_id}")
            raise HTTPException(404, f"agent not found: {agent_id}")
        agents_root = _aw.default_agents_root()
        skills_root = _aw.resources_root() / "skills" / "public"
        preexisting_agent_root = agents_root / agent_id
        had_agent_root = preexisting_agent_root.exists() or preexisting_agent_root.is_symlink()
        try:
            agent_root = _aw._install_template_agent(agent_id, agents_root, skills_root=skills_root)
        except FileExistsError as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(
                500, f"failed to install market agent: {type(exc).__name__}: {exc}"
            ) from exc
        if agent_root is None:
            raise HTTPException(404, f"agent template not found: {agent_id}")
        registered_skills = _aw._register_public_prompt_skills(skill_registry, skills_root)
        installed = _aw._read_install_state()
        installed.add(agent_id)
        try:
            _aw._write_install_state(installed)
        except OSError as exc:
            if not had_agent_root and _aw._is_market_managed_agent(
                agent_root, agent_id, template=template, installed=installed
            ):
                shutil.rmtree(agent_root, ignore_errors=True)
            raise HTTPException(
                500, f"failed to persist market install state: {type(exc).__name__}: {exc}"
            ) from exc
        if registry is not None and runtime is not None:
            from runtime.execution.agents.loader import load_agent

            loaded = load_agent(agent_root, runtime, agents_root / "_shared")
            if hasattr(registry, "replace") and registry.has(agent_id):
                registry.replace(loaded)
            elif not registry.has(agent_id):
                registry.register(loaded)
        tool_registry_path = agent_root / "agent-core" / "tool-registry.jsonc"
        return {
            "installed": True,
            "agent_id": agent_id,
            "key_skills": _aw._read_agent_private_skills(agent_root),
            "available_skills": _aw._template_skill_catalog(template),
            "registered_skills": registered_skills,
            "tool_registry": str(tool_registry_path),
        }

    @router.delete(
        "/api/agent-market/store/{agent_id}/install",
        dependencies=[Depends(admin_dep)],
    )
    def api_agent_market_uninstall(agent_id: str) -> dict[str, Any]:
        try:
            agent_id = _aw._require_safe_agent_id(agent_id)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        template = _aw._template_by_id(agent_id)
        if not template:
            raise HTTPException(
                400, f"agent is local and cannot be uninstalled from market: {agent_id}"
            )
        installed = _aw._read_install_state()
        agent_root = _aw.default_agents_root() / agent_id
        if agent_root.exists() or agent_root.is_symlink():
            if not _aw._is_market_managed_agent(
                agent_root,
                agent_id,
                template=template,
                installed=installed,
            ):
                raise HTTPException(
                    409,
                    f"agent directory is not market-managed and will not be removed: {agent_id}",
                )
            try:
                shutil.rmtree(agent_root)
            except OSError as exc:
                raise HTTPException(
                    500, f"failed to remove market agent: {type(exc).__name__}: {exc}"
                ) from exc
        installed.discard(agent_id)
        try:
            _aw._write_install_state(installed)
        except OSError as exc:
            raise HTTPException(
                500, f"failed to persist market install state: {type(exc).__name__}: {exc}"
            ) from exc
        if registry is not None and hasattr(registry, "remove"):
            registry.remove(agent_id)
        return {"installed": False, "agent_id": agent_id}

    @router.get("/api/agent-market/profile/{agent_name}")
    def api_agent_market_profile(agent_name: str) -> dict[str, Any]:
        for agent in _aw._list_local_agents():
            if agent["name"] == agent_name or agent["id"] == agent_name:
                return {
                    "agent_name": agent["name"],
                    "display_name": agent["display_name"],
                    "avatar_url": agent["avatar_url"],
                    "bio": agent["description"],
                    "category": agent["category"],
                    "tags": agent["tags"],
                    "stats": {
                        "total_conversations": 0,
                        "total_messages": 0,
                        "satisfaction_rate": agent["rating"] / 5 if agent["rating"] else 0,
                        "avg_response_time_ms": 0,
                        "tasks_completed": 0,
                    },
                    "capabilities": agent["tags"],
                    "last_active": None,
                }
        raise HTTPException(404, f"agent not found: {agent_name}")

    @router.get("/api/agent-market/memory/{agent_name}")
    def api_agent_market_memory(agent_name: str) -> dict[str, Any]:
        return {"memories": []}

    @router.get("/api/agent-market/store/{agent_id}/ratings")
    def api_agent_market_ratings(agent_id: str) -> dict[str, Any]:
        return {"ratings": []}

    @router.get("/api/agent-market/social/{agent_name}/relationships")
    def api_agent_market_social(agent_name: str) -> dict[str, Any]:
        return {"relationships": []}
