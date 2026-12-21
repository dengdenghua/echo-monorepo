"""
Build an agent runtime stack from ``AgentConfig``.

Returns a ``BuiltStack`` containing the planner, executor, registry,
journal, graph runtime, and related runtime services.
"""

from __future__ import annotations

import contextlib
import logging
import os
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable

if TYPE_CHECKING:
    from runtime.adapters.mcp_client import MCPClient
    from runtime.platform.config.schema import MCPServerConfigEntry
    from runtime.sensing.model_router import ModelRouter


from runtime.core.cerebrum import LLMPlanner, StaticPlanner
from runtime.core.cerebrum.planner import Rule
from runtime.core.graph_runtime import GraphRuntime
from runtime.execution.suckers import SkillRegistry
from runtime.execution.tool_engine import ToolExecutor
from runtime.execution.tool_engine.effect_store import EffectStore, SQLiteEffectStore
from runtime.memory.hemolymph import ContextComposer
from runtime.memory.journal import InMemoryJournal, Journal, JSONLJournal
from runtime.platform.models import BudgetSpec, SkillId
from runtime.platform.observability.redactor import Redactor
from runtime.safety.auth import TrustEngine

from ._lazy_planner import DeferredPlanner
from ._mcp_bootstrap import MCPBootstrap
from .schema import AgentConfig

Planner = StaticPlanner | LLMPlanner | DeferredPlanner

_INHERIT_APPROVAL_ROUTER = object()


@runtime_checkable
class StackProtocol(Protocol):
    """Minimal interface that all stack consumers depend on.

    Replaces ``stack: Any`` throughout the codebase so that IDE
    auto-complete and mypy can verify field access.
    """

    config: AgentConfig
    registry: SkillRegistry
    journal: Journal
    immunity: TrustEngine
    executor: ToolExecutor
    runtime: GraphRuntime
    planner: Planner
    mcp_clients: list[Any]
    plugin_hub: Any | None
    approval_router: Any | None
    background_router: Any | None

    @property
    def is_llm_planner(self) -> bool: ...

    def close_mcp_clients(self) -> None: ...


_logger = logging.getLogger(__name__)


NativeLoopDriver = Callable[..., Iterator[tuple[str, Any, Any]]]
_NATIVE_LOOP_DRIVER: NativeLoopDriver | None = None


def register_native_loop_driver(driver: NativeLoopDriver) -> None:
    """Bind an explicit driver without a reverse import from the gateway."""
    global _NATIVE_LOOP_DRIVER
    _NATIVE_LOOP_DRIVER = driver


def ensure_native_loop_driver() -> NativeLoopDriver:
    """Resolve the driver for stack creation and standalone CLI callers."""
    global _NATIVE_LOOP_DRIVER
    if _NATIVE_LOOP_DRIVER is None:
        from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback

        _NATIVE_LOOP_DRIVER = stream_agentic_fallback
    return _NATIVE_LOOP_DRIVER


def _partition_trusted_mcp_servers(
    servers: list[MCPServerConfigEntry],
) -> tuple[list[MCPServerConfigEntry], list[str]]:
    """Separate trust-approved MCP servers from unapproved ones before boot spawn."""
    if not servers:
        return [], []
    from runtime.adapters.mcp_client.trust import get_trust_store

    store = get_trust_store()
    approved: list[MCPServerConfigEntry] = []
    skipped: list[str] = []
    for entry in servers:
        if store.is_approved(entry.name):
            approved.append(entry)
        else:
            skipped.append(entry.name)
            _logger.info(
                "Skipping untrusted MCP server %r at boot — approve in Settings -> MCP to activate",
                entry.name,
            )
    return approved, skipped


