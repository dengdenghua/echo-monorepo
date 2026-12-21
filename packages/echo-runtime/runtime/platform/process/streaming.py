"""Subprocess streaming helper.

Spawn a child process, stream stdout/stderr line-by-line as they arrive,
forward each line to the active ``tool_output_sink`` so the react-loop
can push ``commandExecution/outputDelta`` events to the client. The
return shape mirrors the old ``subprocess.run(capture_output=True)``
dict so callers can drop this in without restructuring.

Used by:
    * Mantles (docker / k8s / ssh CLI) — ``runtime.sensing.server.*``
    * Long-running skills (exec_shell, git, quality checks, verify) —
      ``runtime.execution.suckers.*``

Skills don't depend on the sensing/mantle layer, so this lives at the
platform tier where both can import it without crossing layers.
"""

from __future__ import annotations

import codecs
import contextlib
import locale
import os
import re
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

_EXECUTION_POLICY_SCHEMA = "echo.execution_policy.v1"


def _popen_args(argv: list[str]) -> list[str] | str:
    """Keep a cmd.exe command string out of C-runtime argument escaping."""
    if (
        sys.platform == "win32"
        and len(argv) >= 3
        and Path(argv[0]).name.lower() in {"cmd", "cmd.exe"}
        and argv[-2].lower() in {"/c", "/k"}
    ):
        prefix = argv[:-1]
        if not any(option.lower() == "/s" for option in prefix[1:-1]):
            prefix = [prefix[0], "/s", *prefix[1:]]
        # /s removes only the outer quote pair. list2cmdline would instead
        # insert backslashes before the command's quotes, which cmd does not
        # treat as escapes. All sandbox checks still receive the original argv.
        return f'{subprocess.list2cmdline(prefix)} "{argv[-1]}"'
    return argv


def _child_text_encoding(argv: list[str], env: Mapping[str, str] | None) -> str:
    """Infer Python stdio settings; native programs retain the system codec."""
    executable = Path(argv[0]).name.lower() if argv else ""
    is_python = executable == Path(sys.executable).name.lower() or bool(
        re.fullmatch(r"python(?:\d+(?:\.\d+)*)?(?:w)?(?:\.exe)?", executable)
    )
    if not is_python:
        return locale.getencoding()
    ignore_environment = False
    utf8_mode: str | None = None
    index = 1
    while index < len(argv):
        option = argv[index]
        if option in {"-c", "-m", "--", "-"} or not option.startswith("-"):
            break
        if option == "-X":
            index += 1
            setting = argv[index] if index < len(argv) else ""
        elif option.startswith("-X"):
            setting = option[2:]
        else:
            setting = ""
            if option == "-W":
                index += 1
            elif not option.startswith("--") and any(flag in option[1:] for flag in "EI"):
                ignore_environment = True
        if setting == "utf8":
            utf8_mode = "1"
        elif setting.startswith("utf8="):
            utf8_mode = setting.partition("=")[2]
        index += 1
    environment = os.environ if env is None else env
    if ignore_environment:
        environment = {}
    explicit = environment.get("PYTHONIOENCODING", "").split(":", 1)[0]
    if explicit:
        try:
            return codecs.lookup(explicit).name
        except (
            LookupError
        ):  # expected: keep the child's startup error readable if its setting is invalid
            pass
    if (utf8_mode if utf8_mode is not None else environment.get("PYTHONUTF8")) == "1":
        return "utf-8"
    return locale.getencoding()


def execution_policy_result_snapshot(
    *,
    status: str,
    exit_code: int | None = None,
    timed_out: bool = False,
    cancelled: bool = False,
    killed: bool = False,
    stdout_truncated: bool = False,
    stderr_truncated: bool = False,
    duration_ms: int | None = None,
    error_type: str | None = None,
) -> dict[str, Any]:
    """Stable, content-free subprocess outcome summary for audit/replay."""
    result = {
        "status": str(status or "unknown"),
        "exit_code": exit_code,
        "timed_out": bool(timed_out),
        "cancelled": bool(cancelled),
        "killed": bool(killed),
        "stdout_truncated": bool(stdout_truncated),
        "stderr_truncated": bool(stderr_truncated),
        "output_truncated": bool(stdout_truncated or stderr_truncated),
    }
    if duration_ms is not None:
        result["duration_ms"] = max(0, int(duration_ms))
    clean_error_type = str(error_type or "").strip()
    if clean_error_type:
        result["error_type"] = clean_error_type
    return result


