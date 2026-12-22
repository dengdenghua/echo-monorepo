"""Cloud expert store, skill catalog, and plugin lifecycle routes for ``agent_world_router``."""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from runtime.platform.process.paths import extensions_root
from runtime.sensing.gateway import agent_world_router as _aw


def _cloud_store() -> Any:
    from runtime.platform.plugins.cloud_expert_store import CloudExpertStore

    return CloudExpertStore()


def _cloud_catalog(kind: str) -> Any:
    from runtime.platform.plugins.cloud_catalog import CloudCatalog

    return CloudCatalog(kind)


@dataclass(frozen=True)
class _CloudPluginTarget:
    cat: Any
    item: dict[str, Any]
    archive_kind: str
    member: str
    runtime_member: str
    is_factory_workbench: bool


def _resolve_cloud_plugin_target(plugin_id: str) -> _CloudPluginTarget:
    cat = _cloud_catalog("plugins")
    item = next((i for i in cat.items() if i.get("id") == plugin_id), None)
    if item is None:
        raise HTTPException(404, f"cloud plugin not found: {plugin_id}")
    # 内容包目录:codex 插件 plugins/codex/<name>,连接器 plugins/connector/<id>;
    # 条目 id 带前缀(codex_/wb_),成员名取 item["plugin"]。
    item_kind = str(item.get("kind") or "connector")
    archive_kind = (
        "codex"
        if item_kind == "plugin"
        else "workbench"
        if item_kind == "workbench"
        else "connector"
    )
    member = str(item.get("plugin") or plugin_id)
    runtime_member = str(item.get("runtime_plugin") or member)
    factory_checker = getattr(cat, "is_factory_plugin", None)
    catalog_marks_factory = bool(factory_checker(member)) if callable(factory_checker) else False
    is_factory_workbench = (
        archive_kind == "workbench" and bool(item.get("factory_seed")) and catalog_marks_factory
    )
    return _CloudPluginTarget(
        cat=cat,
        item=item,
        archive_kind=archive_kind,
        member=member,
        runtime_member=runtime_member,
        is_factory_workbench=is_factory_workbench,
    )


def _activate_installed_workbench(
    *,
    hub: Any,
    cat: Any,
    member: str,
    runtime_member: str,
    archive_kind: str,
    result: dict[str, Any],
    was_loaded: bool,
    was_started: bool,
) -> dict[str, Any]:
    from runtime.platform.plugins.optional_plugins import install_companions

    package_dir = Path(str(result.get("path") or ""))
    activated_dependencies: list[str] = []
    parent_has_runtime = (package_dir / "plugin.yaml").is_file()

    def activate_runtime(name: str) -> None:
        if hasattr(hub, "enable_plugin"):
            lifecycle = hub.enable_plugin(name)
            if not lifecycle.get("loaded") or not lifecycle.get("started"):
                raise RuntimeError(f"failed to activate plugin: {name}")
        else:
            loaded = hub.load(name)
            if loaded is None or not hub.start(name):
                raise RuntimeError(f"failed to activate plugin: {name}")

    try:
        for dependency in result.get("installed_dependencies") or []:
            dependency_runtime = str(dependency.get("runtime_plugin") or "").strip()
            if dependency_runtime:
                activate_runtime(dependency_runtime)
                activated_dependencies.append(dependency_runtime)
        if parent_has_runtime:
            runtime_member = str(result.get("runtime_plugin") or runtime_member)
            activate_runtime(runtime_member)
    except Exception:
        if parent_has_runtime:
            hub.unload(runtime_member)
        for dependency_runtime in reversed(activated_dependencies):
            hub.unload(dependency_runtime)
        transaction_id = result.get("transaction_id")
        if transaction_id:
            cat.rollback_plugin(
                member,
                plugin_kind=archive_kind,
                transaction_id=str(transaction_id),
            )
        else:
            cat.uninstall_plugin(member, plugin_kind=archive_kind)
        consumed: set[str] = set()
        for dependency in reversed(result.get("installed_dependencies") or []):
            dependency_transaction = str(dependency.get("transaction_id") or "")
            if not dependency_transaction or dependency_transaction in consumed:
                continue
            cat.rollback_plugin(
                str(dependency.get("plugin_id") or ""),
                plugin_kind="workbench",
                transaction_id=dependency_transaction,
            )
            consumed.add(dependency_transaction)
        if was_loaded:
            hub.load(runtime_member)
            if was_started:
                hub.start(runtime_member)
        raise
    if parent_has_runtime:
        result.update(loaded=True, started=True, restart_required=False)
    if activated_dependencies:
        result["activated_dependencies"] = activated_dependencies
    # Bundled editors the package embeds (design canvas) go live too.
    result["installed_companions"] = install_companions(hub, member)
    return result


