"""Stack wiring for ``create_app``: schedulers, subagents, thread store, cowork.

Extracted from ``app.py`` during the god-file reduction (§2.1 of the
navigation map). Wires the execution stack onto the shared journal,
starts the optional regeneration / camouflage / auto-trigger
schedulers (and stops them on shutdown), registers ephemeral subagent runners, loads the
project-scoped subagent registry, and builds the thread store + cowork
runtime.
"""

from __future__ import annotations

import contextlib
import logging
from pathlib import Path
from typing import Any

from runtime.execution.model_services import native_model_services
from runtime.platform import feature_flags
from runtime.platform.process.paths import app_paths

from ._app_background import stop_on_shutdown
from ._app_context import AppContext


def _regeneration_scheduler_config(*, require_auth: bool = True) -> Any:
    """Build scheduler config with a cwd-independent runtime data root."""

    from runtime.safety.auth.scope import TenantScope
    from runtime.safety.recovery.scheduler import SchedulerConfig

    learning_scope = None
    if not require_auth and feature_flags.is_on("regeneration.local_single_user_learning"):
        learning_scope = TenantScope(
            tenant_id="legacy:local-operator",
            actor_id="local-operator",
            allow_cross_tenant=True,
        )

    return SchedulerConfig(
        interval_sec=max(60, int(feature_flags.value("regeneration.interval_sec", 600))),
        initial_delay_sec=30,
        output_dir=str(app_paths().data_dir),
        enabled=feature_flags.is_on("regeneration.enabled"),
        learning_scope=learning_scope,
    )


def _start_background_schedulers(ctx: AppContext, *, agent_registry: Any) -> None:
    """Start the regeneration + camouflage schedulers; stop both on shutdown.

    Each stop is registered before its start so a start that raises half-way
    still has its thread reaped when the app shuts down.
    """
    stack = ctx.stack
    try:
        from runtime.safety.recovery.scheduler import get_scheduler

        regeneration = get_scheduler()
        stop_on_shutdown(ctx.app, "regeneration-scheduler", regeneration.stop)
        regeneration.start(
            stack,
            config=_regeneration_scheduler_config(
                require_auth=bool(getattr(ctx, "require_auth", False)),
            ),
            agent_registry=agent_registry,
        )
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "regeneration scheduler failed to start: %s",
            exc,
        )

    # ─── Camouflage scheduler · LLM-driven prompt evolution (opt-in) ──
    try:
        from runtime.safety.experiments.scheduler import (
            CamouflageConfig,
            get_camouflage_scheduler,
        )

        cam_cfg = CamouflageConfig(
            enabled=feature_flags.is_on("camouflage.enabled"),
            interval_sec=max(60, int(feature_flags.value("camouflage.interval_sec", 600))),
            initial_delay_sec=60,
        )
        camouflage = get_camouflage_scheduler()
        stop_on_shutdown(ctx.app, "camouflage-scheduler", camouflage.stop)
        camouflage.start(stack, config=cam_cfg)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "camouflage scheduler failed to start: %s",
            exc,
        )


def _start_evolution_auto_trigger(app: Any, stack: Any, *, agent_registry: Any) -> None:
    """Start the fitness-driven self-evolution trigger; stop it on shutdown."""
    try:
        from runtime.safety.evolution.auto_trigger import (
            AutoTriggerConfig,
            get_auto_trigger,
        )

        trigger = get_auto_trigger()
        stop_on_shutdown(app, "evolution-auto-trigger", trigger.stop)
        trigger.configure_state_path(app_paths().data_dir / "evolution_auto_trigger.json")
        persisted = trigger.load_persisted_overrides()
        enabled = (
            persisted["enabled"]
            if isinstance(persisted.get("enabled"), bool)
            else feature_flags.is_on("evolution.auto_trigger")
        )
        auto_propose = (
            persisted["auto_propose_candidates"]
            if isinstance(persisted.get("auto_propose_candidates"), bool)
            else feature_flags.is_on("evolution.auto_propose_candidates")
        )
        raw_threshold = persisted.get("fitness_threshold")
        fitness_threshold = (
            max(0.1, min(0.95, float(raw_threshold)))
            if isinstance(raw_threshold, (int, float)) and not isinstance(raw_threshold, bool)
            else 0.5
        )
        raw_interval = persisted.get("check_interval_sec")
        check_interval_sec = (
            max(30, min(3600, int(raw_interval)))
            if isinstance(raw_interval, int) and not isinstance(raw_interval, bool)
            else 120
        )
        trigger.start(
            stack,
            AutoTriggerConfig(
                enabled=enabled,
                evolve_dry_run=not auto_propose,
                fitness_threshold=fitness_threshold,
                check_interval_sec=check_interval_sec,
            ),
            agent_registry=agent_registry,
        )
    except Exception as _at_exc:
        logging.getLogger(__name__).debug(
            "evolution auto-trigger not started: %s",
            _at_exc,
        )


