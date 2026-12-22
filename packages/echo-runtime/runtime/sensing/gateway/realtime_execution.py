"""Realtime adapters for the engine-neutral execution supervisor.

Only this host adapter knows about websocket emitters, Turn items and role
drivers. The supervisor can be embedded by other hosts without importing the
gateway. Permissions and subprocess isolation remain inside the existing
execution paths.
"""

from __future__ import annotations

import asyncio
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from runtime.execution.artifact_contracts import HandoffRecorder
from runtime.execution.codex_backend.readiness import CodexReadiness
from runtime.execution.engines import (
    CapabilityRequest,
    EngineId,
    EngineSelectionError,
    ExecutionAdapter,
    ExecutionPhase,
    ExecutionRoute,
    ExecutionSupervisor,
    select_execution_route,
)
from runtime.platform.models import ParsedIntent
from runtime.protocol import ServerMethod, Turn
from runtime.protocol.items import ExecutionSnapshot
from runtime.sensing.gateway.realtime_execution_context import RealtimeExecutionContext

_CODING_PURPOSE = re.compile(
    r"代码|编程|前端|后端|源码|单元测试|接口实现|修复.*(?:报错|错误|漏洞)|"
    r"(?:开发|实现|搭建|构建).*(?:网站|网页|应用|程序|脚本|接口)|"
    r"\b(?:code|coding|debug|refactor|typescript|javascript|python|pytest|"
    r"frontend|backend|bug|repository|unit\s+tests?)\b|"
    r"\b(?:build|implement|develop)\b.*\b(?:app|website|api|script)\b",
    re.IGNORECASE,
)


def is_coding_task(intent: ParsedIntent) -> bool:
    """Use explicit work modes and parsed intent, not an extra model hop."""
    context = intent.user_context or {}
    if intent.intent_type in {"refactor", "debug"}:
        return True
    # The unified General/Design selector describes a work surface. It no
    # longer implies a coding task, even when that surface grants code tools.
    if context.get("agent_mode") in {"develop", "uxui"}:
        return bool(_CODING_PURPOSE.search(intent.raw or intent.normalized_goal or ""))
    # Personal space grants code tools to general/office work too. That
    # capability is not evidence that the user asked for a coding task.
    if context.get("personal_mode") in {"general", "research"}:
        return False
    return (
        context.get("mode") == "code"
        or context.get("capability_mode") == "code"
        or context.get("personal_mode") == "build"
    )


def turn_requires_vision(turn: Turn, intent: ParsedIntent) -> bool:
    """True when the turn carries an image the model is expected to look at.

    Both sources are host-established facts, never a guess at the prompt text:
    the pipeline's parsed modalities, and the attachment metadata the client
    sent with the turn. Prompt wording is deliberately ignored — "look at this"
    with no attachment is not a vision task, and an attached screenshot with no
    words is.
    """
    if "image" in (intent.modalities or ()):
        return True
    blocks = list(getattr(getattr(turn, "params", None), "input", None) or ())
    if not blocks:
        return False
    from runtime.core.cerebrum._loop_context_attachments import (
        _image_blocks_from_attachments,
    )
    from runtime.sensing.gateway.realtime_turn_input import _input_attachments

    image_blocks, _consumed = _image_blocks_from_attachments(_input_attachments(blocks))
    return bool(image_blocks)


def turn_capability_request(turn: Turn, intent: ParsedIntent) -> CapabilityRequest:
    """What this turn structurally needs from its engine.

    Vision is the only signal wired today. Team orchestration is absent on
    purpose: ``coordinated``, ``topology_id`` and ``group_fanout`` all dispatch
    host schedulers, so they are not evidence that the *engine* must orchestrate
    a team — deriving it here would reject the tested OpenCode coordinator path.
    """
    return CapabilityRequest(vision=turn_requires_vision(turn, intent))


