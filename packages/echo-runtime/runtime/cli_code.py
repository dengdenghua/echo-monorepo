from __future__ import annotations

import contextlib
import json
import os
import subprocess
import sys
import time
from asyncio import CancelledError
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from echo_runtime.code_sdk import compute_cache_weighted_tokens
from runtime.platform.models import ParsedIntent
from runtime.platform.process.session import Session, session_scope
from runtime.safety.approval.approval_gate import (
    ApprovalDecision,
    ApprovalProvider,
    AutoApproveProvider,
    AutoDenyProvider,
)
from runtime.sdk import load_declarative_hooks_config

PERMISSION_MODES = ("default", "acceptEdits", "bypassPermissions", "plan")
OUTPUT_FORMATS = ("text", "json", "stream-json")
_EXTERNAL_ENGINES = frozenset({"opencode", "codex", "codebuddy", "antigravity", "dsh", "acp"})
_SUPPORTED_ENGINES = _EXTERNAL_ENGINES | {"echo"}


def _external_runner(engine):
    if engine == "antigravity":
        from runtime.cli_antigravity import run_cli_antigravity

        return run_cli_antigravity
    if engine == "dsh":
        from runtime.cli_dsh import run_cli_dsh

        return run_cli_dsh
    if engine == "acp":
        from runtime.cli_acp import run_cli_acp

        return run_cli_acp
    if engine == "codebuddy":
        from runtime.cli_codebuddy import run_cli_codebuddy

        return run_cli_codebuddy
    if engine == "opencode":
        from runtime.cli_opencode import run_cli_opencode

        return run_cli_opencode
    from runtime.cli_codex import run_cli_codex

    return run_cli_codex


@dataclass(slots=True)
class _CliCodeAgent:
    agent_id: str = "echo-cli"
    model: str | None = None
    capabilities: dict[str, bool] | None = None
    # CLI ``code`` mode must be able to call every registered skill
    # (edit_file, write_text_file, git_*, …). Without this, the skill
    # policy resolved from the agent only allows ATOMIC_SKILL_NAMES
    # (read-only tools), silently stripping write tools from the
    # native tool-use catalog and breaking SWE-bench / autonomous edits.
    extra_skills: tuple[str, ...] = ("*",)

    def __post_init__(self) -> None:
        if self.capabilities is None:
            self.capabilities = {"code_mode_unlock": True}


class CliApprovalProvider(ApprovalProvider):
    """Headless-friendly approval policy for the coding CLI."""

    def __init__(self, mode: str, *, interactive: bool) -> None:
        self.mode = mode
        self.interactive = interactive
        self._auto_approve = AutoApproveProvider()
        self._auto_deny = AutoDenyProvider()

    def request(
        self,
        req: Any,
        *,
        timeout: float = 120.0,  # noqa: ARG002
    ) -> ApprovalDecision:
        if self.mode == "bypassPermissions":
            return self._auto_approve.request(req)
        if self.mode == "plan":
            return self._auto_deny.request(req)
        if not self.interactive:
            return ApprovalDecision(
                approved=False,
                reason="approval required but stdin is not interactive",
            )

        print(
            f"\nApproval required: {req.tool_name}\n{req.args_preview}\nAllow? [y/N] ",
            end="",
            file=sys.stderr,
            flush=True,
        )
        answer = sys.stdin.readline().strip().lower()
        if answer in {"y", "yes"}:
            return ApprovalDecision(approved=True, reason="cli approved")
        return ApprovalDecision(approved=False, reason="cli declined")


@dataclass(slots=True)
class _CodeRunContext:
    prompt: str
    permission_mode: str
    output_format: str
    session_record: dict[str, Any]
    session_id: str
    workspace: Path
    engine: str
    model: str
    thread_id: str
    history: list[dict[str, Any]]
    metadata: dict[str, Any]