def _wire_cowork_runtime(
    stack: Any, _paths: Any, app: Any, thread_store: Any, thread_workspace_root: Path | None
) -> Any:
    cowork_runtime = None
    try:
        from runtime.memory.cowork.runtime import create_cowork_runtime

        cowork_runtime = create_cowork_runtime(
            thread_store=thread_store,
            workspace_root=thread_workspace_root,
            logs_root=_paths.data_dir / "threads",
            enable_runner=stack is not None,
        )
        app.state.cowork_runtime = cowork_runtime
        app.state.cowork_group_store = cowork_runtime.group_store
        app.state.cowork_async_store = cowork_runtime.async_store
        app.state.collaboration_store = cowork_runtime.collaboration_store
        if stack is not None:
            from runtime.execution.suckers.collaboration_skills import register_collaboration_skills

            register_collaboration_skills(stack.executor.registry, cowork_runtime.coordination)
            stack.executor.coordination = cowork_runtime.coordination

        def _reconcile_collaboration_runs() -> None:
            try:
                result = cowork_runtime.collaboration_store.reconcile_expired_collaboration_runs()
                if result.get("interrupted"):
                    logging.getLogger(__name__).info(
                        "cowork collaboration reconciled orphaned runs: %s",
                        result,
                    )
            except Exception as exc:  # noqa: BLE001 — startup remains available for recovery UI
                logging.getLogger(__name__).warning(
                    "cowork collaboration run reconciliation failed: %s",
                    exc,
                )
            try:
                from runtime.sensing.gateway.collaboration_delivery_outbox import (
                    drain_collaboration_delivery_outbox,
                )

                delivery_recovery = (
                    cowork_runtime.collaboration_store.reconcile_collaboration_deliveries()
                )
                delivery_result = drain_collaboration_delivery_outbox(
                    cowork_runtime.collaboration_store,
                    logs_root=_paths.data_dir / "threads",
                    limit=1000,
                )
                if (
                    delivery_recovery.get("reclaimed")
                    or delivery_recovery.get("failed")
                    or delivery_result.get("delivered")
                    or delivery_result.get("deferred")
                ):
                    logging.getLogger(__name__).info(
                        "cowork collaboration delivery recovery: %s / %s",
                        delivery_recovery,
                        delivery_result,
                    )
            except Exception as exc:  # noqa: BLE001 — retain rows for a later retry
                logging.getLogger(__name__).warning(
                    "cowork collaboration delivery recovery failed: %s",
                    exc,
                )

        app.router.add_event_handler("startup", _reconcile_collaboration_runs)
        if (
            stack is not None
            and cowork_runtime.runner_enabled
            and cowork_runtime.runner is not None
        ):

            def _start_cowork_runner() -> None:
                try:
                    recovered = cowork_runtime.async_store.recover_stale_working()
                    if recovered.get("requeued") or recovered.get("failed"):
                        logging.getLogger(__name__).info(
                            "cowork async recovered stale tasks: %s",
                            recovered,
                        )
                    cowork_runtime.start()
                except Exception as exc:  # noqa: BLE001
                    logging.getLogger(__name__).warning(
                        "cowork async runner failed to start: %s",
                        exc,
                    )

            def _stop_cowork_runner() -> None:
                with contextlib.suppress(Exception):
                    cowork_runtime.stop()

            app.router.add_event_handler("startup", _start_cowork_runner)
            app.router.add_event_handler("shutdown", _stop_cowork_runner)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning(
            "cowork runtime failed to initialize: %s",
            exc,
        )
    return cowork_runtime