def codex_readiness_for_turn(runtime: Any, turn: Turn, agent: Any) -> CodexReadiness:
    from runtime.execution.codex_backend.account import resolve_codex_execution_auth_home
    from runtime.execution.codex_backend.model_profile import CodexModelPreferenceStore
    from runtime.execution.codex_backend.readiness import inspect_codex_readiness
    from runtime.execution.codex_backend.refresh_health import recent_refresh_failure
    from runtime.execution.codex_backend.role_runner import (
        _execution_profile,
        deployment_mode,
        signed_in,
        source_codex_home,
        state_root_for_workspace,
    )
    from runtime.execution.codex_backend.security import CodexSecurityError
    from runtime.execution.codex_backend.types import ConfigurationError
    from runtime.safety.auth.scope import TenantScope

    capabilities = getattr(agent, "capabilities", None)
    if isinstance(capabilities, dict) and capabilities.get("codex_app_server") is False:
        return CodexReadiness(False, "disabled")
    if not turn.execution_workspace_path:
        return CodexReadiness(False, "workspace_required")
    try:
        state_root = state_root_for_workspace(Path(turn.execution_workspace_path))
        actor = getattr(turn.params, "owner_actor_id", None)
        tenant = getattr(turn.params, "tenant_id", None)
        if bool(actor) != bool(tenant):
            return CodexReadiness(False, "principal_unavailable")
        scope = TenantScope(tenant_id=tenant, actor_id=actor) if actor and tenant else None
        preference = CodexModelPreferenceStore(state_root / "model_profile.json").read(scope)

        def auth_source() -> Path | None:
            return resolve_codex_execution_auth_home(
                state_root=state_root,
                scope=scope,
                deployment_mode=deployment_mode(),
                legacy_source_home=source_codex_home(),
                allow_local_principal_inheritance=deployment_mode() == "local",
            )

        profile = _execution_profile(
            runtime._stack,
            agent,
            {},
            preference=preference,
            account_signed_in=signed_in(auth_source),
        )
        return inspect_codex_readiness(
            profile,
            tools_available=getattr(getattr(runtime._stack, "executor", None), "registry", None)
            is not None,
            auth_source=auth_source,
            refresh_failed=lambda: recent_refresh_failure(state_root, scope),
        )
    except ConfigurationError:
        return CodexReadiness(False, "model_incompatible")
    except (CodexSecurityError, OSError, ValueError):
        return CodexReadiness(False, "configuration_unavailable")


def native_model_ready(runtime: Any, turn: Turn) -> bool:
    """Whether Echo's own path has a model for this turn.

    False only when the native dispatcher would hand the turn to the "no LLM
    model configured" router — a new home with an empty catalog. Read-only: a
    catalog stat at most, never a provider call. A stack without such a
    dispatcher keeps the earlier assumption that Echo can answer.
    """
    router = getattr(getattr(getattr(runtime, "_stack", None), "planner", None), "router", None)
    can_answer = getattr(router, "can_answer", None)
    if not callable(can_answer):
        return True
    try:
        return bool(can_answer(getattr(turn.params, "model", None)))
    except Exception:  # noqa: BLE001 - a probe must not fail the turn; keep the Echo route
        return True


_NATIVE_QUOTA_TTL_S = 300.0
_native_quota_lock = threading.Lock()
_native_quota_failed_at: float | None = None
_QUOTA_ERROR_PATTERN = re.compile(
    r"\bhttp[_\s]?429\b|quota\s+exceeded|resource_exhausted|rate[_\s]?limit",
    re.IGNORECASE,
)


def _is_quota_exhausted_error(exc: BaseException) -> bool:
    return bool(_QUOTA_ERROR_PATTERN.search(str(exc)))


def record_native_quota_exhausted(*, now: float | None = None) -> None:
    global _native_quota_failed_at
    with _native_quota_lock:
        _native_quota_failed_at = time.monotonic() if now is None else now


def clear_native_quota_exhausted() -> None:
    global _native_quota_failed_at
    with _native_quota_lock:
        _native_quota_failed_at = None


def recent_native_quota_exhausted(*, now: float | None = None) -> bool:
    global _native_quota_failed_at
    current = time.monotonic() if now is None else now
    with _native_quota_lock:
        if _native_quota_failed_at is None:
            return False
        if current - _native_quota_failed_at >= _NATIVE_QUOTA_TTL_S:
            _native_quota_failed_at = None
            return False
        return True