def _resolve_code_context(args: Any, prompt: str) -> _CodeRunContext | None:
    permission_mode = _permission_mode(args)
    output_format = getattr(args, "output_format", "text") or "text"
    if output_format not in OUTPUT_FORMATS:
        print(f"invalid output format: {output_format}", file=sys.stderr)
        return None
    session_record = _load_requested_session(args)
    session_id = str(session_record.get("id") or uuid4().hex[:12])
    workspace = _resolve_workspace(args, session_record)
    engine = getattr(args, "engine", "auto")
    if engine == "auto":
        engine = (
            "echo"
            if getattr(args, "mock_response", None) is not None
            else session_record.get("execution_engine")
            or ("echo" if session_record else "opencode")
        )
    if engine not in _SUPPORTED_ENGINES:
        print("Unsupported saved execution engine.", file=sys.stderr)
        return None
    if engine in _EXTERNAL_ENGINES:
        model = str(
            getattr(args, "model", None)
            or (
                session_record.get("model")
                if session_record.get("execution_engine") == engine
                else None
            )
            or "auto"
        )
    else:
        model = _resolve_model(
            args,
            session_record
            if session_record.get("execution_engine") not in _EXTERNAL_ENGINES
            else {},
        )
    thread_id = str(session_record.get("thread_id") or f"cli-{session_id}")
    history = list(session_record.get("messages") or [])
    history.append({"role": "user", "content": prompt, "ts": _now()})
    metadata = {
        "mode": "plan" if permission_mode == "plan" else "code",
        "workspace_path": str(workspace),
        "model_name": model,
        "permission_mode": permission_mode,
        "approval_policy": "never" if permission_mode == "bypassPermissions" else "on-request",
        "approvals_reviewer": ("auto_review" if permission_mode == "acceptEdits" else "user"),
        "sandbox_mode": "sandbox" if getattr(args, "worktree", False) else "full",
        "extra_workspaces": [str(p) for p in _extra_workspaces(args)],
    }
    return _CodeRunContext(
        prompt=prompt,
        permission_mode=permission_mode,
        output_format=output_format,
        session_record=session_record,
        session_id=session_id,
        workspace=workspace,
        engine=engine,
        model=model,
        thread_id=thread_id,
        history=history,
        metadata=metadata,
    )


def _build_code_stack_and_provider(
    ctx: _CodeRunContext, args: Any
) -> tuple[Any, _CliCodeAgent, ApprovalProvider]:
    if ctx.engine in _EXTERNAL_ENGINES:
        from runtime.cli_execution import build_cli_tool_stack

        stack = build_cli_tool_stack()
    else:
        from runtime.cli_core import _build_stack
        from runtime.execution.suckers.workflow_skill import register_workflow_skills
        from runtime.execution.suckers.write_skills import register_exec_skill

        planner, executor, journal = _build_stack(
            planner_type="llm",
            planner_model=ctx.model,
            mock_response=getattr(args, "mock_response", None),
            allow_untrusted=True,
        )
        register_exec_skill(executor.registry)
        with contextlib.suppress(Exception):
            if not executor.registry.has("run_code_query"):
                register_workflow_skills(executor.registry)
        stack = SimpleNamespace(planner=planner, executor=executor, journal=journal)

    agent = _CliCodeAgent(model=ctx.model)
    if ctx.permission_mode == "bypassPermissions":
        provider: ApprovalProvider = AutoApproveProvider()
    elif ctx.permission_mode == "acceptEdits" and ctx.engine == "echo":
        from runtime.safety.approval.guardian_review import AutoReviewApprovalProvider

        provider = AutoReviewApprovalProvider(
            stack.planner.router,
            user_intent=ctx.prompt,
            default_model=ctx.model,
        )
    else:
        provider = CliApprovalProvider(
            ctx.permission_mode,
            interactive=sys.stdin.isatty() and not getattr(args, "print", False),
        )
    return stack, agent, provider