def _wire_stack_llm_consumers(
    app: Any,
    stack: Any,
    *,
    agent_registry: Any,
) -> None:
    """Attach auxiliary LLM router to deep_evolution, skill_library, web_fetch, and vision."""
    router, default_model = native_model_services(stack)
    if router is None:
        return
    from runtime.execution.auxiliary_models import AuxiliaryModelRouter

    auxiliary_router = AuxiliaryModelRouter(stack, router)
    try:
        from runtime.memory.learning.deep_evolution import set_evolve_router

        set_evolve_router(auxiliary_router, default_model=default_model)
    except (ImportError, AttributeError, TypeError) as exc:
        logging.getLogger(__name__).debug("deep_evolution router skipped: %s", exc)
    _start_evolution_auto_trigger(app, stack, agent_registry=agent_registry)
    try:
        from runtime.memory.skills_lib.skill_library import set_skill_router

        set_skill_router(auxiliary_router, default_model=default_model)
    except (ImportError, AttributeError, TypeError) as exc:
        logging.getLogger(__name__).debug("skill_library router skipped: %s", exc)
    try:
        from runtime.execution.suckers.web_skills import set_web_fetch_router

        set_web_fetch_router(router, default_model=default_model)
    except (ImportError, AttributeError, TypeError) as exc:
        logging.getLogger(__name__).debug("web_fetch router skipped: %s", exc)
    try:
        from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
        from runtime.platform.plugins.automation import configure_computer_vision

        configure_computer_vision(
            stack.executor.registry,
            ModelRouterVisionPlanner.for_host(router, default_model),
            journal=stack.journal,
        )
    except Exception as cul_exc:  # noqa: BLE001
        logging.getLogger(__name__).debug("computer_use_loop not wired: %s", cul_exc)


def _wire_stack_thread_store(
    app: Any,
    state: Any,
    paths: Any,
    journal_path: Any,
) -> tuple[Any, Path, Path]:
    """Create ThreadStateStore, bind it to history skills, and schedule shutdown cleanup."""
    from runtime.memory.threads import ThreadStateStore

    inferred_thread_store_path: Path | None = None
    journal_backing_path = getattr(state.journal, "_path", None)
    if isinstance(journal_backing_path, Path):
        inferred_thread_store_path = journal_backing_path.with_name("threads.jsonl")
        thread_upload_root = journal_backing_path.with_name("thread_uploads")
        thread_workspace_root = journal_backing_path.with_name("workspaces")
    elif isinstance(journal_path, Path):
        inferred_thread_store_path = journal_path.with_name("threads.jsonl")
        thread_upload_root = journal_path.with_name("thread_uploads")
        thread_workspace_root = journal_path.with_name("workspaces")
    else:
        inferred_thread_store_path = paths.threads_path
        thread_upload_root = paths.data_dir / "thread_uploads"
        thread_workspace_root = paths.data_dir / "workspaces"

    per_agent_base = (
        inferred_thread_store_path.parent.parent
        if isinstance(inferred_thread_store_path, Path)
        else None
    )
    try:
        dated_layout = feature_flags.is_on("sessions.dated_layout")
        index_enabled = feature_flags.is_on("sessions.index_enabled")
    except Exception:  # noqa: BLE001 — flags optional; keep store defaults
        dated_layout, index_enabled = False, True
    thread_store = ThreadStateStore(
        per_agent_base=per_agent_base,
        dated_layout=dated_layout,
        index_enabled=index_enabled,
    )
    app.state.thread_store = thread_store
    try:
        from runtime.execution.suckers.history_skill import set_default_thread_store

        set_default_thread_store(thread_store)
    except Exception as exc:  # noqa: BLE001 — skill module optional
        logging.getLogger(__name__).debug("history_skill wiring skipped: %s", exc)

    def _close_thread_store(store: ThreadStateStore = thread_store) -> None:
        try:
            from runtime.execution.suckers import history_skill

            if history_skill._DEFAULT_STORE is store:  # noqa: SLF001
                history_skill.set_default_thread_store(None)
        except Exception as exc:  # noqa: BLE001 — skill module optional
            logging.getLogger(__name__).debug("history_skill teardown skipped: %s", exc)
        with contextlib.suppress(Exception):
            store.close()

    app.router.add_event_handler("shutdown", _close_thread_store)
    return thread_store, thread_upload_root, thread_workspace_root