@dataclass
class BuiltStack:
    """Complete agent runtime stack for callers to use directly."""

    config: AgentConfig
    registry: SkillRegistry
    journal: Journal
    immunity: TrustEngine
    executor: ToolExecutor
    runtime: GraphRuntime
    planner: Planner
    mcp_clients: list[Any] = field(default_factory=list)
    # Owns asynchronous discovery and closes results arriving after shutdown.
    mcp_bootstrap: MCPBootstrap | None = None
    # Host-owned PluginHub, prepared before automation tool registration.
    # Web composition attaches services to this same owner.
    plugin_hub: Any | None = None
    # Independent host service. External engines must not require a native
    # planner merely to review an escalated tool action.
    approval_router: Any | None = _INHERIT_APPROVAL_ROUTER
    background_router: Any | None = _INHERIT_APPROVAL_ROUTER

    def __getattribute__(self, name: str) -> Any:
        value = object.__getattribute__(self, name)
        if name == "planner" and isinstance(value, DeferredPlanner):
            planner = value.get()
            # Once materialized, preserve the legacy identity of inherited
            # model services. Explicitly injected reviewers remain untouched.
            for service in ("approval_router", "background_router"):
                if object.__getattribute__(self, service) is value.router:
                    object.__setattr__(self, service, planner.router)
            object.__setattr__(self, "planner", planner)
            return planner
        return value

    @property
    def native_router(self) -> Any:
        return getattr(object.__getattribute__(self, "planner"), "router", None)

    def configure_native_planner(self, initialize: Any) -> None:
        planner = object.__getattribute__(self, "planner")
        if isinstance(planner, DeferredPlanner):
            planner.configure(initialize)
        else:
            initialize(planner)

    def peek_native_planner(self) -> Any:
        planner = object.__getattribute__(self, "planner")
        return planner.peek() if isinstance(planner, DeferredPlanner) else planner

    @property
    def native_planner_model(self) -> str | None:
        return getattr(object.__getattribute__(self, "planner"), "planner_model", None)

    def __post_init__(self) -> None:
        if self.approval_router is _INHERIT_APPROVAL_ROUTER:
            self.approval_router = getattr(self.planner, "router", None)
        if self.background_router is _INHERIT_APPROVAL_ROUTER:
            from runtime.execution.model_services import background_model_calls_enabled

            self.background_router = (
                getattr(self.planner, "router", None)
                if background_model_calls_enabled(self)
                else None
            )

    @property
    def is_llm_planner(self) -> bool:
        return isinstance(object.__getattribute__(self, "planner"), (DeferredPlanner, LLMPlanner))

    def close_mcp_clients(self) -> None:
        """graceful shutdown · 逐个 close 长连 MCP client。"""
        if self.mcp_bootstrap is not None:
            self.mcp_bootstrap.close()
        if self.plugin_hub is not None:
            self.plugin_hub.stop_all()
            self.plugin_hub.unload_all()
        for c in self.mcp_clients:
            with contextlib.suppress(Exception):
                c.close()
        self.mcp_clients.clear()


