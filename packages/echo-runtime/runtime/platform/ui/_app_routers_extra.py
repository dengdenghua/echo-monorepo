"""Remaining / realtime / plugin / extension router wiring (part 2).

Extracted from ``app.py`` during the god-file reduction (§2.9 of the
navigation map). Mounts ambient-suggestions, remote-backends,
workspace-api, prompts, ambient-scheduler, invariants, journal,
agent-trace, memory, cron, organizations, the realtime WebSocket
gateway, evolution, plugins, plugin-hub, stub, teach-repeat, and
anthropic-compat routers, then loads app extensions.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from runtime.platform.process.paths import app_paths

from ._app_background import stop_on_shutdown
from ._app_context import AppContext
from ._app_routers_extra_sections import (
    mount_ambient_and_remote_routers,
    mount_compat_extensions_and_sync_routers,
    mount_invariants_router,
    mount_prompts_router,
    mount_realtime_gateway_and_permissions,
    mount_trace_memory_and_topology_routers,
    mount_vault_routing_and_plugins_routers,
    mount_workbench_and_a2a_routers,
)


def _plugin_hub_roots() -> tuple[Path, Path]:
    """Return the shared mutable package root and immutable bundled root."""

    return (
        app_paths().data_dir / "plugins",
        Path(__file__).resolve().parents[1] / "plugins" / "bundled",
    )


def _wire_computer_vision(state: Any, stack: Any) -> None:
    """Bind the configured ModelRouter as default vision planner for computer_use_loop."""
    automation_rt = getattr(getattr(state, "registry", None), "automation_runtime", None)
    if automation_rt is None or getattr(automation_rt, "vision_planner", None) is not None:
        return
    router = getattr(stack, "router", None) or getattr(
        getattr(stack, "planner", None), "router", None
    )
    if router is None:
        return
    from runtime.execution.suckers.computer_som import build_uia_grounding_prompt
    from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
    from runtime.platform.plugins.automation import configure_computer_vision

    planner = ModelRouterVisionPlanner(
        router=router,
        grounding=lambda: build_uia_grounding_prompt()[0],
    )
    configure_computer_vision(state.registry, planner, journal=getattr(state, "journal", None))


def _mount_automations_router(app: Any, ctx: AppContext) -> None:
    """Mount Codex-style Agent Automations API and scheduler lifecycle."""

    from runtime.sensing.gateway.automations_router import create_automations_router
    from runtime.sensing.gateway.automations_runner import AutomationExecutor
    from runtime.sensing.gateway.automations_store import AutomationsStore

    store = AutomationsStore()
    executor = AutomationExecutor(
        store,
        lambda: ctx.realtime_runtime,
        allow_local_workspace_access=ctx.allow_local_workspace_access,
    )
    app.include_router(
        create_automations_router(
            store=store,
            executor=executor,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )
    app.state.automations_store = store
    app.state.automations_executor = executor
    app.router.add_event_handler("startup", executor.start)
    app.router.add_event_handler("shutdown", executor.stop)


def _load_startup_plugins(hub: Any) -> list[str]:
    """Settle on-demand plugin state after an upgrade, then load startup plugins.

    Long-tail bundled plugins are installed on demand. The one-time upgrade
    rule (``optional_plugins``) must run before ``load_all`` so a plugin the
    user already relied on is loaded on this very start. A failed migration
    only leaves those plugins available in the store; it never blocks startup.
    """

    log = logging.getLogger(__name__)
    migrate = getattr(hub, "migrate_optional_plugins", None)
    if callable(migrate):
        try:
            kept = migrate()
        except Exception as exc:  # noqa: BLE001 — retried on the next start
            log.warning("On-demand plugin migration failed: %s", exc)
        else:
            if kept:
                log.info("Kept %d previously used on-demand plugins installed: %s", len(kept), kept)
    return hub.load_all()


def _register_plugin_hub_lifecycle(app: Any, hub: Any) -> None:
    """Start loaded plugins with the app and stop their background work cleanly."""

    def _start_plugins() -> None:
        started = hub.start_all()
        logging.getLogger(__name__).info(
            "PluginHub auto-started %d plugins: %s",
            len(started),
            started,
        )

    def _stop_plugins() -> None:
        stopped = hub.stop_all()
        logging.getLogger(__name__).info(
            "PluginHub stopped %d plugins: %s",
            len(stopped),
            stopped,
        )

    app.router.add_event_handler("startup", _start_plugins)
    app.router.add_event_handler("shutdown", _stop_plugins)


def _start_ambient_scheduler(app: Any) -> None:
    """Start periodic LLM-backed ambient suggestions; stop them on shutdown.

    No-op when the flag is off; honors ``ui.ambient_suggestions_interval_sec``.
    """
    try:
        from runtime.memory.skills_lib.ambient_suggestions_scheduler import (
            AmbientSchedulerConfig,
            get_ambient_scheduler,
        )
        from runtime.platform import feature_flags

        scheduler = get_ambient_scheduler()
        stop_on_shutdown(app, "ambient-suggestions-scheduler", scheduler.stop)
        scheduler.start(
            AmbientSchedulerConfig(
                enabled=feature_flags.is_on("ui.ambient_suggestions"),
                interval_sec=max(
                    60,
                    int(feature_flags.value("ui.ambient_suggestions_interval_sec", 21600)),
                ),
            )
        )
    except Exception as _ambs_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "ambient_suggestions_scheduler failed to start: %s",
            _ambs_exc,
        )


def _mount_workspace_api(ctx: AppContext) -> None:
    # ─── Workspace HTTP API (feature-flag gated) ─────────────────────────
    # Entity CRUD uses /api/workspaces; thread manifests use the explicit
    # /api/threads/{thread_id}/workspace route in the complete application.
    # The standalone thread router retains its deprecated legacy info alias.
    try:
        from runtime.sensing.gateway.workspace_api_router import (
            create_workspace_api_router,
        )

        from ._app_workspace_services import ensure_workspace_services

        ensure_workspace_services(ctx)

        ctx.app.include_router(
            create_workspace_api_router(
                workspace_store=ctx.workspace_store,
                lease_store=ctx.workspace_leases,
                file_updates=ctx.workspace_updates,
                registry=ctx.workspace_mounts,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _wsa_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "workspace_api_router failed to mount: %s",
            _wsa_exc,
        )


def _mount_plugin_hub(ctx: AppContext) -> None:
    """Initialize PluginHub, bind host services, and mount plugin hub router."""
    app = ctx.app
    stack = ctx.stack
    state = ctx.state

    # ─── PluginHub (pluggable module architecture) ────────────────
    # Discovers every plugin and imports only manifests marked for startup.
    # Each plugin can register skills, channels, routes, and a
    # frontend config UI via plugin.yaml + ModulePlugin subclass.
    try:
        from runtime.execution.arms.tool_registry import get_tool_registry
        from runtime.execution.suckers.jobs_skills import get_jobs_registry
        from runtime.platform.plugins.plugin_hub import PluginHub
        from runtime.platform.process.composition import build_default_service_bus
        from runtime.safety.hooks import get_global_registry
        from runtime.sensing.gateway.plugin_hub_router import (
            create_plugin_hub_router,
        )

        _service_bus = build_default_service_bus(
            journal=getattr(state, "journal", None),
            event_bus=None,
        )
        app.state.service_bus = _service_bus

        plugin_dir, bundled_plugin_dir = _plugin_hub_roots()
        _automation_runtime = getattr(state.registry, "automation_runtime", None)
        _hub = (
            getattr(stack, "plugin_hub", None)
            or getattr(_automation_runtime, "hub", None)
            or PluginHub(
                plugin_dir=plugin_dir,
                bundled_plugin_dir=bundled_plugin_dir,
                skill_registry=state.registry,
            )
        )
        _hub.bind_host_services(
            channel_manager=ctx.channel_manager,
            fastapi_app=app,
            service_bus=_service_bus,
            tool_registry=get_tool_registry(),
            prompt_registry=getattr(app.state, "prompt_registry", None),
            hook_registry=get_global_registry(),
            jobs_registry=get_jobs_registry(),
        )
        if stack is not None:
            stack.plugin_hub = _hub
        _loaded = _load_startup_plugins(_hub)
        _wire_computer_vision(state, stack)
        if _loaded:
            logging.getLogger(__name__).info(
                "PluginHub loaded %d startup plugins: %s",
                len(_loaded),
                _loaded,
            )
        app.include_router(
            create_plugin_hub_router(
                hub=_hub,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
        app.state.plugin_hub = _hub
        _register_plugin_hub_lifecycle(app, _hub)
    except Exception as _hub_exc:
        logging.getLogger(__name__).warning(
            "PluginHub failed to initialize: %s",
            _hub_exc,
        )


def mount_routers_b(
    ctx: AppContext,
    *,
    journal_path: Any,
) -> None:
    """Mount the remaining routers + realtime gateway + extensions."""
    mount_ambient_and_remote_routers(ctx)
    _mount_workspace_api(ctx)
    mount_prompts_router(ctx)
    _start_ambient_scheduler(ctx.app)
    mount_invariants_router(ctx)
    mount_trace_memory_and_topology_routers(ctx, journal_path=journal_path)
    mount_realtime_gateway_and_permissions(
        ctx,
        mount_automations_fn=_mount_automations_router,
    )
    mount_vault_routing_and_plugins_routers(ctx)
    _mount_plugin_hub(ctx)
    mount_workbench_and_a2a_routers(ctx)
    mount_compat_extensions_and_sync_routers(ctx)