def wire_stack(
    ctx: AppContext,
    *,
    journal_path: Any,
    subagent_registry: Any,
    agent_registry: Any = None,
) -> None:
    """Populate ctx.thread_store / cowork / subagent / mcp-servers."""
    stack = ctx.stack
    state = ctx.state
    _paths = ctx.paths
    app = ctx.app

    thread_store = None
    thread_upload_root: Path | None = None
    thread_workspace_root: Path | None = None
    _stack_mcp_servers: Any = None
    if stack is not None:
        if getattr(stack, "journal", None) is not state.journal:
            stack.journal = state.journal
        if getattr(getattr(stack, "executor", None), "journal", None) is not state.journal:
            stack.executor.journal = state.journal
        if getattr(getattr(stack, "runtime", None), "journal", None) is not state.journal:
            stack.runtime.journal = state.journal
        if hasattr(getattr(stack, "executor", None), "configure_effect_store"):
            stack.executor.configure_effect_store(_paths.tool_effects_path)

        try:
            from runtime.core.cerebrum.pause_control import get_pause_controller

            pause_controller = get_pause_controller()
            pause_controller.reconcile_realtime_stops(_paths.data_dir / "threads")
            _recovered = pause_controller.recover_from_journal(state.journal)
            if _recovered:
                logging.getLogger(__name__).info(
                    "pause_control: %d stale task(s) recovered from journal",
                    _recovered,
                )
        except (ImportError, AttributeError, TypeError) as exc:
            logging.getLogger(__name__).debug("pause recovery skipped: %s", exc)

        with contextlib.suppress(ImportError, AttributeError, TypeError, OSError):
            feature_flags.configure(app_paths().feature_flags_path)

        _start_background_schedulers(ctx, agent_registry=agent_registry)

        try:
            from runtime.execution.ephemeral_roles import make_host_ephemeral_runner
            from runtime.execution.suckers.ephemeral_agents import set_ephemeral_role_runner

            set_ephemeral_role_runner(make_host_ephemeral_runner(stack))
            if getattr(stack, "is_llm_planner", False):
                _wire_stack_llm_consumers(app, stack, agent_registry=agent_registry)
        except (ImportError, AttributeError, TypeError, OSError) as exc:
            logging.getLogger("runtime.platform.ui.app").warning(
                "ephemeral-role runner wiring failed (%s: %s) · "
                "ephemeral subagent roles will return not-configured",
                type(exc).__name__,
                exc,
            )

        try:
            from runtime.execution.subagents import (
                load_subagent_registry,
                set_subagent_registry,
            )

            _sa_registry = load_subagent_registry(project_root=ctx.project_root)
            set_subagent_registry(_sa_registry)
            if _sa_registry.all_names():
                logging.getLogger("runtime.platform.ui.app").info(
                    "loaded %d subagent definition(s) from .claude/agents/: %s",
                    len(_sa_registry.all_names()),
                    ", ".join(_sa_registry.all_names()),
                )
            _refresh_delegation_catalog(stack)
        except (ImportError, AttributeError, TypeError, OSError) as exc:
            logging.getLogger("runtime.platform.ui.app").warning(
                "subagent registry load failed (%s: %s) · "
                "user-defined subagents will be unavailable",
                type(exc).__name__,
                exc,
            )

        thread_store, thread_upload_root, thread_workspace_root = _wire_stack_thread_store(
            app, state, _paths, journal_path
        )
        _stack_mcp_servers = getattr(getattr(stack, "config", None), "mcp_servers", None)

    if subagent_registry is None:
        try:
            from runtime.execution.subagents import load_subagent_registry

            subagent_registry = load_subagent_registry(project_root=ctx.project_root)
        except (ImportError, AttributeError, TypeError, OSError):
            subagent_registry = None
    try:
        from runtime.execution.subagents import set_subagent_registry

        set_subagent_registry(subagent_registry)
    except (ImportError, AttributeError, TypeError) as exc:
        logging.getLogger(__name__).debug("subagent registry bind skipped: %s", exc)

    cowork_runtime = _wire_cowork_runtime(stack, _paths, app, thread_store, thread_workspace_root)

    ctx.thread_store = thread_store
    ctx.thread_upload_root = thread_upload_root
    ctx.thread_workspace_root = thread_workspace_root
    ctx.cowork_runtime = cowork_runtime
    ctx.stack_mcp_servers = _stack_mcp_servers
    ctx.subagent_registry = subagent_registry