class _UsageTapRouter:
    """Transparent router proxy recording authoritative token & cache telemetry."""

    def __init__(self, inner: Any) -> None:
        self._inner = inner
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read_tokens = 0
        self.cache_creation_tokens = 0
        self.usd = 0.0
        self.model_calls = 0

    def _record_response(self, resp: Any) -> None:
        if resp is None:
            return
        self.model_calls += 1
        self.input_tokens += int(getattr(resp, "input_tokens", 0) or 0)
        self.output_tokens += int(getattr(resp, "output_tokens", 0) or 0)
        self.cache_read_tokens += int(getattr(resp, "cache_read_tokens", 0) or 0)
        self.cache_creation_tokens += int(getattr(resp, "cache_creation_tokens", 0) or 0)
        cost = getattr(resp, "cost", None)
        if cost is not None:
            self.usd += float(getattr(cost, "usd", 0.0) or 0.0)

    def call(self, request: Any) -> Any:
        resp = self._inner.call(request)
        self._record_response(resp)
        return resp

    def call_stream(self, request: Any):
        for event in self._inner.call_stream(request):
            if getattr(event, "type", None) == "done":
                self._record_response(getattr(event, "final", None))
            yield event

    def as_usage_dict(self) -> dict[str, Any]:
        return {
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cache_read_tokens": self.cache_read_tokens,
            "cache_creation_tokens": self.cache_creation_tokens,
            "model_calls": self.model_calls,
            "usd": self.usd,
        }

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


def _execute_native_loop_turn(
    ctx: _CodeRunContext,
    *,
    stack: Any,
    agent: _CliCodeAgent,
    provider: ApprovalProvider,
    intent: ParsedIntent,
    emit: Any,
) -> tuple[Any, str]:
    from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback

    executor = getattr(stack, "executor", None)
    if executor is not None and hasattr(executor, "approval_provider"):
        executor.approval_provider = provider

    text_parts: list[str] = []
    final_answer = ""
    success = True
    error_reason: str | None = None
    with session_scope(Session(agent=agent, thread_id=ctx.thread_id, metadata=ctx.metadata)):
        for kind, delta, final in stream_agentic_fallback(stack, intent, agent, model=ctx.model):
            if kind == "text" and delta:
                piece = str(delta)
                text_parts.append(piece)
                emit({"type": "text_delta", "delta": piece})
            elif kind == "tool_start" and isinstance(delta, dict):
                emit(
                    {
                        "type": "tool_start",
                        "tool_name": delta.get("name"),
                        "args": delta.get("input"),
                    }
                )
            elif kind == "tool_end" and isinstance(delta, dict):
                emit(
                    {
                        "type": "tool_end",
                        "tool_name": delta.get("name"),
                        "status": "error" if delta.get("is_error") else "done",
                    }
                )
            elif kind == "error" and isinstance(delta, dict):
                success = False
                error_reason = str(delta.get("message") or delta.get("kind") or "native_error")
                emit({"type": "error", "message": error_reason})
            elif kind == "done":
                final_answer = str(final if final is not None else delta or "").strip()
    if not final_answer:
        final_answer = "".join(text_parts).strip()
    return (
        SimpleNamespace(
            final_answer=final_answer,
            success=success and bool(final_answer or not error_reason),
            terminated_reason=error_reason or ("completed" if success else "failed"),
        ),
        ctx.model,
    )