def _in_memory_journal_cap(max_bytes: int | None) -> int:
    """Approximate event cap for the in-memory ring journal (audit R-04).

    The JSONL journal bounds by bytes; the in-memory journal bounds by event
    count. Assume ~1KiB per event (a conservative average for tool args /
    steps), so the default 50MB maps to ~50k events. ``None``/``<=0`` keeps
    the journal unbounded (explicit opt-out).
    """
    if max_bytes is None or max_bytes <= 0:
        return 0
    return max(1_000, int(max_bytes) // 1024)


def build_from_config(
    config: AgentConfig,
    router_factory: Callable[[AgentConfig], Any] | None = None,
) -> BuiltStack:
    """Assemble the complete runtime stack from ``AgentConfig``."""
    # 1. SkillRegistry: always retain the complete local coding surface.
    #    ``enable_web_skills`` controls external-web capability only; it must
    #    not silently remove filesystem writes, shell, git or test tools.
    registry = SkillRegistry()
    from runtime.platform.plugins.automation import prepare_automation_plugins

    plugin_hub = prepare_automation_plugins(registry, enable_web=config.enable_web_skills)
    from runtime.execution.all_skills import register_all, register_local

    if config.enable_web_skills:
        register_all(registry, refresh_prompt_catalog=config.execution.member_engine != "opencode")
    else:
        register_local(registry)
    try:
        from runtime.safety.evolution.runtime_deployment import (
            load_governed_candidate_skills,
        )

        load_governed_candidate_skills(registry)
    except Exception:  # noqa: BLE001 - governed candidates fail closed
        pass

    # 2. MCP servers: one persistent client per configured server, so a tool
    #    call never re-spawns a process. Connecting them is *not* startup work:
    #    each stdio server boots its own Python venv (seconds, 30-120 s timeout
    #    when a command is missing), and the loop used to sit between the app
    #    and uvicorn's bind. Measured 2026-10-22: 15.4 s of a 49 s first launch
    #    was this loop, all of it before ``/readyz`` could answer. The tools
    #    now stream in from a daemon thread; a session that needs one in the
    #    first seconds misses it and finds it on the next turn.
    mcp_clients: list[Any] = []
    approved_mcp_servers, _skipped_mcp_servers = _partition_trusted_mcp_servers(config.mcp_servers)
    mcp_bootstrap = _start_mcp_bootstrap(approved_mcp_servers, registry, mcp_clients)

    # 3. Journal
    # Default-on secret redaction: the journal is the source-of-truth audit log
    # and records tool args/outputs, so run every payload through the redactor
    # before persistence to keep accidental secrets (.env values, keys) off disk.
    journal: Journal
    journal = (
        JSONLJournal(
            config.journal_file,
            max_size_bytes=config.journal_max_bytes,
            redactor=Redactor(),
        )
        if config.journal_file
        else InMemoryJournal(max_events=_in_memory_journal_cap(config.journal_max_bytes))
    )

    # 4. Immunity
    from runtime.safety.auth.attack_memory import AttackMemory

    adaptive = None
    if config.immunity.enable_adaptive:
        from runtime.safety.auth.adaptive_immunity import AdaptiveImmunity

        adaptive = AdaptiveImmunity(
            window_size=config.immunity.adaptive_window_size,
            quarantine_threshold=config.immunity.adaptive_quarantine_threshold,
        )

    immunity = TrustEngine(
        trusted_sources=list(config.immunity.trusted_sources),
        self_whitelist=list(config.immunity.self_whitelist),
        unknown_policy=config.immunity.unknown_policy,
        attack_memory=AttackMemory(
            config.immunity.attack_memory_path,
            threshold=config.immunity.attack_threshold,
            window_s=float(config.immunity.attack_window_seconds),
        ),
        adaptive=adaptive,
    )

    # 5. ToolExecutor
    effect_store = _build_effect_store(config)
    executor = ToolExecutor(
        registry=registry,
        immunity=immunity,
        journal=journal,
        effect_store=effect_store,
    )

    # 6. GraphRuntime
    runtime = GraphRuntime(executor=executor, journal=journal)

    # 7. Planner
    preload_requested = any(
        getattr(config.learn, name)
        for name in (
            "learn_from_journal",
            "learn_memories_from_journal",
            "learn_kg_from_journal",
            "rewrite_from_journal",
            "assess_recipe_from_journal",
        )
    )
    defer_native = (
        config.execution.member_engine == "opencode"
        and config.planner.type == "llm"
        and not config.planner.model.startswith("mock/")
        and config.planner.mock_response is None
        and not preload_requested
        and config.execution.background_model_calls is not True
    )

    def _create_planner() -> Planner:
        if router_factory is not None:
            return _build_planner(
                config,
                registry,
                journal,
                router_factory=router_factory,
            )
        return _build_planner(config, registry, journal)

    planner = (
        DeferredPlanner(_create_planner, config.planner.model)
        if defer_native
        else _create_planner()
    )

    # 8. Optional learning preload: rules and memory patterns.
    if config.learn.learn_from_journal and isinstance(planner, LLMPlanner):
        learn_path = Path(config.learn.learn_from_journal)
        if learn_path.exists():
            learn_journal = JSONLJournal(learn_path)
            planner.learn_from_journal(
                learn_journal,
                min_hits=config.learn.min_hits,
                max_rules=config.learn.max_rules,
            )
    if config.learn.learn_memories_from_journal and isinstance(planner, LLMPlanner):
        mem_path = Path(config.learn.learn_memories_from_journal)
        if mem_path.exists():
            mem_journal = JSONLJournal(mem_path)
            planner.learn_memories_from_journal(mem_journal)
    if config.learn.learn_kg_from_journal and isinstance(planner, LLMPlanner):
        kg_path = Path(config.learn.learn_kg_from_journal)
        if kg_path.exists():
            kg_journal = JSONLJournal(kg_path)
            planner.kg_max_triples = config.learn.kg_max_triples
            # Durable KG: accumulate learned facts into an on-disk store beside
            # the journal so they survive restarts and compound across sessions,
            # rather than being rebuilt in-memory and lost each process.
            planner.enable_persistent_kg(kg_path.parent / "planner_kg.db")
            planner.learn_kg_from_journal(kg_journal)

    # 9. WorkflowRewriter auto-rewrite for the static planner.
    if config.learn.rewrite_from_journal and isinstance(planner, StaticPlanner):
        rw_path = Path(config.learn.rewrite_from_journal)
        if rw_path.exists():
            rw_journal = JSONLJournal(rw_path)
            planner.rewrite_from_journal(
                rw_journal,
                min_confidence=config.learn.rewrite_min_confidence,
                min_severity=config.learn.rewrite_min_severity,
            )

    # 10. RecipeEvaluator è‡ªçœï¼ˆä»… LLM planner å¯ç”¨ï¼‰
    if config.learn.assess_recipe_from_journal and isinstance(planner, LLMPlanner):
        ar_path = Path(config.learn.assess_recipe_from_journal)
        if ar_path.exists():
            ar_journal = JSONLJournal(ar_path)
            planner.assess_recipe_from_journal(ar_journal)

    ensure_native_loop_driver()
    return BuiltStack(
        config=config,
        registry=registry,
        journal=journal,
        immunity=immunity,
        executor=executor,
        runtime=runtime,
        planner=planner,
        mcp_clients=mcp_clients,
        mcp_bootstrap=mcp_bootstrap,
        plugin_hub=plugin_hub,
        approval_router=getattr(planner, "router", None),
    )


def _build_effect_store(config: AgentConfig) -> EffectStore | None:
    settings = config.tool_effects
    if settings.backend == "auto":
        # UI/server startup attaches the app-local SQLite path. Pure library
        # callers remain in-memory unless they opt into an explicit backend.
        return None
    if settings.backend == "sqlite":
        assert settings.sqlite_path is not None
        return SQLiteEffectStore(settings.sqlite_path)
    from runtime.execution.tool_engine.redis_effect_store import RedisEffectStore

    assert settings.redis_url is not None
    return RedisEffectStore.from_url(
        settings.redis_url,
        key_prefix=settings.key_prefix,
        connect_timeout_s=settings.connect_timeout_seconds,
    )


def _build_llm_router(config: AgentConfig) -> ModelRouter:
    """Build the default LLM ``ModelRouter`` from ``config``."""
    from runtime.sensing.model_router import MockModelRouter

    p = config.planner
    router: ModelRouter
    if p.model.startswith("mock/") or p.mock_response is not None:
        router = MockModelRouter(response=p.mock_response)
    elif (
        (getattr(config, "oct", None) and config.oct.enabled)
        and not p.anthropic_api_key
        and not os.environ.get("ANTHROPIC_API_KEY")
        and not os.environ.get("ANTHROPIC_AUTH_TOKEN")
    ):
        from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter
        from runtime.sensing.model_router.live_fallback import LiveCustomModelFallback

        # Self-configured model (custom_models.json) is the fallback so
        # unresolved / guest requests run a real model. When none is
        # configured, a clear "no model configured" error beats the old
        # account fallback's confusing login gate. It follows the file,
        # so a model deleted in Settings stops answering at once.
        router = ModelDispatchRouter(fallback=LiveCustomModelFallback(p.model))
    else:
        from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter
        from runtime.sensing.model_router.live_fallback import LiveCustomModelFallback

        # The packaged desktop app ships a keyless config on purpose. If no
        # anthropic key is configured, fall back to a self-configured model
        # (custom_models.json) or a clear "no model configured" router so the
        # backend still boots offline — the user adds a key from the UI later.
        _has_anthropic_key = bool(
            p.anthropic_api_key
            or os.environ.get("ANTHROPIC_API_KEY")
            or os.environ.get("ANTHROPIC_AUTH_TOKEN")
        )
        if not _has_anthropic_key:
            router = ModelDispatchRouter(fallback=LiveCustomModelFallback(p.model))
        else:
            from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter

            # Wrap the anthropic router in a dispatcher so
            # ``config_router._register`` can attach user-defined model
            # aliases (``claude-mirror`` -> ``claude-sonnet-4-6``) on top.
            # Without this wrap the alias hits the upstream proxy
            # untranslated and gets a 403 "unsupported model type", which is
            # exactly the bug the smoke logs surfaced.
            _base_router = AnthropicModelRouter(
                api_key=p.anthropic_api_key,
                default_model=p.model,
            )
            router = ModelDispatchRouter(fallback=_base_router)
    # Keep execution engine and model source independent.  The dispatcher
    # prefix makes ``chatgpt/<model>`` use the principal's ChatGPT login
    # while the surrounding LLMPlanner/ReAct loop remains Echo-native.
    # Registration itself is keyless and side-effect free; credentials are
    # resolved only when that route is actually selected.
    from runtime.sensing.model_router.chatgpt_subscription_router import (
        ChatGPTSubscriptionModelRouter,
    )
    from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter

    if isinstance(router, ModelDispatchRouter):
        router.register("chatgpt", ChatGPTSubscriptionModelRouter())
    return router


def _build_planner(
    config: AgentConfig,
    registry: SkillRegistry,
    journal: Journal,
    *,
    router_factory: Callable[[AgentConfig], Any] | None = None,
) -> Planner:
    """æŒ‰ config.planner.type åˆ†æ”¯ã€‚"""
    p = config.planner
    default_budget = BudgetSpec(
        tokens=config.budget.max_tokens,
        usd=config.budget.max_usd,
        latency_ms=config.budget.max_latency_ms,
    )

    if p.type == "llm":
        router = router_factory(config) if router_factory is not None else _build_llm_router(config)
        from runtime.core.hearts.gill_pump import GillCache, retrieval_gill_enabled

        gill_cache = None
        if retrieval_gill_enabled():
            gill_cache = GillCache()
        composer = ContextComposer(
            registry=registry,
            journal=journal,
            gill_cache=gill_cache,
        )
        return LLMPlanner(
            router=router,
            registry=registry,
            composer=composer,
            planner_model=p.model,
            default_budget=default_budget,
            max_nodes=p.max_nodes,
            auto_persist_rules_path=config.learn.rules_persist_path,
            auto_persist_memories_path=config.learn.memories_persist_path,
        )

    # static
    return StaticPlanner(
        rules=_default_static_rules(enable_web_skills=config.enable_web_skills),
        default_budget=default_budget,
        fallback_skill=SkillId("list_cwd"),
        auto_persist_rules_path=config.learn.static_rules_persist_path,
    )


def _default_static_rules(*, enable_web_skills: bool) -> list[Rule]:
    """Small safe rule set for StaticPlanner fallback mode."""
    rules: list[Rule] = []
    if enable_web_skills:
        rules.append(
            Rule(
                name="research_web_search",
                intent_types=["query", "task"],
                keywords=[
                    "research",
                    "survey",
                    "search",
                    "lookup",
                    "latest",
                    "news",
                    "调研",
                    "研究",
                    "搜索",
                    "查找",
                    "查询",
                    "资料",
                    "信息",
                    "最新",
                    "新闻",
                ],
                skill_sequence=[SkillId("web_search")],
                node_args_templates=[
                    {"query": "{intent_goal}", "max_results": 5},
                ],
                priority=30,
            )
        )
    rules.append(
        Rule(
            name="default_list",
            intent_types=["query", "task"],
            skill_sequence=[SkillId("list_cwd")],
            priority=0,
        )
    )
    return rules


def _start_mcp_bootstrap(
    servers: list[MCPServerConfigEntry],
    registry: SkillRegistry,
    mcp_clients: list[Any],
) -> MCPBootstrap | None:
    """Connect the configured MCP servers without blocking startup.

    Every entry spawns its own subprocess and then lists its tools: seconds per
    server, and up to ``connect_timeout_ms`` (30 s by default, 120 s for the
    optics entry) when the command is missing. Inline, that delay landed before
    uvicorn could bind — the UI's ``/readyz`` probe and therefore the login
    screen waited on the slowest CAD server. Failed entries are logged, and
    the bootstrap owner closes connections that finish after shutdown.
    """
    if not servers:
        return None
    thread = MCPBootstrap(servers, registry, mcp_clients, _register_mcp_server)
    thread.start()
    return thread


def _register_mcp_server(
    registry: SkillRegistry,
    entry: MCPServerConfigEntry,
    *,
    require_trust: bool = False,
) -> MCPClient | None:
    """Register one MCP server from config and expose its tools as skills.

    Picks the transport from ``entry.transport`` (or an ``entry.url``):

    * ``stdio`` → ``PersistentStdioMCPClient`` (local subprocess server;
      persistent so it isn't re-spawned per skill call, which can exhaust
      file descriptors and PIDs in long-running sessions);
    * ``http`` / ``sse`` → ``HttpMCPClient`` (remote/hosted server — most of
      the public MCP ecosystem: GitHub, Slack, Linear, Notion, ...).

    Returns the client bound to the registered skill handlers. Callers are
    responsible for closing it during process teardown. Failures or a missing
    SDK return ``None``.
    """
    if require_trust:
        from runtime.adapters.mcp_client.trust import get_trust_store

        if not get_trust_store().is_approved(entry.name):
            _logger.info(
                "Skipping untrusted MCP server %r — approve in Settings -> MCP to activate",
                entry.name,
            )
            return None

    from runtime.adapters.mcp_client import (
        HttpMCPClient,
        MCPClientError,
        MCPServerConfig,
        PersistentStdioMCPClient,
        register_mcp_tools_as_skills,
    )
    from runtime.adapters.mcp_client.client import HTTP_AVAILABLE, STDIO_AVAILABLE

    is_remote = entry.transport in ("http", "sse") or bool(entry.url)
    if (is_remote and not HTTP_AVAILABLE) or (not is_remote and not STDIO_AVAILABLE):
        # MCP SDK is not installed; skip instead of crashing.
        return None

    config = MCPServerConfig(
        name=entry.name,
        command=entry.command,
        args=list(entry.args),
        env=dict(entry.env),
        transport=entry.transport,
        url=entry.url,
        headers=dict(entry.headers),
        sandbox_dir=entry.sandbox_dir,
        cwd=entry.cwd,
        timeout_ms=entry.timeout_ms,
    )
    client: MCPClient
    try:
        client = (
            HttpMCPClient(config)
            if is_remote
            else PersistentStdioMCPClient(config, connect_timeout_ms=entry.connect_timeout_ms)
        )
    except MCPClientError:
        return None
    except OSError:
        return None
    try:
        register_mcp_tools_as_skills(registry, client, name_prefix=entry.name_prefix)
    except (MCPClientError, OSError, TypeError, ValueError):
        # Release the client (subprocess / connection) when registration fails.
        # ``IOError`` is an alias of ``OSError`` on supported Python
        # versions; passing a tuple as one suppress argument is both redundant
        # and incorrectly typed (contextlib expects exception classes as
        # separate positional arguments).
        with contextlib.suppress(OSError):
            client.close()
        return None
    return client