def _install_cloud_plugin(
    plugin_id: str,
    request: Request,
    body: dict[str, Any] | None,
) -> dict[str, Any]:
    from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required
    from runtime.platform.plugins import install_errors as failures

    target = _resolve_cloud_plugin_target(plugin_id)
    cat = target.cat
    archive_kind = target.archive_kind
    member = target.member
    runtime_member = target.runtime_member
    is_factory_workbench = target.is_factory_workbench

    if immutable_prompt_catalog_required() and not is_factory_workbench:
        raise HTTPException(
            403,
            "unsigned cloud plugin installation is disabled in shared/commercial "
            "deployments; ship a reviewed signed plugin release",
        )
    payload = body or {}
    enabled_value = payload.get("enabled", True)
    restore_value = payload.get("restore_data", False)
    recovery_value = payload.get("recovery_id")
    if not isinstance(enabled_value, bool):
        raise HTTPException(400, "enabled must be a boolean")
    if not isinstance(restore_value, bool):
        raise HTTPException(400, "restore_data must be a boolean")
    if recovery_value is not None and not isinstance(recovery_value, str):
        raise HTTPException(400, "recovery_id must be a string")
    try:
        hub = getattr(request.app.state, "plugin_hub", None)
        if is_factory_workbench and hub is not None:
            try:
                return hub.install_plugin(
                    member,
                    enabled=enabled_value,
                    restore_data=restore_value,
                    recovery_id=recovery_value,
                )
            except KeyError as exc:
                # A source checkout may ship the runtime module with a
                # ``delivery: remote`` manifest. PluginHub deliberately
                # hides such bundled modules from factory discovery, but
                # the cloud catalog can still materialize the reviewed
                # workbench package. Fall through to that path when the
                # hub reports only this discoverability mismatch.
                if not str(exc).startswith("'factory plugin is unavailable:"):
                    raise
        if is_factory_workbench:
            return cat.install_plugin(
                member,
                plugin_kind=archive_kind,
                enabled=enabled_value,
                restore_data=restore_value,
                recovery_id=recovery_value,
            )
        was_loaded = bool(
            archive_kind == "workbench"
            and hub is not None
            and hub.get_plugin(runtime_member) is not None
        )
        was_started = bool(was_loaded and hub is not None and hub.is_started(runtime_member))
        if was_loaded and hub is not None:
            hub.unload(runtime_member)
        try:
            install_options: dict[str, Any] = {"plugin_kind": archive_kind}
            if archive_kind == "workbench":
                install_options.update(
                    enabled=enabled_value,
                    restore_data=restore_value,
                    recovery_id=recovery_value,
                )
            result = cat.install_plugin(member, **install_options)
        except Exception:
            if was_loaded and hub is not None:
                hub.load(runtime_member)
                if was_started:
                    hub.start(runtime_member)
            raise
        if archive_kind == "workbench" and hub is not None:
            return _activate_installed_workbench(
                hub=hub,
                cat=cat,
                member=member,
                runtime_member=runtime_member,
                archive_kind=archive_kind,
                result=result,
                was_loaded=was_loaded,
                was_started=was_started,
            )
        return result
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except FileExistsError as exc:
        raise HTTPException(409, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            409,
            f"local workbench package is incomplete: {exc}. "
            "In a source checkout, run pnpm --dir frontend build:workbenches.",
        ) from exc
    except ValueError as exc:
        raise HTTPException(400, failures.public_install_error(exc)) from exc
    except failures.ContentPackUnavailableError as exc:
        # Upstream download failed: a gateway problem, not a bad request.
        raise HTTPException(502, str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(400, str(exc)) from exc


def _rollback_cloud_plugin(
    plugin_id: str,
    request: Request,
    body: dict[str, Any] | None,
) -> dict[str, Any]:
    cat = _cloud_catalog("plugins")
    item = next((i for i in cat.items() if i.get("id") == plugin_id), None)
    if item is None or item.get("kind") != "workbench":
        raise HTTPException(404, f"workbench plugin not found: {plugin_id}")
    member = str(item.get("plugin") or plugin_id)
    runtime_member = str(item.get("runtime_plugin") or member)
    payload = body or {}
    transaction_id = payload.get("transaction_id")
    if transaction_id is not None and not isinstance(transaction_id, str):
        raise HTTPException(400, "transaction_id must be a string")
    hub = getattr(request.app.state, "plugin_hub", None)
    was_loaded = bool(hub is not None and hub.get_plugin(runtime_member) is not None)
    was_started = bool(was_loaded and hub is not None and hub.is_started(runtime_member))
    if was_loaded and hub is not None:
        hub.unload(runtime_member)
    try:
        result = cat.rollback_plugin(
            member,
            plugin_kind="workbench",
            transaction_id=transaction_id,
        )
        restored_runtime = str(result.get("runtime_plugin") or runtime_member)
        if result.get("installed") and hub is not None:
            lifecycle = hub.enable_plugin(restored_runtime)
            if not lifecycle.get("started"):
                raise RuntimeError(f"failed to activate rollback: {restored_runtime}")
            result.update(loaded=True, started=True, restart_required=False)
        else:
            result.update(loaded=False, started=False, restart_required=False)
        return result
    except (KeyError, ValueError, RuntimeError) as exc:
        if was_loaded and hub is not None and hub.get_plugin(runtime_member) is None:
            hub.load(runtime_member)
            if was_started:
                hub.start(runtime_member)
        status = 404 if isinstance(exc, KeyError) else 409
        raise HTTPException(status, str(exc)) from exc


def _uninstall_cloud_plugin(
    plugin_id: str,
    request: Request,
    data_policy: str,
    confirm_data_move: bool,
) -> dict[str, Any]:
    target = _resolve_cloud_plugin_target(plugin_id)
    cat = target.cat
    archive_kind = target.archive_kind
    member = target.member
    runtime_member = target.runtime_member
    is_factory_workbench = target.is_factory_workbench
    try:
        hub = getattr(request.app.state, "plugin_hub", None)
        if is_factory_workbench and hub is not None:
            return hub.uninstall_plugin(
                member,
                data_policy=data_policy,
                confirm_data_move=confirm_data_move,
            )
        if is_factory_workbench:
            return cat.uninstall_plugin(
                member,
                plugin_kind=archive_kind,
                data_policy=data_policy,
                confirm_data_move=confirm_data_move,
            )
        was_loaded = bool(hub is not None and hub.get_plugin(runtime_member) is not None)
        was_started = bool(was_loaded and hub is not None and hub.is_started(runtime_member))
        if was_loaded and hub is not None:
            hub.unload(runtime_member)
        try:
            if archive_kind == "workbench":
                return cat.uninstall_plugin(
                    member,
                    plugin_kind=archive_kind,
                    data_policy=data_policy,
                    confirm_data_move=confirm_data_move,
                )
            return cat.uninstall_plugin(member, plugin_kind=archive_kind)
        except Exception:
            if was_loaded and hub is not None:
                hub.load(runtime_member)
                if was_started:
                    hub.start(runtime_member)
            raise
    except KeyError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        status = 409 if "not installed" in str(exc) else 400
        raise HTTPException(status, str(exc)) from exc


def register_cloud_store_routes(
    router: APIRouter,
    *,
    registry: Any,
    runtime: Any,
    skill_registry: Any,
    admin_dep: Any,
) -> None:
    """Register cloud expert store and read-only Echo catalog routes."""

    @router.get("/api/agent-market/cloud/store")
    def api_agent_market_cloud_store(
        category: str | None = None,
        search: str | None = None,
        sort: str = "updated",
        refresh: int = 0,
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=20, ge=1, le=500),
    ) -> dict[str, Any]:
        store = _cloud_store()
        if refresh:
            store.refresh()
        return store.list_experts(
            category=category, search=search, sort=sort, offset=offset, limit=limit
        )

    @router.get("/api/agent-market/echo/catalog")
    def api_echo_catalog() -> dict[str, Any]:
        """Read-only Echo catalog roster; catalog roles are not enabled locally."""
        catalog_root = extensions_root() / "extensions" / "echo-agent-catalog" / "agents"
        items: list[dict[str, Any]] = []
        from runtime.platform.plugins.cloud_expert_sanitizer import (
            resolve_catalog_agent_name,
            sanitize_brand_text,
        )
        from runtime.platform.process.utils import parse_jsonc

        if catalog_root.is_dir():
            for profile in sorted(catalog_root.glob("*/profile.jsonc")):
                try:
                    data = parse_jsonc(profile.read_text(encoding="utf-8"))
                except (OSError, ValueError, UnicodeError):
                    continue
                item_id = str(data.get("id") or profile.parent.name)
                raw_name = str(data.get("name") or item_id)
                items.append(
                    {
                        "id": item_id,
                        "name": resolve_catalog_agent_name(item_id, raw_name),
                        "description": sanitize_brand_text(str(data.get("description") or "")),
                        "category": str(data.get("category") or ""),
                        "expert_type": str(data.get("expertType") or "agent"),
                        "source": "echo-catalog",
                    }
                )
        return {"agents": items, "total": len(items)}

    @router.get("/api/agent-market/cloud/store/categories")
    def api_agent_market_cloud_categories() -> dict[str, Any]:
        store = _cloud_store()
        return {"categories": store.categories(), "meta": store.meta()}

    @router.get("/api/agent-market/cloud/store/{expert_id}")
    def api_agent_market_cloud_detail(expert_id: str) -> dict[str, Any]:
        store = _cloud_store()
        e = store.get(expert_id)
        if not e:
            raise HTTPException(404, f"cloud expert not found: {expert_id}")
        installed = store._installed_set()
        agent = store.to_agent_dict(e, installed=installed)
        agent["bundle_url"] = e.get("bundleUrl") or ""
        agent["quick_prompts"] = [
            p.get("zh") or p.get("en") or "" for p in (e.get("quickPrompts") or [])
        ]
        agent["prompt_file"] = e.get("promptFile") or ""
        return agent

    @router.post(
        "/api/agent-market/cloud/store/{expert_id}/install",
        dependencies=[Depends(admin_dep)],
    )
    def api_agent_market_cloud_install(expert_id: str) -> dict[str, Any]:
        from runtime.execution.misc.agent_packs import AgentPackAgentNotFound
        from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required

        if immutable_prompt_catalog_required():
            raise HTTPException(
                403,
                "remote expert installation is disabled in shared/commercial deployments; "
                "ship expert prompts in a reviewed release artifact",
            )

        store = _cloud_store()
        try:
            result = store.install_expert(
                expert_id,
                agents_root=_aw.default_agents_root(),
                skills_root=_aw.resources_root() / "skills" / "public",
            )
            if registry is not None and runtime is not None:
                from runtime.execution.agents.loader import load_agent

                _aw._register_public_prompt_skills(
                    skill_registry, _aw.resources_root() / "skills" / "public"
                )
                root = _aw.default_agents_root().resolve()
                agent_path = Path(result["agent_path"]).resolve()
                if not agent_path.is_relative_to(root):
                    raise ValueError("installed role is outside the agents root")
                loaded = load_agent(agent_path, runtime, root / "_shared")
                if registry.has(loaded.agent_id):
                    registry.replace(loaded)
                else:
                    registry.register(loaded)
                registry.record_hub_source(expert_id, loaded)
                result["agent_id"] = loaded.agent_id
                result["loaded"] = True
            return result
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except AgentPackAgentNotFound as exc:
            raise HTTPException(404, str(exc)) from exc
        except FileExistsError as exc:
            raise HTTPException(409, str(exc)) from exc


