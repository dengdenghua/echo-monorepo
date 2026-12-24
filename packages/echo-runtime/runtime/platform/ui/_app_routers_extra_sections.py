"""Domain-grouped router mounting helpers for ``_app_routers_extra``."""

from __future__ import annotations

import contextlib
import logging
from collections.abc import Callable
from functools import partial
from pathlib import Path
from typing import Any

from runtime.execution.model_services import native_model_services
from runtime.platform.process.paths import app_paths

from ._app_background import stop_on_shutdown
from ._app_context import AppContext


def mount_ambient_and_remote_routers(ctx: AppContext) -> None:
    """Mount ambient-suggestions and remote-backends routers."""
    app = ctx.app

    # ─── Ambient Suggestions (feature-flag gated) ──────────────────────────
    # Entirely surface-level; if the router fails to mount, the rest
    # of the app is fine.
    try:
        from runtime.sensing.gateway.ambient_suggestions_router import (
            create_ambient_suggestions_router,
        )

        app.include_router(
            create_ambient_suggestions_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _amb_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "ambient_suggestions_router failed to mount: %s",
            _amb_exc,
        )

    # ─── Remote backends (feature-flag gated) ──────────────────────────────
    try:
        from runtime.sensing.gateway.remote_backends_router import (
            create_remote_backends_router,
        )

        app.include_router(
            create_remote_backends_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _rb_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "remote_backends_router failed to mount: %s",
            _rb_exc,
        )


def mount_prompts_router(ctx: AppContext) -> None:
    """Initialize PromptRegistry and mount prompts hot-reload router."""
    app = ctx.app
    # ─── Prompts hot-reload (feature-flag gated) ───────────────────────────
    # Lives at <data>/prompt_templates/ to stay out of the way of the
    # YAML-backed PromptLoader at <repo>/prompts/. New Markdown-based
    # editable templates land here; legacy callers keep using the
    # original loader.
    try:
        from runtime.platform.prompts.registry import PromptRegistry
        from runtime.platform.prompts.seed import seed_if_empty
        from runtime.sensing.gateway.prompts_router import (
            create_prompts_router,
        )

        _prompts_dir = app_paths().data_dir / "prompt_templates"
        _prompt_registry = PromptRegistry(_prompts_dir)
        app.state.prompt_registry = _prompt_registry
        # Auto-install the default templates the first time the
        # server boots against an empty directory. Safe to call on
        # every boot — it's a no-op once any .md exists.
        with contextlib.suppress(Exception):
            seed_if_empty(_prompt_registry)
        # dsh ctx.sessionTitle surface: expose the current session title as
        # the {{ session_title }} prompt variable (best-effort; never fails
        # assembly when no ambient session exists).
        with contextlib.suppress(Exception):
            from runtime.memory.threads.session_title import register_session_title_variable

            register_session_title_variable(
                _prompt_registry,
                store_getter=lambda: getattr(ctx, "thread_store", None),
            )
        app.include_router(
            create_prompts_router(
                _prompt_registry,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _pr_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "prompts_router failed to mount: %s",
            _pr_exc,
        )


def mount_invariants_router(ctx: AppContext) -> None:
    """Mount read-only invariants catalog router."""
    # ─── Invariants catalog ────────────────────────────────────────────────
    # Read-only constitution surface: which rule_ids are enforced
    # by which functions. Walks sys.modules — safe to mount even
    # before subsystems are warmed up.
    try:
        from runtime.sensing.gateway.invariants_router import (
            create_invariants_router,
        )

        ctx.app.include_router(
            create_invariants_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _inv_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "invariants_router failed to mount: %s",
            _inv_exc,
        )


def mount_trace_memory_and_topology_routers(
    ctx: AppContext,
    *,
    journal_path: Any,
) -> None:
    """Mount journal, agent-trace, memory, cron, and topology routers."""
    app = ctx.app
    stack = ctx.stack
    state = ctx.state

    # ─── Journal query index (read-only SQLite view) ───────────────────────
    # Pure read-side optimization — the JSONL writer in journal.py is
    # untouched; this surface lets the UI filter events by type/time/
    # session without scanning gigabytes of jsonl.
    try:
        from runtime.sensing.gateway.journal_router import create_journal_router

        _journal_jsonl: Path | None = None
        _journal_backing = getattr(state.journal, "_path", None)
        if isinstance(_journal_backing, Path):
            _journal_jsonl = _journal_backing
        elif isinstance(journal_path, Path):
            _journal_jsonl = journal_path
        app.include_router(
            create_journal_router(
                default_jsonl_path=_journal_jsonl,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            ),
        )
    except Exception as _jr_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "journal_router failed to mount: %s",
            _jr_exc,
        )

    # ─── Cron settings compatibility API ───────────────────────────────
    # Local memory compatibility API. Keep it before the broad stub router so
    # manual memory editing/search/export is backed by the real local store.
    try:
        from runtime.sensing.gateway.agent_trace_router import (
            create_agent_trace_router,
        )

        _trace_registry = None
        if stack is not None:
            _trace_registry = getattr(
                getattr(stack, "executor", None),
                "registry",
                None,
            )
        _trace_registry = _trace_registry or getattr(state, "registry", None)
        app.include_router(
            create_agent_trace_router(
                store=getattr(state, "trace_store", None),
                db_path=ctx.trace_store_path,
                journal=getattr(state, "journal", None),
                registry=_trace_registry,
                auto_persist_dir=app_paths().data_dir / "forged_skills",
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _trace_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "agent_trace_router failed to mount: %s",
            _trace_exc,
        )

    from runtime.sensing.gateway.memory_router import create_memory_router

    app.include_router(
        create_memory_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )

    try:
        from runtime.sensing.gateway.echo_identity_router import create_echo_identity_router

        app.include_router(
            create_echo_identity_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _identity_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "echo_identity_router failed to mount: %s",
            _identity_exc,
        )

    # Cron settings compatibility API. Keep it before the broad stub router
    # so /api/cron/* is backed by the real local settings store.
    from runtime.sensing.gateway.cron_router import create_cron_router

    app.include_router(
        create_cron_router(
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
        )
    )

    # Organization-level evolution endpoints (team topologies).
    # Fail-soft mount: a missing organization package or a route
    # collision degrades to a warning, never breaks the whole app.
    try:
        from runtime.sensing.gateway.topology_router import (
            create_topology_router,
        )

        app.include_router(
            create_topology_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
                agent_registry=ctx.agent_registry,
            )
        )
    except Exception as _org_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "organizations router failed to mount: %s",
            _org_exc,
        )