async def _try_antigravity_auto_route(
    turn: Turn,
    reason: str,
    *,
    required: CapabilityRequest,
    scheduler: dict[str, Any],
) -> ExecutionRoute | None:
    """Offer Antigravity (AGY) to Auto only when it is configured and ready."""
    try:
        from runtime.execution.antigravity_backend import (
            inspect_readiness as inspect_antigravity_readiness,
        )
        from runtime.sensing.gateway.realtime_antigravity_backend import scope_for_turn

        status = await asyncio.to_thread(inspect_antigravity_readiness, scope_for_turn(turn))
        if not status.get("available"):
            return None
        agy = select_execution_route(
            **scheduler, requested_engine=EngineId.ANTIGRAVITY, required=required
        )
    except Exception:  # noqa: BLE001 - optional fallback probe must not break selection
        return None
    return ExecutionRoute(agy.engine, agy.driver, reason)


async def _auto_without_opencode(
    runtime: Any,
    turn: Turn,
    agent: Any,
    reason: str,
    *,
    required: CapabilityRequest,
    scheduler: dict[str, Any],
) -> ExecutionRoute:
    """Where Auto settles when OpenCode cannot take the turn.

    Echo's own models, as before — unless Echo has none (a new home) or just
    hit quota exhaustion while Codex or Antigravity is ready. Still selection
    before any effect, keeping the host's project/team scheduler. Both probes
    read configuration only; no App Server starts.
    """
    native = select_execution_route(**scheduler, requested_engine=EngineId.ECHO, required=required)
    echo = ExecutionRoute(native.engine, native.driver, reason)
    native_ok = await asyncio.to_thread(native_model_ready, runtime, turn)
    quota_down = recent_native_quota_exhausted()
    if native_ok and not quota_down:
        return echo
    fallback_suffix = "native_quota_exhausted" if quota_down else "native_no_model"
    readiness = await asyncio.to_thread(codex_readiness_for_turn, runtime, turn, agent)
    if readiness.available:
        try:
            codex = select_execution_route(
                **scheduler, requested_engine=EngineId.CODEX, required=required
            )
            return ExecutionRoute(codex.engine, codex.driver, f"{reason}:{fallback_suffix}")
        except EngineSelectionError:  # noqa: BLE001 - fall through to Antigravity/Echo probe
            pass
    agy = await _try_antigravity_auto_route(
        turn,
        f"{reason}:{fallback_suffix}:antigravity_fallback",
        required=required,
        scheduler=scheduler,
    )
    return agy or echo


async def _check_antigravity_admission(
    route: ExecutionRoute, turn: Any, requested_model: str | None
) -> ExecutionRoute:
    from runtime.execution.antigravity_backend import (
        inspect_readiness as inspect_antigravity_readiness,
    )
    from runtime.execution.antigravity_backend import (
        resolve_model,
    )
    from runtime.sensing.gateway.realtime_antigravity_backend import scope_for_turn

    status = await asyncio.to_thread(inspect_antigravity_readiness, scope_for_turn(turn))
    if not status["available"]:
        raise EngineSelectionError(
            status["reason"], engine=EngineId.ANTIGRAVITY, reason="unavailable"
        )
    resolve_model(requested_model or getattr(turn.params, "model", None))
    return route


async def _check_dsh_admission(
    route: ExecutionRoute,
    turn: Any,
    requested_model: str | None,
    *,
    requested: str,
    runtime: Any,
    agent: Any,
    required: CapabilityRequest,
    scheduler: dict[str, Any],
) -> ExecutionRoute:
    from runtime.execution.dsh_backend import (
        inspect_readiness as inspect_dsh_readiness,
    )
    from runtime.execution.dsh_backend import (
        resolve_model,
    )
    from runtime.sensing.gateway.realtime_dsh_backend import scope_for_turn

    status = await asyncio.to_thread(inspect_dsh_readiness, scope_for_turn(turn))
    if status["available"]:
        resolve_model(requested_model or getattr(turn.params, "model", None))
        return route
    if requested == "auto":
        return await _auto_without_opencode(
            runtime,
            turn,
            agent,
            f"dsh_{status.get('reason_code') or 'unavailable'}",
            required=required,
            scheduler=scheduler,
        )
    raise EngineSelectionError(status["reason"], engine=EngineId.DSH, reason="unavailable")