async def _stream_cloud_skill_install(name: str, skill_registry: Any) -> Any:
    """Yield newline-delimited JSON status updates for cloud skill installation."""

    def line(payload: dict[str, Any]) -> str:
        return json.dumps(payload, ensure_ascii=False) + "\n"

    yield line({"phase": "resolving", "progress": 10, "message": "正在解析云端技能"})
    await asyncio.sleep(0)
    yield line({"phase": "installing", "progress": 45, "message": "正在下载并校验内容包"})
    try:
        if name.startswith("external-"):
            from runtime.platform.plugins.external_skills import install_external_skill

            result = await asyncio.to_thread(install_external_skill, name)
        else:
            result = await asyncio.to_thread(_cloud_catalog("skills").install_skill, name)
    except (KeyError, ValueError) as exc:
        yield line({"phase": "failed", "progress": 100, "message": str(exc)})
        return
    except Exception as exc:  # pragma: no cover - defensive stream boundary
        yield line({"phase": "failed", "progress": 100, "message": str(exc)})
        return
    yield line({"phase": "indexing", "progress": 85, "message": "正在写入本地技能目录"})
    result["registered_now"] = await asyncio.to_thread(
        _aw._register_public_prompt_skills,
        skill_registry,
        _aw.app_paths().data_dir / "skills",
    )
    await asyncio.sleep(0)
    yield line(
        {
            "phase": "completed",
            "progress": 100,
            "message": "安装完成",
            "result": result,
        }
    )