def _execute_code_turn(
    ctx: _CodeRunContext,
    *,
    stack: Any,
    agent: _CliCodeAgent,
    provider: ApprovalProvider,
    args: Any,
    emit: Any,
) -> tuple[Any, str]:
    if ctx.engine in _EXTERNAL_ENGINES:
        ctx.metadata["loop_engine"] = ctx.engine
        run_external = _external_runner(ctx.engine)
        try:
            res = run_external(
                stack=stack,
                agent=agent,
                prompt=ctx.prompt,
                model=ctx.model,
                thread_id=ctx.thread_id,
                metadata=ctx.metadata,
                history=ctx.history[:-1],
                provider=provider,
                args=args,
                emit=emit,
            )
            return res, str(getattr(res, "model", None) or ctx.model)
        except (Exception, KeyboardInterrupt, CancelledError) as exc:
            reason = (
                "interrupted" if isinstance(exc, (KeyboardInterrupt, CancelledError)) else str(exc)
            )
            emit({"type": "error", "message": reason})
            print(f"{ctx.engine}: {reason}", file=sys.stderr)
            return SimpleNamespace(
                final_answer="", success=False, terminated_reason=reason
            ), ctx.model

    from runtime.core.cerebrum.step_evaluator import build_runtime_step_evaluator
    from runtime.execution.agent_loop import should_use_native_loop, stream_unified_agent_loop

    force_react = bool(
        getattr(args, "react_loop", False) or getattr(args, "mock_response", None) is not None
    )
    force_native = bool(getattr(args, "native_loop", False)) and not force_react
    probe_intent = ParsedIntent(
        raw=ctx.prompt,
        intent_type="task",
        normalized_goal=ctx.prompt,
        user_context={
            **ctx.metadata,
            "metadata": ctx.metadata,
            "conversation_messages": ctx.history[:-1],
            "auto_approve": ctx.permission_mode == "bypassPermissions",
        },
    )
    use_native, _needs_adapter = should_use_native_loop(
        stack,
        probe_intent,
        model=ctx.model,
        planning_mode=ctx.permission_mode == "plan",
        force_react=force_react,
        force_native=force_native,
    )
    ctx.metadata["loop_engine"] = "echo-native" if use_native else "echo-react"
    raw_max_tokens = int(getattr(args, "max_tokens", 100_000) or 100_000)
    raw_max_usd = float(getattr(args, "max_usd", 1.00) or 1.00)
    max_tokens_budget = max(500_000, raw_max_tokens) if use_native else raw_max_tokens
    max_usd_budget = max(5.0, raw_max_usd) if use_native else raw_max_usd

    intent = ParsedIntent(
        raw=ctx.prompt,
        intent_type="task",
        normalized_goal=ctx.prompt,
        user_context={
            **ctx.metadata,
            "metadata": ctx.metadata,
            "conversation_messages": ctx.history[:-1],
            "auto_approve": ctx.permission_mode == "bypassPermissions",
            "max_tokens_budget": max_tokens_budget,
            "max_usd_budget": max_usd_budget,
        },
    )
    executor = getattr(stack, "executor", None)
    if use_native and executor is not None and hasattr(executor, "approval_provider"):
        executor.approval_provider = provider

    res: Any = None
    with session_scope(Session(agent=agent, thread_id=ctx.thread_id, metadata=ctx.metadata)):
        gen = stream_unified_agent_loop(
            stack,
            intent,
            agent=agent,
            model=ctx.model,
            thread_id=ctx.thread_id,
            max_iterations=int(getattr(args, "max_iterations", 30) or 30),
            max_tokens_budget=max_tokens_budget,
            max_usd_budget=max_usd_budget,
            approval_provider=provider,
            step_evaluator=None if use_native else build_runtime_step_evaluator(),
            planning_mode=ctx.permission_mode == "plan",
            force_react=force_react,
            force_native=force_native,
        )
        while True:
            try:
                event = next(gen)
            except StopIteration as stop:
                res = stop.value
                break
            if isinstance(event, dict):
                emit(event)
    return res, ctx.model