def _build_project_os_realtime_hooks(ctx: AppContext, chat_model: Any) -> dict[str, Any]:
    if ctx.project_model_router is None:
        return {}
    try:
        from runtime.projectos.initiation import prepare_proposal
        from runtime.projectos.llm_hooks import DEFAULT_MODEL, create_llm_hooks
        from runtime.projectos.plan_execute import ModelTierConfig

        tier_cfg = ModelTierConfig.from_env(chat_model or DEFAULT_MODEL)
        hooks = create_llm_hooks(
            ctx.project_model_router,
            model=tier_cfg.planner_model,
            planner_model=tier_cfg.planner_model,
            executor_model=tier_cfg.executor_model,
            review_cadence_tasks=tier_cfg.review_cadence_tasks,
            subagent_runner=ctx.subagent_runner,
        )
        hooks["prepare_initiation"] = partial(
            prepare_proposal,
            ctx.project_model_router,
            model=chat_model,
        )
        return hooks
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "projectos llm hooks unavailable for realtime: %s",
            exc,
        )
        return {}


def _build_session_title_service(ctx: AppContext) -> Any:
    if ctx.thread_store is None:
        return None
    try:
        from runtime.sensing.gateway.thread_state_router import build_auto_title_service

        return build_auto_title_service(
            ctx.thread_store,
            model_router=ctx.project_model_router,
        )
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "session title auto-refresh unavailable: %s",
            exc,
        )
        return None