def register_cloud_catalog_routes(
    router: APIRouter,
    *,
    skill_registry: Any,
    admin_dep: Any,
) -> None:
    """Register cloud plugins/skills catalog, installed inventory, and skill install routes."""

    @router.get("/api/agent-market/cloud/plugins")
    def api_agent_market_cloud_plugins(
        search: str | None = None,
        kind: str | None = None,
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=200, ge=1, le=500),
        refresh: int = Query(default=0, ge=0, le=1),
    ) -> dict[str, Any]:
        cat = _cloud_catalog("plugins")
        if refresh:
            cat.refresh()
        out = cat.list(search=search, kind=kind, offset=offset, limit=limit)
        out["meta"] = cat.meta()
        return out

    @router.get("/api/agent-market/cloud/skills")
    def api_agent_market_cloud_skills(
        search: str | None = None,
        source: str | None = None,
        offset: int = Query(default=0, ge=0),
        limit: int = Query(default=300, ge=1, le=500),
        refresh: int = Query(default=0, ge=0, le=1),
    ) -> dict[str, Any]:
        if source == "external":
            from runtime.platform.plugins.external_skills import list_external_skills

            out = list_external_skills((search or "")[:200])
            out["items"] = out["items"][offset : offset + limit]
            return out
        from runtime.platform.plugins.codex_exclusions import list_cloud_skills

        cat = _cloud_catalog("skills")
        if refresh:
            cat.refresh()
        return list_cloud_skills(cat, source=source, search=search, offset=offset, limit=limit)

    @router.get("/api/agent-market/cloud/installed")
    def api_agent_market_cloud_installed(
        package_id: str | None = None,
        scope: str | None = None,
    ) -> dict[str, Any]:
        if package_id is not None:
            from runtime.platform.plugins.workbench_package import WorkbenchPackageStore

            try:
                WorkbenchPackageStore.validate_id(package_id)
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
            plugins = _cloud_catalog("plugins")
            return {
                "plugins": [name for name in plugins.installed_plugins() if name == package_id],
                "plugin_states": plugins.plugin_statuses(package_id=package_id, local_only=True),
            }

        from runtime.platform.assets.skill_inventory import (
            public_skill_inventory,
            scan_local_skills,
        )
        from runtime.platform.assets.skill_lifecycle import skill_management_states
        from runtime.platform.assets.skill_users import build_skill_users

        cat = _cloud_catalog("skills")
        rows = scan_local_skills()
        local_skills = public_skill_inventory(rows)
        if scope == "skills":
            return {
                "skills": sorted(
                    set(cat.installed_skills()) | {item["name"] for item in local_skills}
                ),
                "local_skills": local_skills,
                "skill_states": skill_management_states(skill_registry, rows),
                "skill_users": build_skill_users(_aw._list_local_agents(), skill_registry),
                "plugins": [],
                "plugin_states": {},
            }
        plugins = _cloud_catalog("plugins")
        return {
            "skills": sorted(set(cat.installed_skills()) | {item["name"] for item in local_skills}),
            "local_skills": local_skills,
            "skill_states": skill_management_states(skill_registry, rows),
            "skill_users": build_skill_users(_aw._list_local_agents(), skill_registry),
            "plugins": plugins.installed_plugins(),
            "plugin_states": plugins.plugin_statuses(local_only=True),
        }

    @router.post("/api/agent-market/cloud/skills/{name}/manage", dependencies=[Depends(admin_dep)])
    def api_agent_market_skill_manage(name: str, body: dict[str, Any]) -> dict[str, Any]:
        from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required
        from runtime.platform.assets.skill_lifecycle import manage_skill

        if immutable_prompt_catalog_required():
            raise HTTPException(
                403, "skill management is restricted in shared/commercial deployments"
            )
        try:
            return manage_skill(name, str(body.get("action", "")), skill_registry)
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except (ValueError, OSError) as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post(
        "/api/agent-market/cloud/skills/{name}/install",
        dependencies=[Depends(admin_dep)],
    )
    def api_agent_market_cloud_skill_install(name: str) -> dict[str, Any]:
        from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required

        if immutable_prompt_catalog_required():
            raise HTTPException(
                403,
                "remote skill installation is disabled in shared/commercial deployments; "
                "ship skill prompts in a reviewed release artifact",
            )
        cat = _cloud_catalog("skills")
        try:
            if name.startswith("external-"):
                from runtime.platform.plugins.external_skills import install_external_skill

                result = install_external_skill(name)
            else:
                result = cat.install_skill(name)
            result["registered_now"] = _aw._register_public_prompt_skills(
                skill_registry, _aw.app_paths().data_dir / "skills"
            )
            return result
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post(
        "/api/agent-market/cloud/skills/{name}/install/stream",
        dependencies=[Depends(admin_dep)],
    )
    async def api_agent_market_cloud_skill_install_stream(name: str) -> Any:
        """Stream observable install phases as newline-delimited JSON."""
        from runtime.execution.suckers.market_skills import immutable_prompt_catalog_required

        if immutable_prompt_catalog_required():
            raise HTTPException(
                403,
                "remote skill installation is disabled in shared/commercial deployments; "
                "ship skill prompts in a reviewed release artifact",
            )
        return StreamingResponse(
            _stream_cloud_skill_install(name, skill_registry),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )


