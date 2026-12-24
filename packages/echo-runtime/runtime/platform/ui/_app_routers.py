"""System / browser / project / FS / loop / compute router wiring (part 1).

Extracted from ``app.py`` during the god-file reduction (§2.8-§2.9 of
the navigation map). Mounts the system router, control-sessions, browser,
searxng, cookbook, cowork-group, project-os, fs, agent-modes, workspaces,
lsp, loop, task-runs, deployments, index, computer,
completion, parallel-task, uploads, observability, account-usage,
skill-market, meta-skill, apps, agent-world,
registry-consumer, enterprise-assets, and intelligence routers.
"""

from __future__ import annotations

import logging
from typing import Any

from runtime.platform.process.paths import app_paths

from ._app_context import AppContext
from ._app_routers_sections import (
    mount_agent_modes_router,
    mount_capability_and_intelligence_routers,
    mount_compute_routers,
    mount_cowork_group_router,
    mount_execution_and_system_routers,
    mount_loop_router,
    mount_observability_and_usage_routers,
    mount_org_and_lsp_routers,
    mount_projects_router,
    mount_skill_and_agent_market_routers,
    mount_surface_control_routers,
)


def _mark_interrupted_projects(project_store: Any, task_supervisor: Any) -> None:
    try:
        from runtime.projectos.restart_sweep import sweep_projects_interrupted_by_restart

        interrupted_projects = sweep_projects_interrupted_by_restart(
            project_store, task_supervisor=task_supervisor
        )
        if interrupted_projects:
            logging.getLogger(__name__).warning(
                "projectos: %d project(s) were left running by a previous process "
                "and are awaiting an explicit continue: %s",
                len(interrupted_projects),
                ", ".join(item["project_id"] for item in interrupted_projects),
            )
    except Exception:  # noqa: BLE001 - the sweep must never block app wiring
        logging.getLogger(__name__).debug("project restart sweep failed", exc_info=True)


def _initialize_project_store(ctx: AppContext) -> Any:
    from runtime.projectos.store import ProjectStore

    from ._app_project_patrol import mount_project_patrol

    store = ProjectStore()
    ctx.app.state.project_store = store
    _mark_interrupted_projects(store, getattr(ctx.state, "task_supervisor", None))
    mount_project_patrol(ctx.app, store)
    return store


def _workspaces_router_root(ctx: AppContext) -> Any:
    """Use the same workspace root as turn execution and thread storage."""

    return ctx.thread_workspace_root or (app_paths().data_dir / "workspaces")