def _create_realtime_runtime(
    ctx: AppContext,
    *,
    logs_root: Path,
    allow_approval_bypass: bool,
) -> Any:
    stack = ctx.stack
    state = ctx.state
    if stack is None:
        from runtime.sensing.gateway.realtime_echo import EchoRuntime

        return EchoRuntime(logs_root=str(logs_root))

    from runtime.memory.threads.compaction import (
        CompactionPolicy,
        compaction_thresholds_for_model,
    )

    _summary_router, _chat_model = native_model_services(stack)
    _thresholds = compaction_thresholds_for_model(_chat_model)
    _compaction_policy = CompactionPolicy(
        trigger_at=_thresholds.trigger_at,
        keep_recent=_thresholds.keep_recent,
        trigger_tokens=_thresholds.trigger_tokens,
        max_summary_chars=4_000,
    )
    _project_os_hooks = _build_project_os_realtime_hooks(ctx, _chat_model)
    _session_titles = _build_session_title_service(ctx)

    _realtime_runtime_kwargs: dict[str, Any] = {
        "stack": stack,
        "agent": None,  # resolved per turn from the registry
        "agent_registry": ctx.agent_registry,
        "logs_root": str(logs_root),
        "policy_path": app_paths().permissions_path,
        "workspace_root": str(ctx.thread_workspace_root or (app_paths().data_dir / "workspaces")),
        "compaction_policy": _compaction_policy,
        "summary_router": _summary_router,
        "thread_store": ctx.thread_store,
        "reflex_router": ctx.reflex_router,
        "trace_store": getattr(state, "trace_store", None),
        "task_supervisor": getattr(state, "task_supervisor", None),
        "allow_client_auto_approve": allow_approval_bypass,
        "allow_local_workspace_access": ctx.allow_local_workspace_access,
        "team_rooms_router": ctx.team_rooms_router,
        "cowork_group_store": (
            getattr(ctx.cowork_runtime, "group_store", None)
            if ctx.cowork_runtime is not None
            else None
        ),
        "collaboration_store": (
            getattr(ctx.cowork_runtime, "collaboration_store", None)
            if ctx.cowork_runtime is not None
            else None
        ),
        "project_store": ctx.project_store,
        "project_os_hooks": _project_os_hooks,
        "subagent_runner": ctx.subagent_runner,
        "session_titles": _session_titles,
    }
    if ctx.kernel is not None:
        return ctx.kernel.create_realtime_runtime(**_realtime_runtime_kwargs)
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime

    return CerebrumRuntime(**_realtime_runtime_kwargs)


def mount_realtime_gateway_and_permissions(
    ctx: AppContext,
    *,
    mount_automations_fn: Callable[[Any, AppContext], None],
) -> None:
    """Mount realtime WebSocket gateway, automations, and permissions routers."""
    app = ctx.app
    stack = ctx.stack
    try:
        from runtime.sensing.gateway.realtime_gateway import RealtimeGateway
        from runtime.sensing.gateway.thread_access import ThreadAccessResolver

        _realtime_logs_root = app_paths().data_dir / "threads"
        _safety_cfg = getattr(getattr(stack, "config", None), "safety", None)
        _allow_approval_bypass = bool(
            getattr(_safety_cfg, "allow_client_approval_bypass", None) or False
        )
        _realtime_thread_access = ThreadAccessResolver(
            thread_store=ctx.thread_store,
            group_store=(
                getattr(ctx.cowork_runtime, "group_store", None)
                if ctx.cowork_runtime is not None
                else None
            ),
            collaboration_store=(
                getattr(ctx.cowork_runtime, "collaboration_store", None)
                if ctx.cowork_runtime is not None
                else None
            ),
            team_rooms_router=ctx.team_rooms_router,
            identity_store=ctx.identity_store,
            allow_anonymous_ownerless=not ctx.require_auth,
        )
        _realtime_runtime = _create_realtime_runtime(
            ctx,
            logs_root=_realtime_logs_root,
            allow_approval_bypass=_allow_approval_bypass,
        )
        _realtime_runtime._thread_access_resolver = _realtime_thread_access  # noqa: SLF001
        _realtime_runtime._thread_store = ctx.thread_store  # noqa: SLF001
        _realtime_runtime._project_store = ctx.project_store  # noqa: SLF001
        _realtime_runtime._cowork_coordination = getattr(ctx.cowork_runtime, "coordination", None)
        _realtime_runtime._identity_store = ctx.identity_store  # noqa: SLF001
        _realtime_runtime._require_auth = ctx.require_auth  # noqa: SLF001

        _realtime_gateway = RealtimeGateway(
            runtime=_realtime_runtime,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            allow_local_workspace_access=ctx.allow_local_workspace_access,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
            allow_client_approval_bypass=_allow_approval_bypass,
            thread_access_resolver=_realtime_thread_access,
        )
        app.include_router(_realtime_gateway.router)
        app.state.realtime_gateway = _realtime_gateway
        ctx.realtime_runtime = _realtime_runtime
        ctx.allow_approval_bypass = _allow_approval_bypass

        async def _drain_realtime_runtime() -> None:
            drain = getattr(_realtime_runtime, "drain_active_turns_for_shutdown", None)
            if drain is None:
                return
            result = await drain(timeout_seconds=3.0)
            if result.get("requested"):
                logging.getLogger(__name__).info(
                    "realtime shutdown drain requested=%s drained=%s remaining=%s",
                    result.get("requested"),
                    result.get("drained"),
                    result.get("remaining"),
                )

        app.router.add_event_handler("shutdown", _drain_realtime_runtime)
        mount_automations_fn(app, ctx)
        from runtime.platform.ui.permissions_router import create_permissions_router

        app.include_router(
            create_permissions_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _rt_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "realtime gateway failed to mount: %s",
            _rt_exc,
        )