def _optional_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _coerce_nonnegative_int(value: Any, default: int) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


def _append_capped_utf8(
    parts: list[str],
    chunk: str,
    *,
    cap_bytes: int,
    state: dict[str, Any],
) -> None:
    if state["bytes"] >= cap_bytes:
        state["truncated"] = True
        return
    chunk_bytes = chunk.encode("utf-8", errors="replace")
    remaining = cap_bytes - int(state["bytes"])
    if len(chunk_bytes) <= remaining:
        parts.append(chunk)
        state["bytes"] += len(chunk_bytes)
        return
    state["truncated"] = True
    if remaining > 0:
        truncated = chunk_bytes[:remaining].decode("utf-8", errors="ignore")
        if truncated:
            parts.append(truncated)
    state["bytes"] = cap_bytes


def _sandbox_extra_env(env: Mapping[str, str] | None) -> dict[str, str]:
    """Return only caller-supplied env overrides for sandboxed subprocesses.

    Some legacy callers pass ``{**os.environ, **overrides}`` into
    ``stream_run``. Feeding that whole dict into ``SandboxPolicy.extra_env``
    would re-add secrets after the policy allow-list stripped them. Treat
    values identical to the current process env as inherited noise and keep
    only real overrides.
    """
    if not env:
        return {}
    extra: dict[str, str] = {}
    for key, value in env.items():
        key_s = str(key)
        value_s = str(value)
        if os.environ.get(key_s) != value_s:
            extra[key_s] = value_s
    return extra


def _inference_domains_for_policy(allow_network: bool) -> tuple[str, ...]:
    """Inference-domain whitelist for a SandboxPolicy, when network is denied.

    A network-*allowed* sandbox needs no whitelist (everything reachable), so
    skip the file read entirely. Only a network-denied sandbox enumerates the
    model endpoints it must still reach.
    """
    if allow_network:
        return ()
    try:
        from runtime.safety.sandboxing.sandbox import inference_domains

        return inference_domains()
    except Exception:  # noqa: BLE001 - best-effort; empty means deny-all
        return ()


def _egress_domains_for_policy(allow_network: bool, egress_allow_common: bool) -> tuple[str, ...]:
    """Host allowlist for a network-denied SandboxPolicy.

    ``allow_network=True`` needs nothing (everything reachable). Otherwise the
    inference endpoints always stay allowed; the "common domains" tier
    additionally pre-allows the bundled dev-tool registries/mirrors.
    """
    if allow_network:
        return ()
    inference = _inference_domains_for_policy(False)
    if not egress_allow_common:
        return inference
    try:
        from runtime.safety.sandboxing.sandbox import default_egress_domains

        merged = list(inference)
        for domain in default_egress_domains():
            if domain not in merged:
                merged.append(domain)
        return tuple(merged)
    except Exception:  # noqa: BLE001 - best-effort
        return inference


