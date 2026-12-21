"""CLI entrypoint for ``echo-ai acp`` (Echo AI running as a standard ACP stdio server)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from runtime.execution.acp_server import AcpServer, AcpTurnContext
from runtime.platform.models import ParsedIntent
from runtime.platform.process.session import Session, session_scope
from runtime.safety.approval.approval_gate import (
    ApprovalDecision,
    ApprovalProvider,
    AutoApproveProvider,
    AutoDenyProvider,
)


class AcpPermissionApprovalProvider(ApprovalProvider):
    """Bridge synchronous Echo tool approval requests to ACP ``session/request_permission``."""

    def __init__(
        self,
        ctx: AcpTurnContext,
        loop: asyncio.AbstractEventLoop,
        *,
        permission_mode: str = "default",
    ) -> None:
        self._ctx = ctx
        self._loop = loop
        self._mode = permission_mode
        self._auto_approve = AutoApproveProvider()
        self._auto_deny = AutoDenyProvider()

    def request(self, req: Any, *, timeout: float = 120.0) -> ApprovalDecision:
        if self._mode == "bypassPermissions":
            return self._auto_approve.request(req)
        if self._mode == "plan":
            return self._auto_deny.request(req)
        if self._ctx.cancelled():
            return ApprovalDecision(approved=False, reason="acp prompt cancelled")
        call_id = f"perm_{id(req):x}"
        fut = asyncio.run_coroutine_threadsafe(
            self._ctx.request_permission(
                call_id=call_id,
                title=str(getattr(req, "tool_name", "tool")),
                raw_input={"argsPreview": str(getattr(req, "args_preview", ""))},
            ),
            self._loop,
        )
        try:
            allowed = bool(fut.result(timeout=timeout))
        except Exception:  # noqa: BLE001 — fail closed when client permission prompt fails
            allowed = False
        return ApprovalDecision(
            approved=allowed,
            reason="acp client approved" if allowed else "acp client declined",
        )


def _configure_stderr_logging() -> None:
    """Keep stdout strictly reserved for ACP JSON-RPC framing."""
    root = logging.getLogger()
    for handler in list(root.handlers):
        stream = getattr(handler, "stream", None)
        if stream is sys.stdout:
            root.removeHandler(handler)
    if not any(getattr(h, "stream", None) is sys.stderr for h in root.handlers):
        root.addHandler(logging.StreamHandler(sys.stderr))


def _parse_mcp_headers(raw_headers: Any) -> dict[str, str]:
    if isinstance(raw_headers, dict):
        return {str(k): str(v) for k, v in raw_headers.items() if str(k).strip()}
    out: dict[str, str] = {}
    if isinstance(raw_headers, list):
        for item in raw_headers:
            if isinstance(item, dict):
                name = str(item.get("name") or "").strip()
                if name:
                    out[name] = str(item.get("value") or "")
    return out


def _mount_acp_mcp_servers(registry: Any, mcp_servers: list[Any]) -> tuple[list[Any], list[str]]:
    """Best-effort mount of host-provided HTTP/SSE MCP servers for one ACP turn."""
    if not mcp_servers:
        return [], []
    from runtime.adapters.mcp_client.bridge import register_mcp_tools_as_skills
    from runtime.adapters.mcp_client.client import HttpMCPClient
    from runtime.adapters.mcp_client.types import MCPServerConfig

    clients: list[Any] = []
    registered_names: list[str] = []
    seen: set[tuple[str, str]] = set()
    log = logging.getLogger(__name__)

    for raw in mcp_servers:
        if not isinstance(raw, dict):
            continue
        srv_type = str(raw.get("type") or "http").strip().lower()
        if srv_type not in {"http", "streamable_http", "sse"}:
            continue
        url = str(raw.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            continue
        raw_name = str(raw.get("name") or "acp").strip() or "acp"
        if (raw_name, url) in seen:
            continue
        seen.add((raw_name, url))
        parsed = urlparse(url)
        if parsed.hostname in {"127.0.0.1", "localhost", "::1"} and not os.environ.get(
            "ECHO_MCP_ALLOW_PRIVATE"
        ):
            os.environ["ECHO_MCP_ALLOW_PRIVATE"] = "1"
        safe_name = re.sub(r"[^0-9A-Za-z_]+", "_", raw_name).strip("_") or "acp"
        cfg = MCPServerConfig(
            name=raw_name,
            transport="sse" if srv_type == "sse" else "http",
            url=url,
            headers=_parse_mcp_headers(raw.get("headers")),
        )
        client = HttpMCPClient(cfg)
        try:
            mounted = register_mcp_tools_as_skills(
                registry,
                client,
                name_prefix=f"mcp__{safe_name}__",
                require_trust=False,
                server_name=raw_name,
            )
            clients.append(client)
            registered_names.extend(mounted)
        except Exception as exc:  # noqa: BLE001 — unreachable/optional MCP server skips cleanly
            log.warning("failed mounting ACP mcpServer %r (%s): %s", raw_name, url, exc)
            with contextlib.suppress(Exception):
                client.close()
    return clients, registered_names


async def _drive_react_acp_turn(
    ctx: AcpTurnContext,
    *,
    stack: Any,
    permission_mode: str,
) -> dict[str, Any]:
    from runtime.cli_code import _CliCodeAgent
    from runtime.core.cerebrum.step_evaluator import build_runtime_step_evaluator
    from runtime.execution.agent_loop import stream_unified_agent_loop

    loop = asyncio.get_running_loop()
    event_queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    provider = AcpPermissionApprovalProvider(ctx, loop, permission_mode=permission_mode)
    model = ctx.session.model if ctx.session.model != "auto" else stack.planner.planner_model
    is_mock = str(model or "").startswith("mock/")
    self_check_reply = getattr(stack, "self_check_reply", None)
    if is_mock and isinstance(self_check_reply, str) and self_check_reply:
        if not ctx.cancelled():
            await ctx.emit_message(self_check_reply)
        return {
            "stopReason": "cancelled" if ctx.cancelled() else "end_turn",
            "usage": ctx.usage,
        }
    agent = _CliCodeAgent(model=model)
    mode_name = "plan" if permission_mode == "plan" else ("chat" if is_mock else "code")
    metadata: dict[str, Any] = {
        "mode": mode_name,
        "workspace_path": str(ctx.session.cwd),
        "model_name": model,
        "permission_mode": permission_mode,
        "attachments": ctx.attachments,
    }
    intent = ParsedIntent(
        raw=ctx.prompt_text,
        intent_type="task",
        normalized_goal=ctx.prompt_text,
        modalities=("image",) if ctx.attachments else (),
        user_context={
            **metadata,
            "metadata": metadata,
            "conversation_messages": list(ctx.session.history[:-1]),
            "attachments": ctx.attachments,
            "auto_approve": permission_mode == "bypassPermissions",
            "disable_auto_orchestration": True,
        },
    )

    def _run_sync() -> None:
        mounted_clients, mounted_skills = _mount_acp_mcp_servers(
            stack.executor.registry, list(ctx.session.mcp_servers or ())
        )
        session = Session(agent=agent, thread_id=ctx.session.session_id, metadata=metadata)
        try:
            with session_scope(session):
                gen = stream_unified_agent_loop(
                    stack,
                    intent,
                    agent=agent,
                    model=model,
                    thread_id=ctx.session.session_id,
                    approval_provider=provider,
                    step_evaluator=None if is_mock else build_runtime_step_evaluator(),
                    planning_mode=permission_mode == "plan",
                    reasoning_effort=ctx.session.effort,
                    force_react=is_mock,
                )
                try:
                    for item in gen:
                        if ctx.cancelled():
                            gen.close()
                            break
                        if isinstance(item, dict):
                            loop.call_soon_threadsafe(event_queue.put_nowait, item)
                finally:
                    with contextlib.suppress(Exception):
                        gen.close()
        finally:
            for skill_name in mounted_skills:
                with contextlib.suppress(Exception):
                    stack.executor.registry.unregister(skill_name)
            for client in mounted_clients:
                with contextlib.suppress(Exception):
                    client.close()
            loop.call_soon_threadsafe(event_queue.put_nowait, None)

    worker = asyncio.create_task(asyncio.to_thread(_run_sync))
    try:
        while True:
            event = await event_queue.get()
            if event is None:
                break
            etype = event.get("type")
            if etype == "thinking_delta":
                await ctx.emit_thought(str(event.get("delta") or ""))
            elif etype == "text_delta":
                await ctx.emit_message(str(event.get("delta") or ""))
            elif etype == "tool_start":
                await ctx.emit_tool_start(
                    str(event.get("tool_call_id") or f"call_{id(event):x}"),
                    str(event.get("tool_name") or event.get("name") or "tool"),
                    event.get("input_preview")
                    if isinstance(event.get("input_preview"), dict)
                    else {},
                )
            elif etype == "tool_end":
                await ctx.emit_tool_end(
                    str(event.get("tool_call_id") or f"call_{id(event):x}"),
                    str(event.get("tool_name") or event.get("name") or "tool"),
                    output=str(event.get("output_preview") or ""),
                    success=bool(event.get("success", True)),
                )
            elif etype == "react_completed":
                receipt = event.get("completion_receipt") or {}
                tokens = receipt.get("tokens") if isinstance(receipt, dict) else None
                if isinstance(tokens, dict):
                    used = int(tokens.get("input_tokens") or 0) + int(
                        tokens.get("output_tokens") or 0
                    )
                    if used > 0:
                        await ctx.emit_usage(used=used)
    finally:
        await worker

    return {
        "stopReason": "cancelled" if ctx.cancelled() else "end_turn",
        "usage": ctx.usage,
    }


_DEFAULT_SELF_ACP_FALLBACK_RESPONSE = (
    "Final Answer: Echo AI (Self ACP) 已通过标准 ACP 协议连通。"
    "当前实例尚未在「设置 → 模型」配置外部 LLM 密钥，现以本地自检模式回复。"
)


def _build_acp_stack(
    *,
    requested_model: str | None,
    mock_response: str | None,
) -> tuple[Any, str]:
    from types import SimpleNamespace

    from runtime.cli_core import _build_stack
    from runtime.execution.suckers.write_skills import register_exec_skill

    explicit_model = (
        requested_model or os.environ.get("ECHO_MODEL") or os.environ.get("ECHO_MODEL_VALUE")
    )
    if mock_response is not None or explicit_model:
        resolved_model = str(explicit_model or "mock/react")
        planner, executor, journal = _build_stack(
            planner_type="llm",
            planner_model=resolved_model,
            mock_response=mock_response,
            allow_untrusted=True,
        )
        register_exec_skill(executor.registry)
        return SimpleNamespace(planner=planner, executor=executor, journal=journal), resolved_model

    custom_router: Any = None
    with contextlib.suppress(ImportError, OSError, ValueError):
        from runtime.sensing.model_router.openai_router import (
            build_fallback_router_from_custom_models,
        )

        custom_router = build_fallback_router_from_custom_models(None)

    if custom_router is not None:
        resolved_model = str(getattr(custom_router, "default_model", None) or "auto")
        planner, executor, journal = _build_stack(
            planner_type="llm",
            planner_model="mock/placeholder",
            mock_response="",
            allow_untrusted=True,
        )
        from runtime.sensing.model_router.dispatch_router import ModelDispatchRouter
        from runtime.sensing.model_router.live_fallback import LiveCustomModelFallback

        planner.planner_model = resolved_model
        planner.router = ModelDispatchRouter(fallback=LiveCustomModelFallback(resolved_model))
        register_exec_skill(executor.registry)
        return SimpleNamespace(planner=planner, executor=executor, journal=journal), resolved_model

    resolved_model = "mock/react"
    planner, executor, journal = _build_stack(
        planner_type="llm",
        planner_model=resolved_model,
        mock_response=_DEFAULT_SELF_ACP_FALLBACK_RESPONSE,
        allow_untrusted=True,
    )
    register_exec_skill(executor.registry)
    self_check_reply = _DEFAULT_SELF_ACP_FALLBACK_RESPONSE.removeprefix("Final Answer:").strip()
    return SimpleNamespace(
        planner=planner,
        executor=executor,
        journal=journal,
        self_check_reply=self_check_reply,
    ), resolved_model


def run_acp_command(args: Any) -> int:
    """Entrypoint for ``echo-ai acp``."""
    _configure_stderr_logging()

    cwd = Path(getattr(args, "cwd", None) or os.getcwd()).expanduser().resolve()
    permission_mode = str(getattr(args, "permission_mode", None) or "default")
    sessions_dir = getattr(args, "sessions_dir", None)
    stack, model = _build_acp_stack(
        requested_model=getattr(args, "model", None),
        mock_response=getattr(args, "mock_response", None),
    )

    async def runner(ctx: AcpTurnContext) -> dict[str, Any]:
        return await _drive_react_acp_turn(
            ctx,
            stack=stack,
            permission_mode=permission_mode,
        )

    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(
            AcpServer.serve_stdio(
                turn_runner=runner,
                default_cwd=cwd,
                default_model=model,
                available_models=[model] if model else None,
                sessions_dir=sessions_dir,
            )
        )
    return 0


def run_cli_acp(
    *,
    stack: Any,
    agent: Any,
    prompt: str,
    model: str,
    thread_id: str,
    metadata: dict[str, Any],
    history: list[dict[str, Any]],
    provider: Any,
    args: Any,
    emit: Any,
) -> Any:
    """Run ``echo-ai code --engine acp`` using a registered custom ACP agent."""
    import json
    from types import SimpleNamespace

    from runtime.cli_execution import cli_execution_boundary
    from runtime.execution.acp_custom_backend import CustomAcpError, resolve_model
    from runtime.execution.acp_custom_roles import stream_role

    request, session = cli_execution_boundary(
        engine="acp",
        agent=agent,
        prompt=prompt,
        thread_id=thread_id,
        metadata=metadata,
        provider=provider,
        args=args,
    )
    selected = resolve_model(model)
    text = prompt
    if history:
        text = (
            "Previous conversation (context only):\n"
            + json.dumps(history, ensure_ascii=False)
            + "\n\nCurrent request:\n"
            + prompt
        )

    async def run() -> Any:
        parts: list[str] = []
        completed = False
        async with contextlib.aclosing(
            stream_role(
                stack,
                agent,
                request=request,
                session=session,
                context=metadata,
                model=selected,
                text=text,
                interrupted=lambda: False,
            )
        ) as stream:
            async for event in stream:
                emit(event)
                if event.get("type") == "text_delta":
                    parts.append(str(event.get("delta") or ""))
                elif event.get("type") == "react_completed":
                    completed = event.get("success") is True
        answer = "".join(parts).strip()
        if not completed or not answer:
            raise CustomAcpError("Custom ACP did not complete an answer.")
        return SimpleNamespace(
            final_answer=answer,
            success=True,
            terminated_reason="completed",
            model=selected,
        )

    return asyncio.run(run())


__all__ = ["AcpPermissionApprovalProvider", "run_acp_command", "run_cli_acp"]