def mount_vault_routing_and_plugins_routers(ctx: AppContext) -> None:
    """Mount credential vault, delegation routing, and Codex-compatible plugins routers."""
    app = ctx.app

    # Encrypted Credential Vault REST API (masked previews only; runtime-only secret injection).
    try:
        from runtime.platform.ui.credential_vault_router import (
            create_credential_vault_router,
        )

        app.include_router(
            create_credential_vault_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _vault_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "credential vault router failed to mount: %s",
            _vault_exc,
        )

    # Portable Sovereign Vault (.echovault) export / merge-import API.
    try:
        from runtime.sensing.gateway.vault_portability_router import (
            create_vault_portability_router,
        )

        app.include_router(
            create_vault_portability_router(
                mcp_config_for_tenant=getattr(app.state, "mcp_config_for_tenant", None),
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _vp_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "vault portability router failed to mount: %s",
            _vp_exc,
        )

    # Host-served Echo Mobile LAN APK distribution & OTA endpoint.
    try:
        from runtime.sensing.gateway.mobile_distribution_router import (
            create_mobile_distribution_router,
        )

        app.include_router(create_mobile_distribution_router())
    except Exception as _mob_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "mobile distribution router failed to mount: %s",
            _mob_exc,
        )

    # Remote HTTPS tunnel wizard (/api/remote-access/*) with live beacon updates.
    try:
        import os

        from runtime.sensing.gateway.remote_access_router import create_remote_access_router

        def _sync_beacon_remote_url(new_url: str) -> None:
            coord = getattr(app.state, "tentacle_coordinator", None)
            disc = getattr(coord, "discovery", None)
            if disc is not None and hasattr(disc, "set_remote_url"):
                disc.set_remote_url(new_url)

        _remote_port = int(
            getattr(app.state, "server_port", 0) or os.environ.get("PORT", "8000") or 8000
        )
        app.include_router(
            create_remote_access_router(
                http_port=_remote_port,
                remote_url=os.environ.get("ECHO_REMOTE_ACCESS_URL") or None,
                on_change=_sync_beacon_remote_url,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _ra_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "remote access router failed to mount: %s",
            _ra_exc,
        )

    # Echo delegation routing preferences and budget/risk guardrails REST API.
    try:
        from runtime.platform.ui.delegation_routing_router import (
            create_delegation_routing_router,
        )

        app.include_router(
            create_delegation_routing_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _routing_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "delegation routing router failed to mount: %s",
            _routing_exc,
        )

    # Codex-compatible plugin catalog. Keep it before the broad stub router
    # so the frontend /plugins page shows copied .codex-plugin manifests.
    try:
        from runtime.sensing.gateway.plugins_router import create_plugins_router

        app.include_router(
            create_plugins_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _plugins_exc:
        logging.getLogger(__name__).warning(
            "plugins router failed to mount: %s",
            _plugins_exc,
        )


def mount_workbench_and_a2a_routers(ctx: AppContext) -> None:
    """Mount workbench package, design studio, and A2A routers."""
    app = ctx.app
    state = ctx.state

    try:
        from runtime.sensing.gateway.workbench_packages_router import (
            create_workbench_packages_router,
        )

        app.include_router(
            create_workbench_packages_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _workbench_packages_exc:
        logging.getLogger(__name__).warning(
            "workbench packages router failed to mount: %s",
            _workbench_packages_exc,
        )

    # ─── Design Studio / local ComfyUI bridge ──────────────────
    try:
        from runtime.sensing.gateway.design_studio_router import (
            create_design_studio_router,
        )

        app.include_router(
            create_design_studio_router(
                skill_registry=state.registry,
                project_store=ctx.project_store,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _design_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "design studio router failed to mount: %s",
            _design_exc,
        )

    # ─── A2A remote agent registry (a2a-agents-panel) ─────────────
    try:
        from runtime.sensing.gateway.a2a_router import create_a2a_router
        from runtime.sensing.gateway.a2a_server import mount_a2a_server
        from runtime.sensing.gateway.hotspot_control import stop_hotspot_process

        app.include_router(
            create_a2a_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
        stop_on_shutdown(app, "codex_hotspot", stop_hotspot_process)
        mount_a2a_server(
            app,
            identity_store=ctx.identity_store,
            require_auth=ctx.require_auth,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
            data_dir=app_paths().data_dir,
        )
    except Exception as _a2a_exc:  # noqa: BLE001 — optional surface
        logging.getLogger(__name__).warning(
            "A2A router failed to initialize: %s",
            _a2a_exc,
        )


def mount_compat_extensions_and_sync_routers(ctx: AppContext) -> None:
    """Mount Anthropic compat, app extensions, continuity, trajectory, and sync routers."""
    app = ctx.app
    stack = ctx.stack

    # ─── Anthropic Managed Agents compat layer ──────────────
    try:
        from runtime.sensing.gateway.anthropic_compat import (
            create_anthropic_compat_router,
        )

        if ctx.realtime_runtime is not None and stack is not None:
            try:  # noqa: SIM105
                stack._realtime_runtime = ctx.realtime_runtime  # noqa: SLF001
            except (AttributeError, TypeError):
                pass

        app.include_router(
            create_anthropic_compat_router(
                stack=stack,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
                agent_registry=ctx.agent_registry,
            )
        )
    except Exception as _anth_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "anthropic compat router failed to mount: %s",
            _anth_exc,
        )

    # 扩展点:消费者(企业版/echo-os/mobile)经 ECHO_APP_EXTENSIONS 在此挂
    # 自定义路由,无需 fork agent。未配置则 no-op。见 runtime/platform/extensions.py。
    from runtime.platform.extensions import (
        AppExtensionContext,
        load_app_extensions,
    )

    load_app_extensions(
        app,
        AppExtensionContext(
            identity_store=ctx.identity_store,
            stack=stack,
            agent_registry=ctx.agent_registry,
            jwt_secret=ctx.jwt_secret,
            jwt_issuer=ctx.jwt_issuer,
            jwt_audience=ctx.jwt_audience,
            require_auth=ctx.require_auth,
        ),
    )

    # ─── Cross-device Continuity & Approval Relay ──────────────────
    try:
        from runtime.tentacle.continuity_bus import create_continuity_router

        app.include_router(
            create_continuity_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _cont_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "continuity router failed to mount: %s",
            _cont_exc,
        )

    # ─── Event-Sourced Trajectories & Unified Ecosystem Sync ───────
    try:
        from runtime.execution.trajectory import create_trajectory_router

        app.include_router(
            create_trajectory_router(
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _traj_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "trajectory router failed to mount: %s",
            _traj_exc,
        )

    try:
        from runtime.execution.sync_catalog import create_ecosystem_sync_router

        app.include_router(
            create_ecosystem_sync_router(
                agent_registry=ctx.agent_registry,
                identity_store=ctx.identity_store,
                require_auth=ctx.require_auth,
                jwt_secret=ctx.jwt_secret,
                jwt_issuer=ctx.jwt_issuer,
                jwt_audience=ctx.jwt_audience,
            )
        )
    except Exception as _sync_exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "ecosystem sync router failed to mount: %s",
            _sync_exc,
        )