async def _check_acp_admission(
    route: ExecutionRoute, turn: Any, requested_model: str | None
) -> ExecutionRoute:
    from runtime.execution.acp_custom_backend import (
        inspect_readiness as inspect_acp_readiness,
    )
    from runtime.execution.acp_custom_backend import resolve_model
    from runtime.sensing.gateway.realtime_acp_backend import scope_for_turn

    status = await asyncio.to_thread(inspect_acp_readiness, scope_for_turn(turn))
    if not status["available"]:
        raise EngineSelectionError(status["reason"], engine=EngineId.ACP, reason="unavailable")
    resolve_model(requested_model or getattr(turn.params, "model", None))
    return route


async def select_turn_execution(
    runtime: Any,
    turn: Turn,
    agent: Any,
    intent: ParsedIntent,
    *,
    project_command: bool,
    group_fanout: bool,
    topology_id: str | None,
    codex_partner: bool,
    reflection_fast_path: bool,
    coordinated: bool = False,
    requested_model: str | None = None,
) -> ExecutionRoute:
    """``requested_model`` is the caller's pick before smart routing rewrote
    ``turn.params.model`` for the native path; external engines run that pick."""
    from runtime.sensing.gateway.realtime_preparation import require_role_connections

    await require_role_connections(turn, agent)
    context = intent.user_context or {}
    if context.get("cowork_group") and any(
        str(member).startswith(("a2a_", "bot_")) for member in context.get("cowork_responders", [])
    ):
        # Host dispatch only: each member owns its backend and credentials.
        return ExecutionRoute(EngineId.ECHO, "group_fanout", "remote_group_member")
    from runtime.sensing.gateway.realtime_execution_node import (
        NODE_LOCATION_REASON,
        node_work_location,
    )

    if node_work_location(context) is not None:
        # The node runs its own installed role and engine; this host only
        # dispatches the task and relays the result.
        return ExecutionRoute(EngineId.ECHO, "execution_node", NODE_LOCATION_REASON)
    from runtime.sensing.gateway.realtime_remote_echo import (
        REMOTE_LOCATION_REASON,
        remote_work_location,
    )

    if remote_work_location(context) is not None:
        # An SSH/WSL connection runs the turn on its own Echo and engine.
        return ExecutionRoute(EngineId.ECHO, "remote_echo", REMOTE_LOCATION_REASON)
    requested = getattr(turn.params, "execution_engine", "auto")
    config = getattr(getattr(runtime, "_stack", None), "config", None)
    default_member = getattr(getattr(config, "execution", None), "member_engine", "echo")
    required = turn_capability_request(turn, intent)
    # The host's project/team scheduler, kept whichever engine Auto settles on.
    scheduler: dict[str, Any] = dict(
        project_command=project_command,
        group_fanout=group_fanout,
        topology_id=topology_id,
        coordinated=coordinated,
    )
    configured_default = (
        EngineId.OPENCODE
        if default_member == "opencode"
        else (EngineId.DSH if default_member == "dsh" else None)
    )
    try:
        route = select_execution_route(
            **scheduler,
            codex_partner=codex_partner,
            reflection_fast_path=reflection_fast_path,
            requested_engine=None if requested == "auto" else EngineId(requested),
            coding_task=is_coding_task(intent),
            coordinator_engine=configured_default,
            default_engine=configured_default,
            required=required,
        )
    except EngineSelectionError as exc:
        if requested != "auto" or exc.reason != "capability_unmet":
            raise
        # Auto routing resolved a path this turn cannot use — typically the
        # text-only OpenCode free path with an image attached. Rebinding here is
        # still selection before any effect, not recovery from a failed engine;
        # an explicit engine choice stays failed-closed above so the user learns
        # why their pick cannot run instead of silently getting another one.
        # Change the model engine while retaining the host's project/team
        # scheduler. A vision fallback must not turn a group task into chat.
        return await _auto_without_opencode(
            runtime,
            turn,
            agent,
            f"capability_unmet:{','.join(exc.unmet)}",
            required=required,
            scheduler=scheduler,
        )
    if route.engine is EngineId.CODEBUDDY:
        from runtime.execution.codebuddy_backend import (
            inspect_readiness as inspect_codebuddy_readiness,
        )
        from runtime.execution.codebuddy_backend import (
            resolve_model,
        )
        from runtime.sensing.gateway.realtime_codebuddy_backend import scope_for_turn

        status = await asyncio.to_thread(inspect_codebuddy_readiness, scope_for_turn(turn))
        if not status["available"]:
            raise EngineSelectionError(
                status["reason"], engine=EngineId.CODEBUDDY, reason="unavailable"
            )
        resolve_model(requested_model or getattr(turn.params, "model", None))
        return route
    if route.engine is EngineId.ANTIGRAVITY:
        return await _check_antigravity_admission(route, turn, requested_model)
    if route.engine is EngineId.DSH:
        return await _check_dsh_admission(
            route,
            turn,
            requested_model,
            requested=requested,
            runtime=runtime,
            agent=agent,
            required=required,
            scheduler=scheduler,
        )
    if route.engine is EngineId.ACP:
        return await _check_acp_admission(route, turn, requested_model)
    if route.engine is EngineId.ECHO:
        return route
    if route.engine is EngineId.OPENCODE:
        from runtime.execution.opencode_backend import (
            can_serve,
        )
        from runtime.execution.opencode_backend import (
            inspect_readiness as inspect_opencode_readiness,
        )
        from runtime.sensing.gateway.realtime_opencode_backend import scope_for_turn

        status = await asyncio.to_thread(inspect_opencode_readiness, scope_for_turn(turn))
        reason_code = status.get("reason_code")
        if status["available"]:
            model = requested_model or getattr(turn.params, "model", None)
            if requested != "auto" or await asyncio.to_thread(can_serve, model):
                return route
            reason_code = "no_model"
        if requested == "auto" and reason_code in {"not_installed", "no_model"}:
            # The desktop installer no longer carries OpenCode, and without a
            # Zen/Go connection or a picked model it has nothing to run (Zen's
            # free models answer only with an OpenCode Zen API Key). Like Codex
            # below, Auto settles on a path this computer has before any
            # effect (keeping the host's project/team scheduler); an explicit
            # OpenCode choice still fails with the engine's own reason.
            return await _auto_without_opencode(
                runtime,
                turn,
                agent,
                f"opencode_{reason_code}",
                required=required,
                scheduler=scheduler,
            )
        raise EngineSelectionError(status["reason"], engine=EngineId.OPENCODE, reason="unavailable")
    readiness = await asyncio.to_thread(codex_readiness_for_turn, runtime, turn, agent)
    if readiness.available:
        return route
    if requested == "auto" and route.reason == "coding_task":
        # This is selection before any effects, not recovery from a failed
        # engine. Explicit Codex choices and operator-selected Codex roles
        # fail closed instead of acquiring a weaker execution path.
        native_ok = await asyncio.to_thread(native_model_ready, runtime, turn)
        if not native_ok or recent_native_quota_exhausted():
            agy = await _try_antigravity_auto_route(
                turn,
                f"codex_unavailable:{readiness.reason}:antigravity_fallback",
                required=required,
                scheduler=scheduler,
            )
            if agy is not None:
                return agy
        return ExecutionRoute(EngineId.ECHO, "react", f"codex_unavailable:{readiness.reason}")
    raise EngineSelectionError(
        f"Codex is unavailable ({readiness.reason}). Configure the Codex engine or select Echo.",
        engine=EngineId.CODEX,
        reason=readiness.reason or "unavailable",
    )