def _extract_event_usage(
    events: list[dict[str, Any]],
    result: Any,
    *,
    tap_usage: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    tools_called: list[str] = []
    seen_tools: set[str] = set()
    in_tok = 0
    out_tok = 0
    cache_read = 0
    cache_create = 0
    usd = 0.0
    model_calls = 0
    for ev in events:
        if not isinstance(ev, dict):
            continue
        if ev.get("type") in {"tool_start", "tool_end"}:
            tname = str(ev.get("tool_name") or ev.get("name") or "").strip()
            if tname and tname not in seen_tools:
                seen_tools.add(tname)
                tools_called.append(tname)
        usage_src = ev.get("usage") if isinstance(ev.get("usage"), dict) else ev
        if isinstance(usage_src, dict):
            in_tok = max(
                in_tok, int(usage_src.get("input_tokens") or usage_src.get("tokens_in") or 0)
            )
            out_tok = max(
                out_tok, int(usage_src.get("output_tokens") or usage_src.get("tokens_out") or 0)
            )
            cache_read = max(cache_read, int(usage_src.get("cache_read_tokens") or 0))
            cache_create = max(cache_create, int(usage_src.get("cache_creation_tokens") or 0))
            usd = max(usd, float(usage_src.get("usd") or 0.0))
    if isinstance(tap_usage, dict) and int(tap_usage.get("model_calls") or 0) > 0:
        in_tok = int(tap_usage.get("input_tokens") or in_tok)
        out_tok = int(tap_usage.get("output_tokens") or out_tok)
        cache_read = int(tap_usage.get("cache_read_tokens") or cache_read)
        cache_create = int(tap_usage.get("cache_creation_tokens") or cache_create)
        usd = float(tap_usage.get("usd") or usd)
        model_calls = int(tap_usage.get("model_calls") or 0)
    res_cost = getattr(result, "total_cost", None) or getattr(result, "cost", None)
    if res_cost is not None:
        in_tok = max(in_tok, int(getattr(res_cost, "tokens_in", 0) or 0))
        out_tok = max(out_tok, int(getattr(res_cost, "tokens_out", 0) or 0))
        usd = max(usd, float(getattr(res_cost, "usd", 0.0) or 0.0))
    usage = {
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cache_read_tokens": cache_read,
        "cache_creation_tokens": cache_create,
        "cache_hit_rate": round(cache_read / in_tok, 4) if in_tok > 0 else 0.0,
        "model_calls": model_calls,
        "cache_weighted_tokens": compute_cache_weighted_tokens(
            in_tok,
            out_tok,
            cache_read_tokens=cache_read,
            cache_creation_tokens=cache_create,
        ),
        "usd": round(usd, 6),
    }
    return usage, tools_called


def _collect_git_diff_snapshot(workspace: Path, diff_out: Path | None) -> list[str]:
    if not (workspace / ".git").exists():
        return []
    try:
        status_proc = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(workspace),
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except OSError:
        return []
    files_changed = [
        line[3:].strip() for line in (status_proc.stdout or "").splitlines() if len(line) > 3
    ]
    if diff_out is not None:
        with contextlib.suppress(OSError):
            diff_proc = subprocess.run(
                ["git", "diff", "HEAD"],
                cwd=str(workspace),
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            diff_text = diff_proc.stdout or ""
            if not diff_text:
                diff_text = (
                    subprocess.run(
                        ["git", "diff"],
                        cwd=str(workspace),
                        capture_output=True,
                        text=True,
                        timeout=15,
                        check=False,
                    ).stdout
                    or ""
                )
            out_path = Path(diff_out).expanduser()
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(diff_text, encoding="utf-8")
    return files_changed


def _emit_code_result(
    payload: dict[str, Any],
    *,
    output_format: str,
    print_only: bool,
    final_answer: str,
    session_id: str,
    json_report_path: Path | None,
) -> None:
    if json_report_path is not None:
        report_file = Path(json_report_path).expanduser()
        report_file.parent.mkdir(parents=True, exist_ok=True)
        report_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if output_format == "json":
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    elif output_format == "stream-json":
        print(json.dumps({"type": "result", **payload}, ensure_ascii=False), flush=True)
    elif print_only:
        print(final_answer)
    else:
        print(f"\n[session] {session_id}")


def run_code_command(args: Any, *, color: bool = True) -> int:  # noqa: ARG001
    prompt = _resolve_prompt(args)
    if not prompt:
        print("missing prompt: pass one as an argument or pipe stdin", file=sys.stderr)
        return 2
    ctx = _resolve_code_context(args, prompt)
    if ctx is None:
        return 2

    stack, agent, provider = _build_code_stack_and_provider(ctx, args)
    hooks_cfg = getattr(args, "hooks_config", None)
    hook_disposers = (
        load_declarative_hooks_config(hooks_cfg, workspace=ctx.workspace) if hooks_cfg else []
    )
    events: list[dict[str, Any]] = []
    text_buffer: list[str] = []

    def emit(event: dict[str, Any]) -> None:
        events.append(event)
        if ctx.output_format == "stream-json":
            print(json.dumps(event, ensure_ascii=False), flush=True)
        elif ctx.output_format == "text" and not getattr(args, "print", False):
            _render_text_event(event, text_buffer)

    started = time.perf_counter()
    planner = getattr(stack, "planner", None)
    orig_router = getattr(planner, "router", None) if planner is not None else None
    usage_tap = _UsageTapRouter(orig_router) if orig_router is not None else None
    if planner is not None and usage_tap is not None:
        planner.router = usage_tap
    try:
        result, effective_model = _execute_code_turn(
            ctx, stack=stack, agent=agent, provider=provider, args=args, emit=emit
        )
    finally:
        if planner is not None and orig_router is not None:
            planner.router = orig_router
        for dispose in reversed(hook_disposers):
            dispose()

    duration_ms = round((time.perf_counter() - started) * 1000, 1)
    final_answer = result.final_answer if result is not None else "".join(text_buffer).strip()
    ctx.history.append({"role": "assistant", "content": final_answer, "ts": _now()})
    saved = _save_session(
        {
            "id": ctx.session_id,
            "thread_id": ctx.thread_id,
            "created_at": ctx.session_record.get("created_at") or _now(),
            "updated_at": _now(),
            "workspace_path": str(ctx.workspace),
            "model": effective_model,
            "execution_engine": ctx.engine,
            "permission_mode": ctx.permission_mode,
            "messages": ctx.history,
            "last_result": {
                "success": bool(result.success if result is not None else final_answer),
                "terminated_reason": getattr(result, "terminated_reason", None),
            },
        }
    )
    usage, tools_called = _extract_event_usage(
        events, result, tap_usage=usage_tap.as_usage_dict() if usage_tap is not None else None
    )
    diff_out = getattr(args, "diff_out", None)
    files_changed = _collect_git_diff_snapshot(ctx.workspace, diff_out)
    payload: dict[str, Any] = {
        "session_id": ctx.session_id,
        "session_path": str(saved),
        "execution_engine": ctx.engine,
        "loop_engine": str(ctx.metadata.get("loop_engine") or ctx.engine),
        "model": effective_model,
        "workspace_path": str(ctx.workspace),
        "permission_mode": ctx.permission_mode,
        "success": bool(result.success if result is not None else final_answer),
        "final_answer": final_answer,
        "event_count": len(events),
        "duration_ms": duration_ms,
        "usage": usage,
        "tools_called": tools_called,
        "files_changed": files_changed,
        "continue_command": "echo-ai code --continue",
        "resume_command": f"echo-ai code --resume {ctx.session_id}",
    }
    if diff_out is not None:
        payload["diff_out"] = str(Path(diff_out).expanduser())
    _emit_code_result(
        payload,
        output_format=ctx.output_format,
        print_only=bool(getattr(args, "print", False)),
        final_answer=final_answer,
        session_id=ctx.session_id,
        json_report_path=getattr(args, "json_report", None),
    )
    return 0 if payload["success"] else 1


def list_code_sessions(args: Any) -> int:
    sessions = _list_sessions()
    if getattr(args, "output_format", "text") == "json":
        print(json.dumps(sessions, ensure_ascii=False, indent=2))
        return 0
    if not sessions:
        print("No coding sessions.")
        return 0
    for item in sessions:
        print(
            f"{item['id']}\t{item.get('updated_at', '')}\t"
            f"{item.get('workspace_path', '')}\t{item.get('model', '')}"
        )
    return 0


def _resolve_prompt(args: Any) -> str:
    parts = getattr(args, "prompt", None) or []
    if parts:
        return " ".join(str(p) for p in parts).strip()
    if not sys.stdin.isatty():
        return sys.stdin.read().strip()
    return ""


def _permission_mode(args: Any) -> str:
    mode = getattr(args, "permission_mode", None) or "default"
    if mode not in PERMISSION_MODES:
        raise ValueError(f"invalid permission mode: {mode}")
    return mode


def _resolve_workspace(args: Any, session_record: dict[str, Any]) -> Path:
    raw = getattr(args, "cwd", None) or session_record.get("workspace_path") or os.getcwd()
    return Path(raw).expanduser().resolve()


def _resolve_model(args: Any, session_record: dict[str, Any]) -> str:
    for value in (
        getattr(args, "model", None),
        session_record.get("model"),
        os.environ.get("ECHO_MODEL"),
        os.environ.get("ECHO_MODEL_VALUE"),
        os.environ.get("ANTHROPIC_MODEL"),
    ):
        if value:
            return str(value)
    return "mock/react"


def _extra_workspaces(args: Any) -> list[Path]:
    out: list[Path] = []
    for raw in getattr(args, "add_dir", None) or []:
        p = Path(raw).expanduser().resolve()
        if p.is_dir():
            out.append(p)
    return out


def _load_requested_session(args: Any) -> dict[str, Any]:
    if getattr(args, "continue_session", False):
        latest = _latest_session_path()
        return _read_session(latest) if latest is not None else {}
    resume_id = getattr(args, "resume", None)
    if resume_id:
        return _read_session(_session_path(str(resume_id)))
    return {}


def _sessions_dir() -> Path:
    home = os.environ.get("ECHO_HOME")
    root = Path(home).expanduser() if home else Path.home() / ".echo"
    return root / "sessions"


def _session_path(session_id: str) -> Path:
    return _sessions_dir() / f"{session_id}.json"


def _save_session(record: dict[str, Any]) -> Path:
    path = _session_path(str(record["id"]))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    latest = path.parent / "latest"
    latest.write_text(str(record["id"]), encoding="utf-8")
    return path


def _read_session(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _latest_session_path() -> Path | None:
    latest = _sessions_dir() / "latest"
    if latest.exists():
        session_id = latest.read_text(encoding="utf-8").strip()
        if session_id:
            return _session_path(session_id)
    candidates = (
        sorted(
            _sessions_dir().glob("*.json"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if _sessions_dir().exists()
        else []
    )
    return candidates[0] if candidates else None


def _list_sessions() -> list[dict[str, Any]]:
    if not _sessions_dir().exists():
        return []
    out: list[dict[str, Any]] = []
    for path in sorted(
        _sessions_dir().glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True
    ):
        data = _read_session(path)
        if data:
            out.append(
                {
                    "id": data.get("id"),
                    "updated_at": data.get("updated_at"),
                    "workspace_path": data.get("workspace_path"),
                    "model": data.get("model"),
                    "permission_mode": data.get("permission_mode"),
                }
            )
    return out


def _render_text_event(event: dict[str, Any], text_buffer: list[str]) -> None:
    typ = event.get("type")
    if typ == "text_delta":
        delta = str(event.get("delta") or "")
        text_buffer.append(delta)
        print(delta, end="", flush=True)
    elif typ == "tool_start":
        print(f"\n[tool] {event.get('tool_name') or 'tool'}", file=sys.stderr)
    elif typ == "tool_end":
        status = event.get("status") or "done"
        print(f"[tool:{status}] {event.get('tool_name') or 'tool'}", file=sys.stderr)


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