def execution_policy_snapshot(
    *,
    sandbox_requested: bool,
    workspace: str | None,
    cwd: str | None,
    backend: str,
    hard: bool,
    allow_network: bool,
    env_mode: str,
    process_group: bool,
    timeout_s: float | None,
    result: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Stable audit shape for subprocess policy decisions."""
    snapshot = {
        "schema": _EXECUTION_POLICY_SCHEMA,
        "sandbox_requested": sandbox_requested,
        "workspace": workspace,
        "cwd": cwd,
        "backend": backend,
        "hard": hard,
        "allow_network": allow_network,
        "env_mode": env_mode,
        "process_group": process_group,
        "process_tree_kill": process_group,
        "timeout_s": timeout_s,
    }
    if isinstance(result, Mapping):
        snapshot["result"] = execution_policy_result_snapshot(
            status=str(result.get("status") or "unknown"),
            exit_code=_optional_int(result.get("exit_code")),
            timed_out=bool(result.get("timed_out")),
            cancelled=bool(result.get("cancelled")),
            killed=bool(result.get("killed")),
            stdout_truncated=bool(result.get("stdout_truncated")),
            stderr_truncated=bool(result.get("stderr_truncated")),
            duration_ms=_optional_int(result.get("duration_ms")),
            error_type=str(result.get("error_type") or ""),
        )
    return snapshot


def _write_child_input(proc: subprocess.Popen[str], input_data: str | None) -> None:
    if input_data is not None and proc.stdin is not None:
        try:
            with contextlib.suppress(BrokenPipeError, OSError):
                proc.stdin.write(input_data)
        finally:
            with contextlib.suppress(Exception):
                proc.stdin.close()


def _start_child_input(
    proc: subprocess.Popen[str], input_data: str | None
) -> threading.Thread | None:
    if input_data is None:
        return None
    writer = threading.Thread(
        target=_write_child_input, args=(proc, input_data), name="process-stdin", daemon=True
    )
    writer.start()
    return writer


def _join_process_io(*threads: threading.Thread | None) -> None:
    for thread in threads:
        if thread is not None:
            thread.join(timeout=2.0)


def _prepare_stream_sandbox(
    *,
    argv: list[str],
    cwd: str | None,
    run_cwd: str | None,
    run_env: dict[str, str] | None,
    env: Mapping[str, str] | None,
    sandbox_dir: str,
    allow_network: bool,
    egress_allow_common: bool,
    timeout_value: float | None,
    approval_provider: Any | None,
    thread_id: str,
    env_mode: str,
    command_process_backend_fn: Any,
    policy_snapshot_fn: Any,
) -> tuple[
    dict[str, Any] | None, list[str], str | None, dict[str, str] | None, str, bool, str, str
]:
    """Validate sandbox root/cwd, build ``SandboxPolicy``, and transform argv/env."""
    from runtime.safety.sandboxing.sandbox import SandboxPolicy, SandboxViolation

    sandbox_root = Path(sandbox_dir).expanduser().resolve()
    sandbox_workspace = str(sandbox_root)
    if not sandbox_root.is_dir():
        return (
            {
                "error": f"sandbox_violation: workspace not a directory: {sandbox_root}",
                "execution_policy": policy_snapshot_fn(
                    workspace=sandbox_workspace,
                    result={"status": "sandbox_violation", "error_type": "sandbox_violation"},
                ),
            },
            argv,
            run_cwd,
            run_env,
            "direct",
            False,
            env_mode,
            sandbox_workspace,
        )
    if cwd is None:
        run_cwd = str(sandbox_root)
    else:
        candidate = Path(cwd).expanduser()
        if not candidate.is_absolute():
            candidate = sandbox_root / candidate
        candidate = candidate.resolve()
        try:
            candidate.relative_to(sandbox_root)
        except ValueError:
            return (
                {
                    "error": f"sandbox_violation: cwd {candidate} escapes workspace {sandbox_root}",
                    "execution_policy": policy_snapshot_fn(
                        workspace=sandbox_workspace,
                        result={"status": "sandbox_violation", "error_type": "sandbox_violation"},
                    ),
                },
                argv,
                run_cwd,
                run_env,
                "direct",
                False,
                env_mode,
                sandbox_workspace,
            )
        if not candidate.is_dir():
            return (
                {
                    "error": f"sandbox_violation: cwd is not a directory: {candidate}",
                    "execution_policy": policy_snapshot_fn(
                        workspace=sandbox_workspace,
                        result={"status": "sandbox_violation", "error_type": "sandbox_violation"},
                    ),
                },
                argv,
                run_cwd,
                run_env,
                "direct",
                False,
                env_mode,
                sandbox_workspace,
            )
        run_cwd = str(candidate)

    policy = SandboxPolicy(
        workspace=sandbox_root,
        allow_network=allow_network,
        timeout_s=timeout_value or 0.0,
        extra_env=_sandbox_extra_env(env),
        inference_domains=_egress_domains_for_policy(allow_network, egress_allow_common),
        egress_allow_common=egress_allow_common,
    )
    run_env = policy.env_for()
    env_mode = "allowlist"
    try:
        choice = command_process_backend_fn()
        if getattr(choice, "needs_approval", False):
            from runtime.safety.approval.exec_consent import unconfined_execution_denial

            denial = unconfined_execution_denial(
                list(argv), provider=approval_provider, thread_id=thread_id
            )
            if denial is not None:
                status, error = denial
                return (
                    {
                        "error": error,
                        "sandbox_backend": "direct",
                        "sandbox_hard": False,
                        "execution_policy": policy_snapshot_fn(
                            workspace=sandbox_workspace,
                            cwd=run_cwd,
                            env_mode=env_mode,
                            result={"status": status, "error_type": error.split(":", 1)[0]},
                        ),
                    },
                    argv,
                    run_cwd,
                    run_env,
                    "direct",
                    False,
                    env_mode,
                    sandbox_workspace,
                )
        assert run_cwd is not None
        run_argv, run_env, transformed_cwd = choice.backend.transform(
            list(argv),
            run_env,
            Path(run_cwd),
            policy,
        )
    except SandboxViolation as exc:
        return (
            {
                "error": f"sandbox_violation: {exc}",
                "execution_policy": policy_snapshot_fn(
                    workspace=sandbox_workspace,
                    cwd=run_cwd,
                    env_mode=env_mode,
                    result={"status": "sandbox_violation", "error_type": "sandbox_violation"},
                ),
            },
            argv,
            run_cwd,
            run_env,
            "direct",
            False,
            env_mode,
            sandbox_workspace,
        )
    return (
        None,
        run_argv,
        str(transformed_cwd),
        run_env,
        choice.name,
        choice.hard,
        env_mode,
        sandbox_workspace,
    )


def _collect_stream_process(
    proc: subprocess.Popen[str],
    *,
    input_data: str | None,
    output_cap_bytes: int,
    timeout_value: float | None,
    started_at: float,
    on_timeout: Callable[[subprocess.Popen[str]], None] | None,
) -> tuple[str, str, bool, bool, bool, bool, bool]:
    """Stream stdout/stderr threads and poll cancellation/timeout until ``proc`` exits."""
    from runtime.platform.process import tool_output_sink, tree
    from runtime.safety.approval.cancellation import current_cancellation_token

    sink = tool_output_sink.current_sink()
    cancel_token = current_cancellation_token()
    stdout_parts: list[str] = []
    stderr_parts: list[str] = []
    stream_state: dict[str, dict[str, Any]] = {
        "stdout": {"bytes": 0, "truncated": False},
        "stderr": {"bytes": 0, "truncated": False},
    }

    def _reader(stream: Any, parts: list[str], kind: str) -> None:
        try:
            for line in iter(stream.readline, ""):
                if not line:
                    break
                _append_capped_utf8(
                    parts,
                    line,
                    cap_bytes=output_cap_bytes,
                    state=stream_state[kind],
                )
                if sink is not None:
                    with contextlib.suppress(Exception):
                        sink(kind, line)  # type: ignore[arg-type]
        finally:
            with contextlib.suppress(Exception):
                stream.close()

    t_out = threading.Thread(
        target=_reader, args=(proc.stdout, stdout_parts, "stdout"), daemon=True
    )
    t_err = threading.Thread(
        target=_reader, args=(proc.stderr, stderr_parts, "stderr"), daemon=True
    )
    t_out.start()
    t_err.start()
    t_in = _start_child_input(proc, input_data)

    timed_out = False
    cancelled = False
    killed = False
    deadline = None if timeout_value is None else started_at + timeout_value
    try:
        while True:
            if cancel_token.is_cancelled:
                cancelled = True
                killed = tree.terminate_process_tree(proc)
                break
            remaining = None if deadline is None else deadline - time.monotonic()
            if remaining is not None and remaining <= 0:
                timed_out = True
                killed = tree.terminate_process_tree(proc)
                if on_timeout is not None:
                    with contextlib.suppress(Exception):
                        on_timeout(proc)
                break
            try:
                proc.wait(timeout=0.1 if remaining is None else min(remaining, 0.1))
                break
            except subprocess.TimeoutExpired:
                continue
    finally:
        _join_process_io(t_in, t_out, t_err)
        tree.detach_process_job(proc)

    return (
        "".join(stdout_parts),
        "".join(stderr_parts),
        timed_out,
        cancelled,
        killed,
        bool(stream_state["stdout"]["truncated"]),
        bool(stream_state["stderr"]["truncated"]),
    )


def stream_run(
    argv: list[str],
    *,
    input_data: str | None = None,
    timeout: float | None,
    cwd: str | None = None,
    env: Mapping[str, str] | None = None,
    encoding: str | None = None,
    output_cap_bytes: int = 200_000,
    on_timeout: Callable[[subprocess.Popen[str]], None] | None = None,
    sandbox_dir: str | None = None,
    allow_network: bool = False,
    egress_allow_common: bool = False,
    sandbox_required: bool = False,
    approval_provider: Any | None = None,
    thread_id: str = "",
) -> dict[str, Any]:
    """Run ``argv`` as a subprocess, streaming output as it arrives."""
    from runtime.platform.process import tree
    from runtime.safety.sandboxing.execution_mode import (
        command_boundary,
        command_process_backend,
        command_sandbox_required,
    )

    cwd, sandbox_dir = command_boundary(cwd, sandbox_dir)
    output_cap_bytes = _coerce_nonnegative_int(output_cap_bytes, 200_000)
    timeout_value = None if timeout is None or float(timeout) <= 0 else float(timeout)
    output_argv = list(argv)
    run_cwd = cwd
    run_env = dict(env) if env is not None else None
    sandbox_backend = "direct"
    sandbox_hard = False
    sandbox_workspace: str | None = None
    env_mode = "custom" if env is not None else "inherit"

    def _policy_snapshot(
        *,
        process_group: bool = False,
        result: Mapping[str, Any] | None = None,
        workspace: str | None = None,
        cwd: str | None = None,
        env_mode: str | None = None,
    ) -> dict[str, Any]:
        return execution_policy_snapshot(
            sandbox_requested=sandbox_dir is not None,
            workspace=workspace if workspace is not None else sandbox_workspace,
            cwd=cwd if cwd is not None else run_cwd,
            backend=sandbox_backend,
            hard=sandbox_hard,
            allow_network=allow_network,
            env_mode=env_mode
            if env_mode is not None
            else ("custom" if env is not None else "inherit"),
            process_group=process_group,
            timeout_s=timeout_value,
            result=result,
        )

    if sandbox_required and sandbox_dir is None and command_sandbox_required():
        return {
            "error": (
                "sandbox_violation: shared/commercial execution requires a "
                "workspace sandbox and hard process backend"
            ),
            "execution_policy": _policy_snapshot(
                result={"status": "sandbox_violation", "error_type": "sandbox_violation"}
            ),
        }

    if sandbox_dir is not None:
        (
            early_error,
            argv,
            run_cwd,
            run_env,
            sandbox_backend,
            sandbox_hard,
            env_mode,
            sandbox_workspace,
        ) = _prepare_stream_sandbox(
            argv=argv,
            cwd=cwd,
            run_cwd=run_cwd,
            run_env=run_env,
            env=env,
            sandbox_dir=sandbox_dir,
            allow_network=allow_network,
            egress_allow_common=egress_allow_common,
            timeout_value=timeout_value,
            approval_provider=approval_provider,
            thread_id=thread_id,
            env_mode=env_mode,
            command_process_backend_fn=command_process_backend,
            policy_snapshot_fn=_policy_snapshot,
        )
        if early_error is not None:
            return early_error

    started_at = time.monotonic()
    try:
        proc = tree.spawn_in_job(
            _popen_args(argv),
            stdin=subprocess.PIPE if input_data is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding=encoding or _child_text_encoding(output_argv, run_env),
            errors="replace",
            cwd=run_cwd,
            env=run_env,
            bufsize=1,
            shell=False,
        )
    except FileNotFoundError as e:
        return {
            "error": f"exec_failed: {e}",
            "execution_policy": _policy_snapshot(
                env_mode=env_mode,
                result={"status": "exec_failed", "error_type": "file_not_found"},
            ),
        }
    except OSError as e:
        return {
            "error": f"exec_failed: {e}",
            "execution_policy": _policy_snapshot(
                env_mode=env_mode,
                result={"status": "exec_failed", "error_type": type(e).__name__},
            ),
        }

    raw_stdout, raw_stderr, timed_out, cancelled, killed, stdout_truncated, stderr_truncated = (
        _collect_stream_process(
            proc,
            input_data=input_data,
            output_cap_bytes=output_cap_bytes,
            timeout_value=timeout_value,
            started_at=started_at,
            on_timeout=on_timeout,
        )
    )
    duration_ms = int((time.monotonic() - started_at) * 1000)
    exit_code = None if (timed_out or cancelled) else proc.returncode
    status = "completed"
    if timed_out:
        status = "timed_out"
    elif cancelled:
        status = "cancelled"
    elif exit_code not in {0, None}:
        status = "failed"
    result_snapshot = {
        "status": status,
        "exit_code": exit_code,
        "duration_ms": duration_ms,
        "timed_out": timed_out,
        "cancelled": cancelled,
        "killed": killed,
        "stdout_truncated": stdout_truncated,
        "stderr_truncated": stderr_truncated,
    }
    return {
        "stdout": raw_stdout,
        "stderr": raw_stderr,
        "exit_code": exit_code,
        "duration_ms": duration_ms,
        "timed_out": timed_out,
        "cancelled": cancelled,
        "killed": killed,
        "stdout_truncated": stdout_truncated,
        "stderr_truncated": stderr_truncated,
        "sandbox_backend": sandbox_backend,
        "sandbox_hard": sandbox_hard,
        "execution_policy": _policy_snapshot(
            process_group=True, env_mode=env_mode, result=result_snapshot
        ),
    }