@dataclass(frozen=True, slots=True)
class TurnExecutionRequest:
    intent: ParsedIntent
    text: str
    model: str | None


@dataclass(frozen=True, slots=True)
class _TurnHost:
    runtime: Any
    turn: Turn
    log: Any
    emitter: Any
    provider: Any
    agent: Any
    route: ExecutionRoute
    topology_id: str | None
    context: RealtimeExecutionContext = field(default_factory=RealtimeExecutionContext)


async def _dispatch_host_driver(
    host: _TurnHost, request: TurnExecutionRequest, phase: ExecutionPhase
) -> bool:
    """Dispatch host orchestration separately from model continuations."""
    args = (host.turn, host.log, host.emitter, request.intent)
    driver = host.route.driver_for(phase)
    if driver == "project_os":
        await host.runtime._drive_project_os(
            *args, thread_id=host.turn.thread_id, text=request.text, leader=host.agent
        )
    elif driver == "group_fanout":
        await host.runtime._drive_group_fanout(*args, text=request.text)
    elif driver == "swarm_mesh":
        await host.runtime._drive_swarm_mesh(*args, text=request.text, topology_id=host.topology_id)
    elif driver == "execution_node":
        from runtime.sensing.gateway.realtime_execution_node import drive_execution_node

        await drive_execution_node(host.runtime, *args, text=request.text)
    elif driver == "remote_echo":
        from runtime.sensing.gateway.realtime_remote_echo import drive_remote_echo

        await drive_remote_echo(host.runtime, *args, text=request.text)
    else:
        return False
    return True