def _mount_thread_workspace_router(ctx: AppContext) -> None:
    try:
        from runtime.sensing.gateway.workspaces_router import create_workspaces_router

        ctx.app.include_router(
            create_workspaces_router(
                # The execution stack derives this root from the active
                # journal. Artifact listing/preview must read from that exact
                # location; app_paths() may point at an appliance data dir
                # while turns are writing into a project-local journal.
                workspace_root=_workspaces_router_root(ctx),
                include_legacy_info_route=False,
                thread_store=ctx.thread_store,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _workspace_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "workspaces router failed to mount: %s",
            _workspace_exc,
        )


def _project_collaboration_services(ctx: AppContext) -> dict[str, Any]:
    """Keep project endpoints on the application collaboration transport/stores."""
    return {
        "group_store": getattr(ctx.cowork_runtime, "group_store", None),
        "collaboration_store": getattr(ctx.cowork_runtime, "collaboration_store", None),
        "team_rooms_router": ctx.team_rooms_router,
        "thread_store": ctx.thread_store,
        "shared_bus": ctx.shared_realtime,
    }


def _mount_bot_bridge_router(ctx: AppContext, project_store: Any) -> None:
    from runtime.sensing.gateway.group_bot_bridge_router import create_group_bot_bridge_router

    cowork = ctx.cowork_runtime
    ctx.app.include_router(
        create_group_bot_bridge_router(
            store=getattr(cowork, "group_store", None) if cowork is not None else None,
            async_store=getattr(cowork, "async_store", None) if cowork is not None else None,
            collaboration_store=(
                getattr(cowork, "collaboration_store", None) if cowork is not None else None
            ),
            team_rooms_router=ctx.team_rooms_router,
            team_tasks_router=ctx.team_tasks_router,
            runtime=cowork,
            project_store=project_store,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )


def _mount_visuals_router(ctx: AppContext) -> None:
    from runtime.sensing.gateway.visuals_router import create_visuals_router

    ctx.app.include_router(
        create_visuals_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )


def _mount_assistant_activity_router(ctx: AppContext, collaboration_store: Any) -> None:
    try:
        from runtime.sensing.gateway.task_runs_router import create_task_runs_router

        ctx.app.include_router(
            create_task_runs_router(
                supervisor=getattr(ctx.state, "task_supervisor", None),
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _task_runs_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "task runs router failed to mount: %s",
            _task_runs_exc,
        )

    from runtime.sensing.gateway.assistant_activity_router import create_assistant_activity_router

    ctx.app.include_router(
        create_assistant_activity_router(
            supervisor=getattr(ctx.state, "task_supervisor", None),
            project_store=ctx.project_store,
            collaboration_store=collaboration_store,
            thread_store=ctx.thread_store,
            group_store=getattr(ctx.cowork_runtime, "group_store", None),
            team_rooms_router=ctx.team_rooms_router,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )
    from runtime.sensing.gateway.assistant_control_router import (
        create_assistant_control_router,
    )

    ctx.app.include_router(
        create_assistant_control_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )
    try:
        from runtime.sensing.gateway.cross_device_tasks_router import (
            create_cross_device_tasks_router,
        )

        ctx.app.include_router(
            create_cross_device_tasks_router(
                supervisor=getattr(ctx.state, "task_supervisor", None),
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _cross_tasks_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "cross_device_tasks_router failed to mount: %s",
            _cross_tasks_exc,
        )
    try:
        from runtime.sensing.gateway.proactive_events_router import (
            create_proactive_events_router,
        )

        ctx.app.include_router(
            create_proactive_events_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _proactive_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "proactive_events_router failed to mount: %s",
            _proactive_exc,
        )
    try:
        from runtime.sensing.gateway.personalization_router import (
            create_personalization_router,
        )

        ctx.app.include_router(
            create_personalization_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _pers_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "personalization_router failed to mount: %s",
            _pers_exc,
        )
    from runtime.sensing.gateway.smart_team_router import create_smart_team_router

    ctx.app.include_router(
        create_smart_team_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )


def _mount_fs_router(ctx: AppContext) -> None:
    # Local loopback users can choose a directory before creating a thread.
    # Shared deployments keep the authenticated, managed-thread boundary.
    from runtime.sensing.gateway.fs_router import create_fs_router

    from ._app_workspace_services import ensure_workspace_services

    ensure_workspace_services(ctx)

    ctx.app.include_router(
        create_fs_router(
            thread_store=ctx.thread_store,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            allow_local_workspace_access=ctx.allow_local_workspace_access,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
            workspace_root=ctx.thread_workspace_root,
            workspace_store=ctx.workspace_store,
            lease_store=ctx.workspace_leases,
            mount_registry=ctx.workspace_mounts,
            file_updates=ctx.workspace_updates,
            require_remote_flag=True,
        )
    )


def mount_routers_a(
    ctx: AppContext,
    *,
    journal_path: Any,
) -> None:
    """Mount the first group of routers; set ctx.project_store / project_model_router."""
    del journal_path
    collaboration_store = mount_execution_and_system_routers(ctx)
    _mount_visuals_router(ctx)
    mount_surface_control_routers(ctx)

    # ─── Project OS store · shared by the project-mode auto-bind below and the
    # projects_router, so a project created by switching a thread to project
    # mode is the same store the workbench 项目 tab reads from.
    project_store = _initialize_project_store(ctx)
    bind_team_project_store = getattr(ctx.team_rooms_router, "bind_project_store", None)
    if callable(bind_team_project_store):
        bind_team_project_store(project_store)

    mount_cowork_group_router(ctx, project_store)
    _mount_bot_bridge_router(ctx, project_store)
    mount_projects_router(ctx, project_store, _project_collaboration_services(ctx))

    # ─── FS router · extracted to fs_router.py ─────────
    _mount_fs_router(ctx)
    mount_agent_modes_router(ctx)
    _mount_thread_workspace_router(ctx)
    mount_org_and_lsp_routers(ctx)
    mount_loop_router(ctx)
    _mount_assistant_activity_router(ctx, collaboration_store)
    mount_compute_routers(ctx)
    mount_observability_and_usage_routers(ctx)
    mount_skill_and_agent_market_routers(ctx)
    mount_capability_and_intelligence_routers(ctx)