def _refresh_delegation_catalog(stack: Any) -> None:
    """Re-register ``call_agent`` so its description lists the current roles.

    Best effort: the catalog text is advisory, so a refresh failure (or a
    stack without a skill registry) keeps the existing registration instead
    of disabling the persistent runner and Project OS execution with it.
    """
    try:
        from runtime.execution.suckers.delegation_skills import register_delegation_skills

        register_delegation_skills(stack.executor.registry)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger("runtime.platform.ui.app").warning(
            "subagent delegation skill refresh failed (%s: %s) · "
            "continuing with the existing registry",
            type(exc).__name__,
            exc,
        )


def wire_persistent_subagent_runner(ctx: AppContext) -> None:
    """Bind Claude-style persistent subagents to the live execution stack.

    ``wire_stack`` runs before :func:`mount_agents`, so the application agent
    registry is not available there yet.  Project OS and other persistent
    dispatchers use ``runtime.execution.subagents.call_subagent`` and therefore
    need a runner only *after* the agent registry has been mounted. Keeping this
    as a second, explicit wiring phase avoids silently falling back to the
    bridge's ``runner not configured`` error at execution time.

    The runner is retained on this app's context and passed explicitly by
    Project OS. The bridge's process-global slot remains a compatibility
    fallback for older callers. The shutdown hook only clears that fallback
    when it still owns the installed instance, so overlapping app factories
    cannot tear down a newer app's runner.
    """

    stack = ctx.stack
    app = ctx.app
    ctx.subagent_runner = None
    app.state.subagent_runner_ready = False
    if stack is None:
        return

    try:
        from runtime.execution.parallel_agents.stack_runner import (
            make_stack_subagent_runner,
        )
        from runtime.execution.subagents import (
            get_sub_agent_runner,
            set_sub_agent_runner,
        )

        runner = make_stack_subagent_runner(
            stack=stack,
            agent_registry=ctx.agent_registry,
        )
        set_sub_agent_runner(runner)
        _refresh_delegation_catalog(stack)
        ctx.subagent_runner = runner
        app.state.subagent_runner = runner
        app.state.subagent_runner_ready = True

        def _clear_persistent_subagent_runner() -> None:
            if get_sub_agent_runner() is runner:
                set_sub_agent_runner(None)

        app.router.add_event_handler("shutdown", _clear_persistent_subagent_runner)
        logging.getLogger(__name__).info("persistent subagent runner wired to execution stack")
    except (ImportError, AttributeError, TypeError, ValueError) as exc:
        logging.getLogger(__name__).error(
            "persistent subagent runner wiring failed (%s: %s) · "
            "Project OS execution is unavailable",
            type(exc).__name__,
            exc,
        )