@dataclass(frozen=True, slots=True)
class NativeExecutionAdapter:
    host: _TurnHost
    engine = EngineId.ECHO

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            try:
                await self._execute(request, phase)
            except Exception as exc:
                if _is_quota_exhausted_error(exc):
                    record_native_quota_exhausted()
                raise

    async def _execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        h = self.host
        args = (h.turn, h.log, h.emitter, request.intent)
        driver = h.route.driver_for(phase)
        if await _dispatch_host_driver(h, request, phase):
            return
        if driver == "reflection_fast_path":
            await h.runtime._drive_reflection_fast_path(*args, h.agent, model=request.model)
        elif driver == "react":
            await h.runtime._drive_react(*args, h.provider, h.agent, model=request.model)
        else:
            raise ValueError(f"unsupported native driver: {driver}")


@dataclass(frozen=True, slots=True)
class CodexExecutionAdapter:
    host: _TurnHost
    engine = EngineId.CODEX

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        h = self.host
        # Every continuation resumes the same durable Codex thread. Never
        # use the native planner as an implicit verification/failure fallback.
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await h.runtime._drive_codex_app_server(
                h.turn, h.log, h.emitter, request.intent, h.agent, h.provider, text=request.text
            )


@dataclass(frozen=True, slots=True)
class OpenCodeExecutionAdapter:
    host: _TurnHost
    engine = EngineId.OPENCODE

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        from runtime.sensing.gateway.realtime_opencode_backend import drive_opencode

        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await drive_opencode(
                h.runtime,
                h.turn,
                h.log,
                h.emitter,
                request.intent,
                h.agent,
                h.provider,
                text=request.text,
            )


@dataclass(frozen=True, slots=True)
class CodeBuddyExecutionAdapter:
    host: _TurnHost
    engine = EngineId.CODEBUDDY

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        from runtime.sensing.gateway.realtime_codebuddy_backend import drive_codebuddy

        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await drive_codebuddy(
                h.runtime,
                h.turn,
                h.log,
                h.emitter,
                request.intent,
                h.agent,
                h.provider,
                text=request.text,
            )


@dataclass(frozen=True, slots=True)
class AntigravityExecutionAdapter:
    host: _TurnHost
    engine = EngineId.ANTIGRAVITY

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        from runtime.sensing.gateway.realtime_antigravity_backend import drive_antigravity

        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await drive_antigravity(
                h.runtime,
                h.turn,
                h.log,
                h.emitter,
                request.intent,
                h.agent,
                h.provider,
                text=request.text,
            )


@dataclass(frozen=True, slots=True)
class DshExecutionAdapter:
    host: _TurnHost
    engine = EngineId.DSH

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        from runtime.sensing.gateway.realtime_dsh_backend import drive_dsh

        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await drive_dsh(
                h.runtime,
                h.turn,
                h.log,
                h.emitter,
                request.intent,
                h.agent,
                h.provider,
                text=request.text,
            )