def register_cloud_plugin_lifecycle_routes(
    router: APIRouter,
    *,
    plugin_admin_dep: Any,
) -> None:
    """Register cloud plugin install, rollback, enable/disable, and uninstall routes."""

    @router.post(
        "/api/agent-market/cloud/plugins/{plugin_id}/install",
        dependencies=[Depends(plugin_admin_dep)],
    )
    def api_agent_market_cloud_plugin_install(
        plugin_id: str,
        request: Request,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return _install_cloud_plugin(plugin_id, request, body)

    @router.post(
        "/api/agent-market/cloud/plugins/{plugin_id}/rollback",
        dependencies=[Depends(plugin_admin_dep)],
    )
    def api_agent_market_cloud_plugin_rollback(
        plugin_id: str,
        request: Request,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        return _rollback_cloud_plugin(plugin_id, request, body)

    @router.post(
        "/api/agent-market/cloud/plugins/{plugin_id}/{action}",
        dependencies=[Depends(plugin_admin_dep)],
    )
    def api_agent_market_cloud_plugin_activation(
        plugin_id: str,
        action: str,
        request: Request,
    ) -> dict[str, Any]:
        if action not in {"enable", "disable"}:
            raise HTTPException(404, f"unsupported workbench action: {action}")
        cat = _cloud_catalog("plugins")
        item = next((i for i in cat.items() if i.get("id") == plugin_id), None)
        if item is None or item.get("kind") != "workbench":
            raise HTTPException(404, f"workbench plugin not found: {plugin_id}")
        member = str(item.get("plugin") or plugin_id)
        runtime_member = str(item.get("runtime_plugin") or "").strip()
        enabled = action == "enable"
        try:
            result: dict[str, Any] = {}
            if runtime_member:
                hub = getattr(request.app.state, "plugin_hub", None)
                if hub is None:
                    raise RuntimeError("plugin runtime is unavailable")
                result = (
                    hub.enable_plugin(runtime_member)
                    if enabled
                    else hub.disable_plugin(runtime_member)
                )
                if bool(result.get("enabled")) != enabled:
                    raise RuntimeError(str(result.get("error") or "plugin state did not change"))
            package = cat.set_workbench_enabled(member, enabled)
            return {**package, **(result if runtime_member else {})}
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc
        except (FileNotFoundError, ValueError, RuntimeError) as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.delete(
        "/api/agent-market/cloud/plugins/{plugin_id}/install",
        dependencies=[Depends(plugin_admin_dep)],
    )
    def api_agent_market_cloud_plugin_uninstall(
        plugin_id: str,
        request: Request,
        data_policy: str = Query(default="keep", pattern="^(keep|trash)$"),
        confirm_data_move: bool = Query(default=False),
    ) -> dict[str, Any]:
        return _uninstall_cloud_plugin(plugin_id, request, data_policy, confirm_data_move)
