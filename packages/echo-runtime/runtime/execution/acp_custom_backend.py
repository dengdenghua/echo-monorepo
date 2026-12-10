"""Generic Custom ACP backend runner executing user-registered ACP stdio agents."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import logging
import os
from collections.abc import AsyncIterator, Callable, Sequence
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.execution.acp_capabilities import AcpWorkspaceCapabilities
from runtime.execution.acp_client import AcpClient, AcpError, acp_http_mcp_server
from runtime.execution.acp_custom_registry import (
    CustomAcpEngine,
    CustomAcpRegistry,
    build_engine_env,
    classify_acp_error,
    inspect_engine_readiness,
    resolve_engine_executable,
)
from runtime.execution.acp_session_pool import AcpPoolKey, AcpSessionPool
from runtime.execution.dsh_events import AcpEventReducer
from runtime.execution.host_mcp_connection import HostMCPConnection

CUSTOM_ACP_DEFAULT_CONTEXT_WINDOW = 128_000
_logger = logging.getLogger(__name__)


class CustomAcpError(RuntimeError):
    """Error raised when a custom ACP agent cannot start or complete a turn."""

    def __init__(self, message: str, *, code: str = "acp_error", raw_detail: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.raw_detail = raw_detail


def parse_acp_selection(selection: str | None) -> tuple[str | None, str | None]:
    """Parse ``acp/<engine_id>`` or ``acp/<engine_id>:<model>`` into ``(engine_id, model)``."""
    raw = str(selection or "").strip()
    if not raw or raw == "auto":
        return None, None
    if not raw.startswith("acp/"):
        raise CustomAcpError("请选择已注册的自定义 ACP 引擎，或使用默认引擎。")
    remainder = raw.removeprefix("acp/").strip()
    if not remainder:
        raise CustomAcpError("自定义 ACP 模型标识不能为空。")
    if ":" in remainder:
        eng_id, model_name = remainder.split(":", 1)
        return eng_id.strip().lower(), model_name.strip() or None
    return remainder.lower(), None


def _effective_engines(registry: CustomAcpRegistry | None = None) -> list[CustomAcpEngine]:
    """Combine user-defined ACP entries with store-installed ACP engines.

    Isolated registries passed explicitly in tests bypass store autodiscovery.
    """
    reg = registry or CustomAcpRegistry()
    entries = reg.list_engines()
    if registry is not None:
        return entries
    from runtime.execution.engine_packages.acp_catalog import resolved_managed_acp_entries

    by_id = {item.id: item for item in entries}
    merged = list(entries)
    for managed in resolved_managed_acp_entries():
        if managed.id not in by_id:
            merged.append(managed)
    return merged


def _find_effective_engine(
    engine_id: str, registry: CustomAcpRegistry | None = None
) -> CustomAcpEngine | None:
    target = engine_id.strip().lower()
    for item in _effective_engines(registry):
        if item.id == target:
            return item
    return None


def _ready_engines(registry: CustomAcpRegistry | None = None) -> list[CustomAcpEngine]:
    out: list[CustomAcpEngine] = []
    for item in _effective_engines(registry):
        if inspect_engine_readiness(item)["available"]:
            out.append(item)
    return out


def resolve_model(selection: str | None, *, registry: CustomAcpRegistry | None = None) -> str:
    eng_id, model_name = parse_acp_selection(selection)
    if eng_id is None:
        return "auto"
    entry = _find_effective_engine(eng_id, registry)
    if entry is None:
        raise CustomAcpError(f"未找到自定义 ACP 引擎: {eng_id}")
    return f"acp/{entry.id}:{model_name}" if model_name else f"acp/{entry.id}"


def resolve_custom_engine(
    selection: str | None, *, registry: CustomAcpRegistry | None = None
) -> tuple[CustomAcpEngine, str | None]:
    eng_id, model_name = parse_acp_selection(selection)
    if eng_id is not None:
        entry = _find_effective_engine(eng_id, registry)
        if entry is None:
            raise CustomAcpError(f"未找到自定义 ACP 引擎: {eng_id}")
        readiness = inspect_engine_readiness(entry)
        if not readiness["available"]:
            raise CustomAcpError(str(readiness["reason"] or "自定义 ACP 引擎不可用"))
        return entry, model_name
    candidates = _ready_engines(registry)
    if not candidates:
        raise CustomAcpError("尚未配置可用的自定义 ACP 引擎，请先在 HUB「执行引擎」添加。")
    return candidates[0], None


def inspect_readiness(
    scope: Any = None, *, registry: CustomAcpRegistry | None = None
) -> dict[str, Any]:
    del scope
    if os.environ.get("ECHO_DEPLOYMENT_MODE", "local").strip().lower() != "local":
        return {
            "available": False,
            "reason_code": "local_only",
            "reason": "自定义 ACP 引擎目前仅支持本机模式。",
            "engines": [],
            "ready_count": 0,
            "total_count": 0,
        }
    reg = registry or CustomAcpRegistry()
    all_entries = _effective_engines(registry)
    public_entries = [reg.public_dict(item) for item in all_entries]
    ready_entries = [item for item in public_entries if item["available"]]
    if not all_entries:
        return {
            "available": False,
            "reason_code": "not_configured",
            "reason": "请先在 HUB「应用」的执行引擎中安装或添加至少一个 ACP 引擎。",
            "engines": public_entries,
            "ready_count": 0,
            "total_count": 0,
        }
    if not ready_entries:
        first_reason = public_entries[0].get("reason") or "已配置的自定义 ACP 引擎当前不可用。"
        return {
            "available": False,
            "reason_code": "unavailable",
            "reason": str(first_reason),
            "engines": public_entries,
            "ready_count": 0,
            "total_count": len(all_entries),
        }
    return {
        "available": True,
        "reason_code": None,
        "reason": None,
        "engines": public_entries,
        "ready_count": len(ready_entries),
        "total_count": len(all_entries),
    }


def model_catalog(*, registry: CustomAcpRegistry | None = None) -> list[str]:
    out: list[str] = []
    for item in _ready_engines(registry):
        out.append(item.id)
        for sub in item.discovered_models:
            if sub and sub not in {"auto", "mock/react"}:
                out.append(f"{item.id}:{sub}")
    return out


def model_capabilities(*, registry: CustomAcpRegistry | None = None) -> dict[str, dict[str, Any]]:
    caps: dict[str, dict[str, Any]] = {}
    for item in _ready_engines(registry):
        efforts = list(item.discovered_efforts)
        caps[item.id] = {
            "display_name": item.name,
            "context_window": CUSTOM_ACP_DEFAULT_CONTEXT_WINDOW,
            "context_source": "engine_input",
            "reasoning_efforts": efforts,
        }
        for sub in item.discovered_models:
            if sub and sub not in {"auto", "mock/react"}:
                caps[f"{item.id}:{sub}"] = {
                    "display_name": f"{item.name} · {sub}",
                    "context_window": CUSTOM_ACP_DEFAULT_CONTEXT_WINDOW,
                    "context_source": "engine_input",
                    "reasoning_efforts": efforts,
                }
    return caps


def _select_permission_option(params: Any, kind: str, fallback: str) -> str:
    options = params.get("options") if isinstance(params, dict) else None
    if isinstance(options, list):
        for option in options:
            if (
                isinstance(option, dict)
                and str(option.get("kind") or "").strip() == kind
                and isinstance(option.get("optionId"), str)
                and option["optionId"].strip()
            ):
                return option["optionId"].strip()
    return fallback


async def _apply_custom_session_config(
    client: AcpClient,
    session_id: str,
    config_options: Any,
    *,
    desired_model: str | None,
    effort: str | None,
) -> None:
    if not isinstance(config_options, list):
        return
    for opt in config_options:
        if not isinstance(opt, dict):
            continue
        opt_id = opt.get("id")
        if opt_id == "model" and desired_model and desired_model != "auto":
            with contextlib.suppress(AcpError):
                await client.set_config_option(session_id, "model", desired_model)
        elif opt_id == "reasoning_effort" and effort:
            with contextlib.suppress(AcpError):
                await client.set_config_option(session_id, "reasoning_effort", effort)


async def _handle_acp_permission(
    params: dict[str, Any],
    *,
    reducer: AcpEventReducer,
    engine_name: str,
    thread_id: str,
    approval_provider: Any | None,
    auto_approve: bool,
) -> dict[str, Any]:
    tool_call = params.get("toolCall") if isinstance(params, dict) else {}
    tool_dict = tool_call if isinstance(tool_call, dict) else {}
    call_id = str(tool_dict.get("toolCallId") or "").strip()
    if (call_id and reducer.is_echo_tool_call(call_id)) or auto_approve:
        option_id = _select_permission_option(params, "allow_once", "allow-once")
        return {"outcome": {"outcome": "selected", "optionId": option_id}}
    if approval_provider is not None:
        from runtime.safety.approval.approval_gate import ApprovalRequest

        title = str(tool_dict.get("title") or "acp_tool").strip() or "acp_tool"
        raw_input = tool_dict.get("rawInput")
        preview = (
            json.dumps(raw_input, ensure_ascii=False, default=str)[:400]
            if raw_input is not None
            else ""
        )
        req = ApprovalRequest(
            thread_id=thread_id,
            tool_name=title,
            tool_call_id=call_id or f"acp_perm_{uuid4().hex[:8]}",
            args_preview=preview,
            detail=f"Custom ACP ({engine_name}) permission request",
        )
        decision = await asyncio.to_thread(approval_provider.request, req)
        kind, fallback = (
            ("allow_once", "allow-once")
            if getattr(decision, "approved", False)
            else ("reject_once", "reject-once")
        )
        return {
            "outcome": {
                "outcome": "selected",
                "optionId": _select_permission_option(params, kind, fallback),
            }
        }
    option_id = _select_permission_option(params, "reject_once", "reject-once")
    return {"outcome": {"outcome": "selected", "optionId": option_id}}


async def _acquire_custom_session(
    *,
    engine: CustomAcpEngine,
    pool: AcpSessionPool | None,
    pool_key: AcpPoolKey,
    create_client: Callable[[], Any],
    on_permission: Any,
    on_update: Any,
    capabilities: AcpWorkspaceCapabilities | None,
    resume_session_id: str | None,
    session_cwd: Path,
    mcp_servers: list[dict[str, Any]],
) -> tuple[AcpClient, str, Any, bool]:
    if pool is not None:
        client, _cleanup, prev_sid, reused = await pool.acquire(
            pool_key,
            create_client,
            permission_handler=on_permission,
            on_update=on_update,
            capabilities=capabilities,
        )
    else:
        client, _cleanup = await create_client()
        prev_sid, reused = None, False

    if reused and prev_sid and not resume_session_id:
        if not mcp_servers:
            _logger.info(
                "custom_acp pool acquire engine=%s reused=%s resumed_session=%s cwd=%s",
                engine.id,
                True,
                True,
                session_cwd,
            )
            return client, prev_sid, None, True
        if client.supports_load_session:
            try:
                session = await client.load_session(
                    session_id=prev_sid,
                    cwd=session_cwd,
                    mcp_servers=mcp_servers,
                )
                sid = str(session.get("sessionId") or prev_sid).strip()
                if sid:
                    _logger.info(
                        "custom_acp pool acquire engine=%s reused=%s resumed_session=%s cwd=%s",
                        engine.id,
                        True,
                        True,
                        session_cwd,
                    )
                    return client, sid, session.get("configOptions"), True
            except AcpError:  # intentional: fall through to the next session option
                pass
    if resume_session_id and client.supports_load_session:
        session = await client.load_session(
            session_id=resume_session_id,
            cwd=session_cwd,
            mcp_servers=mcp_servers,
        )
        sid = str(session.get("sessionId") or resume_session_id).strip()
        if not sid:
            raise CustomAcpError(f"{engine.name} 没有返回有效的 ACP 会话标识。")
        _logger.info(
            "custom_acp pool acquire engine=%s reused=%s resumed_session=%s cwd=%s",
            engine.id,
            reused,
            True,
            session_cwd,
        )
        return client, sid, session.get("configOptions"), True

    session = await client.new_session(cwd=session_cwd, mcp_servers=mcp_servers)
    sid = str(session.get("sessionId") or "").strip()
    if not sid:
        raise CustomAcpError(f"{engine.name} 没有返回有效的 ACP 会话标识。")
    _logger.info(
        "custom_acp pool acquire engine=%s reused=%s resumed_session=%s cwd=%s",
        engine.id,
        reused,
        False,
        session_cwd,
    )
    return client, sid, session.get("configOptions"), False


def _build_custom_pool_key(
    engine: CustomAcpEngine,
    *,
    argv: list[str],
    session_cwd: Path,
    desired_model: str | None,
    effort: str | None,
    capabilities: AcpWorkspaceCapabilities | None,
    thread_id: str | None,
) -> AcpPoolKey:
    config_fp = hashlib.sha256(
        json.dumps(
            {
                "id": engine.id,
                "env": sorted(engine.env.items()),
                "model": desired_model or "auto",
                "effort": effort or "",
            },
            sort_keys=True,
        ).encode("utf-8")
    ).hexdigest()[:16]
    return AcpPoolKey(
        loop_id=id(asyncio.get_running_loop()),
        engine=f"acp:{engine.id}",
        argv=tuple(argv),
        cwd=str(session_cwd),
        config_fingerprint=config_fp,
        capabilities_fingerprint=capabilities.fingerprint() if capabilities is not None else "",
        thread_id=str(thread_id or ""),
    )


async def stream_prompt(
    *,
    text: str,
    system: str,
    model: str,
    effort: str | None = None,
    cwd: str | Path | None = None,
    interrupted: Callable[[], bool],
    host_mcp: HostMCPConnection | None = None,
    tool_names: dict[str, str] | None = None,
    images: list[dict[str, Any]] | None = None,
    capabilities: AcpWorkspaceCapabilities | None = None,
    pool: AcpSessionPool | None = None,
    registry: CustomAcpRegistry | None = None,
    resume_session_id: str | None = None,
    fresh_text: str | None = None,
    thread_id: str | None = None,
    approval_provider: Any | None = None,
    writable_roots: Sequence[str | Path] | None = None,
    auto_approve: bool = False,
) -> AsyncIterator[dict[str, Any]]:
    if interrupted():
        raise asyncio.CancelledError()
    engine, model_override = resolve_custom_engine(model, registry=registry)
    exe = resolve_engine_executable(engine.command)
    if not exe:
        err_code, msg = classify_acp_error(engine.name, f"executable not found: {engine.command}")
        raise CustomAcpError(msg, code=err_code, raw_detail=engine.command)

    desired_model = model_override or (
        engine.default_model if engine.default_model != "auto" else None
    )
    model_label = f"acp/{engine.id}" + (f":{desired_model}" if desired_model else "")
    reducer = AcpEventReducer(
        tool_names=tool_names or {},
        model=model_label,
        engine_name="acp",
    )

    async def on_permission(params: dict[str, Any]) -> dict[str, Any]:
        return await _handle_acp_permission(
            params,
            reducer=reducer,
            engine_name=engine.name,
            thread_id=str(thread_id or ""),
            approval_provider=approval_provider,
            auto_approve=auto_approve,
        )

    def on_update(payload: dict[str, Any]) -> None:
        update = payload.get("update")
        if isinstance(update, dict):
            reducer.observe_tool_call_hint(update)

    session_cwd = Path(cwd or Path.cwd()).resolve()
    owned_caps = capabilities
    if owned_caps is None and (engine.allow_fs or engine.allow_terminal):
        owned_caps = AcpWorkspaceCapabilities(
            session_cwd,
            allow_fs=engine.allow_fs,
            allow_terminal=engine.allow_terminal,
            writable_roots=writable_roots,
            approval_provider=approval_provider,
            thread_id=str(thread_id or ""),
            auto_approve=auto_approve,
        )

    mcp_servers = (
        [acp_http_mcp_server("echo", host_mcp.url, {"Authorization": f"Bearer {host_mcp.token}"})]
        if host_mcp is not None
        else []
    )
    argv = [exe, *engine.args]
    client_caps = owned_caps.client_capabilities() if owned_caps is not None else {}
    pool_key = _build_custom_pool_key(
        engine,
        argv=argv,
        session_cwd=session_cwd,
        desired_model=desired_model,
        effort=effort,
        capabilities=owned_caps,
        thread_id=thread_id,
    )

    async def create_client() -> tuple[AcpClient, None]:
        client = AcpClient(
            argv,
            cwd=session_cwd,
            env=build_engine_env(engine),
            permission_handler=on_permission,
            on_update=on_update,
            capabilities=owned_caps,
        )
        try:
            await client.start()
            await client.initialize(
                client_name="echo-ai",
                client_version="1.0.0",
                client_capabilities=client_caps,
            )
        except BaseException:
            with contextlib.suppress(Exception):
                await client.aclose()
            raise
        return client, None

    client: AcpClient | None = None
    reusable = False
    session_id = ""
    try:
        client, session_id, config_options, resumed_session = await _acquire_custom_session(
            engine=engine,
            pool=pool,
            pool_key=pool_key,
            create_client=create_client,
            on_permission=on_permission,
            on_update=on_update,
            capabilities=owned_caps,
            resume_session_id=resume_session_id,
            session_cwd=session_cwd,
            mcp_servers=mcp_servers,
        )
        prompt_body = fresh_text if (not resumed_session and fresh_text is not None) else text
        effective_text = (
            f"{system}\n\n{prompt_body}".strip()
            if (not resumed_session and system.strip())
            else prompt_body
        )
        prompt_blocks: list[dict[str, Any]] = []
        if effective_text or not (images and engine.supports_vision):
            prompt_blocks.append({"type": "text", "text": effective_text})
        if images and engine.supports_vision:
            for block in images:
                if isinstance(block, dict) and block.get("type") == "image":
                    prompt_blocks.append(block)

        await _apply_custom_session_config(
            client,
            session_id,
            config_options,
            desired_model=desired_model,
            effort=effort,
        )
        async for frame in client.prompt_stream(
            session_id,
            prompt_blocks,
            interrupted=interrupted,
        ):
            if frame["kind"] == "update":
                for event in reducer.consume_update(frame["update"]):
                    yield event
            elif frame["kind"] == "result":
                for event in reducer.finish(frame["result"]):
                    yield event
        reusable = True
    except asyncio.CancelledError:
        if (
            pool is not None
            and client is not None
            and client.is_running()
            and client.last_cancel_clean
        ):
            if session_id:
                await client.close_session(session_id)
                session_id = ""
            reusable = True
        else:
            reusable = False
        raise
    except CustomAcpError:
        reusable = False
        raise
    except (AcpError, OSError) as exc:
        reusable = False
        raw_detail = str(exc)
        err_code, msg = classify_acp_error(engine.name, raw_detail)
        raise CustomAcpError(msg, code=err_code, raw_detail=raw_detail[:1500]) from exc
    finally:
        if client is not None:
            if session_id and (pool is None or not reusable):
                await client.close_session(session_id)
            client.clear_stale_updates()
            if pool is not None:
                await pool.release(
                    pool_key,
                    client,
                    last_session_id=session_id or None,
                    reusable=reusable,
                )
            else:
                with contextlib.suppress(Exception):
                    await client.aclose()
        if owned_caps is not None:
            with contextlib.suppress(Exception):
                await owned_caps.aclose()


__all__ = [
    "CUSTOM_ACP_DEFAULT_CONTEXT_WINDOW",
    "CustomAcpError",
    "inspect_readiness",
    "model_capabilities",
    "model_catalog",
    "parse_acp_selection",
    "resolve_custom_engine",
    "resolve_model",
    "stream_prompt",
]