@dataclass(frozen=True, slots=True)
class AcpExecutionAdapter:
    host: _TurnHost
    engine = EngineId.ACP

    async def execute(self, request: TurnExecutionRequest, phase: ExecutionPhase) -> None:
        from runtime.sensing.gateway.realtime_acp_backend import drive_acp

        h = self.host
        async with h.context.activate(h.runtime, h.turn, h.agent, request.intent, request.text):
            if await _dispatch_host_driver(h, request, phase):
                return
            await drive_acp(
                h.runtime,
                h.turn,
                h.log,
                h.emitter,
                request.intent,
                h.agent,
                h.provider,
                text=request.text,
            )


def bind_turn_execution(
    runtime: Any,
    turn: Turn,
    log: Any,
    emitter: Any,
    provider: Any,
    agent: Any,
    route: ExecutionRoute,
    *,
    topology_id: str | None = None,
) -> ExecutionSupervisor[TurnExecutionRequest]:
    """Bind an authenticated turn and persist every invocation before dispatch."""

    def read_handoffs() -> tuple[dict[str, Any], ...]:
        return tuple(
            dict(event.payload)
            for event in log.iter_events()
            if event.event == "execution_handoff" and event.thread_id == turn.thread_id
        )

    context = RealtimeExecutionContext(
        approval_provider=provider,
        handoff_recorder=HandoffRecorder(
            lambda receipt: log.execution_handoff(turn.thread_id, turn.id, receipt),
            read_handoffs,
        ),
        trusted_workspace_mode=("code" if route.driver == "project_os" else None),
    )
    if route.engine is EngineId.CODEX:
        from runtime.sensing.gateway.realtime_codex_backend import _turn_timeout_s

        # Preserve Codex's existing operator limit, but start it only once for
        # this host turn instead of granting every continuation a new window.
        context.maximum_duration_s = _turn_timeout_s()
    host = _TurnHost(runtime, turn, log, emitter, provider, agent, route, topology_id, context)
    adapter_by_engine: dict[
        EngineId, Callable[[_TurnHost], ExecutionAdapter[TurnExecutionRequest]]
    ] = {
        EngineId.CODEX: lambda host: CodexExecutionAdapter(host),
        EngineId.OPENCODE: lambda host: OpenCodeExecutionAdapter(host),
        EngineId.CODEBUDDY: lambda host: CodeBuddyExecutionAdapter(host),
        EngineId.ANTIGRAVITY: lambda host: AntigravityExecutionAdapter(host),
        EngineId.DSH: lambda host: DshExecutionAdapter(host),
        EngineId.ACP: lambda host: AcpExecutionAdapter(host),
        EngineId.ECHO: lambda host: NativeExecutionAdapter(host),
    }
    adapter = adapter_by_engine[route.engine](host)

    async def before_invoke(phase: ExecutionPhase, invocation: int) -> None:
        snapshot = ExecutionSnapshot(
            engine=route.engine.value,
            driver=route.driver_for(phase),
            reason=route.reason,
            phase=phase.value,
            invocation=invocation,
        )
        # A failed journal write must prevent engine start; an observable
        # action must not outrun its durable engine/phase coordinate.
        log.turn_updated(
            turn.thread_id,
            turn.id,
            execution=snapshot.model_dump(mode="json"),
            execution_model={
                "engine": route.engine.value,
                "invocation": invocation,
                "model": turn.params.model or "auto",
            }
            if route.engine is not EngineId.ECHO and turn.params is not None
            else None,
            durable=True,
        )
        turn.execution = snapshot
        turn.execution_engine = route.engine.value
        await emitter.notify(
            ServerMethod.TURN_EXECUTION_UPDATED,
            {
                "threadId": turn.thread_id,
                "turnId": turn.id,
                "execution": snapshot.model_dump(mode="json"),
            },
        )

    return ExecutionSupervisor(
        route,
        adapter,
        is_interrupted=lambda: emitter.is_turn_interrupted(turn.id),
        before_invoke=before_invoke,
    )
