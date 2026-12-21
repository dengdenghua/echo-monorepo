"""Standalone zero-coupling Coding Agent SDK for Echo AI.

Zero imports from ``runtime.*`` — can be vendored or installed standalone.
Supports:
* HTTP OpenAI-compatible completion client (``EchoCodeClient.complete``)
* Headless CLI execution & NDJSON streaming (``EchoCodeClient.run_cli`` / ``stream_cli``)
* Cache-weighted token accounting (``compute_cache_weighted_tokens`` / ``CodeUsage``)
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel, Field, computed_field


def compute_cache_weighted_tokens(
    input_tokens: int,
    output_tokens: int,
    *,
    cache_read_tokens: int = 0,
    cache_creation_tokens: int = 0,
    cache_read_weight: float = 0.1,
    cache_creation_weight: float = 1.25,
    output_weight: float = 5.0,
) -> float:
    """Compute cache-weighted token cost equivalent for SWE Pareto comparisons."""
    total_in = max(0, int(input_tokens))
    cached_read = max(0, int(cache_read_tokens))
    cached_write = max(0, int(cache_creation_tokens))
    uncached_in = max(0, total_in - cached_read - cached_write)
    out_tok = max(0, int(output_tokens))
    weighted = (
        uncached_in
        + cache_read_weight * cached_read
        + cache_creation_weight * cached_write
        + output_weight * out_tok
    )
    return round(weighted, 2)


class CodeUsage(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    cache_creation_tokens: int = 0
    cache_hit_rate: float = 0.0
    model_calls: int = 0
    usd: float = 0.0

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cache_weighted_tokens(self) -> float:
        return compute_cache_weighted_tokens(
            self.input_tokens,
            self.output_tokens,
            cache_read_tokens=self.cache_read_tokens,
            cache_creation_tokens=self.cache_creation_tokens,
        )


class CodeRunOptions(BaseModel):
    model: str | None = None
    engine: str = "echo"
    cwd: str | None = None
    permission_mode: str = "default"
    max_iterations: int = 30
    max_tokens: int = 100_000
    max_usd: float = 1.0
    continue_session: bool = False
    resume: str | None = None
    hooks_config: str | None = None
    diff_out: str | None = None
    json_report: str | None = None
    native_loop: bool = False
    react_loop: bool = False
    mock_response: str | None = None


class CodeStreamEvent(BaseModel):
    type: str
    data: dict[str, Any] = Field(default_factory=dict)


class CodeRunResult(BaseModel):
    success: bool
    final_answer: str = ""
    session_id: str | None = None
    execution_engine: str = "echo"
    model: str = ""
    duration_ms: float = 0.0
    usage: CodeUsage = Field(default_factory=CodeUsage)
    tools_called: list[str] = Field(default_factory=list)
    files_changed: list[str] = Field(default_factory=list)
    error: str | None = None
    raw_payload: dict[str, Any] = Field(default_factory=dict)


def _extract_usage_from_dict(raw: Mapping[str, Any] | None) -> CodeUsage:
    if not isinstance(raw, Mapping):
        return CodeUsage()
    in_tok = int(raw.get("input_tokens") or raw.get("prompt_tokens") or 0)
    out_tok = int(raw.get("output_tokens") or raw.get("completion_tokens") or 0)
    details = raw.get("prompt_tokens_details")
    cached_from_details = (
        int(details.get("cached_tokens") or 0) if isinstance(details, Mapping) else 0
    )
    cache_read = int(
        raw.get("cache_read_tokens") or raw.get("cache_read_input_tokens") or cached_from_details
    )
    cache_create = int(
        raw.get("cache_creation_tokens") or raw.get("cache_creation_input_tokens") or 0
    )
    hit_rate = float(
        raw.get("cache_hit_rate") or (round(cache_read / in_tok, 4) if in_tok > 0 else 0.0)
    )
    return CodeUsage(
        input_tokens=in_tok,
        output_tokens=out_tok,
        cache_read_tokens=cache_read,
        cache_creation_tokens=cache_create,
        cache_hit_rate=hit_rate,
        model_calls=int(raw.get("model_calls") or 0),
        usd=float(raw.get("usd") or 0.0),
    )


def _parse_json_stdout(stdout: str) -> dict[str, Any]:
    text = (stdout or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        for line in reversed(text.splitlines()):
            line_s = line.strip()
            if line_s.startswith("{") and line_s.endswith("}"):
                try:
                    parsed = json.loads(line_s)
                    if isinstance(parsed, dict):
                        return parsed
                except json.JSONDecodeError:
                    continue
        return {}


class EchoCodeClient:
    """Thin zero-coupling client for Echo coding runs (HTTP + CLI subprocess)."""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        timeout: float = 120.0,
        executable: tuple[str, ...] | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/") if base_url else None
        self.api_key = api_key
        self.timeout = float(timeout)
        self.executable = executable or (sys.executable, "-m", "runtime.cli")
        self._transport = transport

    def complete(
        self,
        prompt: str,
        *,
        model: str = "auto",
        system_prompt: str | None = None,
        messages: list[dict[str, Any]] | None = None,
        extra_body: dict[str, Any] | None = None,
    ) -> CodeRunResult:
        """Execute a single completion call against an OpenAI-compatible HTTP endpoint."""
        if not self.base_url:
            raise ValueError("base_url is required for EchoCodeClient.complete()")
        msg_list: list[dict[str, Any]] = []
        if system_prompt:
            msg_list.append({"role": "system", "content": system_prompt})
        if messages:
            msg_list.extend(messages)
        else:
            msg_list.append({"role": "user", "content": prompt})
        body: dict[str, Any] = {"model": model, "messages": msg_list}
        if extra_body:
            body.update(extra_body)
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        started = time.perf_counter()
        with httpx.Client(timeout=self.timeout, transport=self._transport) as client:
            response = client.post(
                f"{self.base_url}/v1/chat/completions",
                json=body,
                headers=headers,
            )
            response.raise_for_status()
            data = response.json()
        duration_ms = round((time.perf_counter() - started) * 1000, 1)
        if not isinstance(data, dict):
            return CodeRunResult(
                success=False, error="invalid response payload", duration_ms=duration_ms
            )
        choices = data.get("choices") or []
        first = choices[0] if choices and isinstance(choices[0], dict) else {}
        message = first.get("message") if isinstance(first.get("message"), dict) else {}
        content = message.get("content")
        text = content if isinstance(content, str) else ""
        usage = _extract_usage_from_dict(data.get("usage"))
        return CodeRunResult(
            success=True,
            final_answer=text,
            model=str(data.get("model") or model),
            execution_engine="http",
            duration_ms=duration_ms,
            usage=usage,
            raw_payload=data,
        )

    def _build_cli_args(
        self,
        prompt: str,
        *,
        options: CodeRunOptions,
        output_format: str,
    ) -> list[str]:
        cmd = [*self.executable, "--no-color", "code", prompt, "--output-format", output_format]
        if options.engine:
            cmd.extend(["--engine", options.engine])
        if options.model:
            cmd.extend(["--model", options.model])
        if options.cwd:
            cmd.extend(["--cwd", str(Path(options.cwd))])
        if options.permission_mode:
            cmd.extend(["--permission-mode", options.permission_mode])
        if options.max_iterations:
            cmd.extend(["--max-iterations", str(options.max_iterations)])
        if options.max_tokens:
            cmd.extend(["--max-tokens", str(options.max_tokens)])
        if options.max_usd:
            cmd.extend(["--max-usd", str(options.max_usd)])
        if options.continue_session:
            cmd.append("--continue")
        if options.resume:
            cmd.extend(["--resume", options.resume])
        if options.hooks_config:
            cmd.extend(["--hooks-config", options.hooks_config])
        if options.diff_out:
            cmd.extend(["--diff-out", options.diff_out])
        if options.json_report:
            cmd.extend(["--json-report", options.json_report])
        if options.native_loop:
            cmd.append("--native-loop")
        if options.react_loop:
            cmd.append("--react-loop")
        if options.mock_response is not None:
            cmd.extend(["--mock-response", options.mock_response])
        return cmd

    def run_cli(
        self,
        prompt: str,
        *,
        options: CodeRunOptions | None = None,
        env: Mapping[str, str] | None = None,
    ) -> CodeRunResult:
        """Run ``echo-ai code`` synchronously in JSON mode and parse the result."""
        opts = options or CodeRunOptions()
        cmd = self._build_cli_args(prompt, options=opts, output_format="json")
        run_env = {**os.environ, **(dict(env) if env else {})}
        started = time.perf_counter()
        proc = subprocess.run(
            cmd,
            cwd=opts.cwd or None,
            env=run_env,
            capture_output=True,
            text=True,
            timeout=self.timeout,
            check=False,
        )
        duration_ms = round((time.perf_counter() - started) * 1000, 1)
        payload = _parse_json_stdout(proc.stdout)
        if not payload:
            err = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
            return CodeRunResult(
                success=False,
                execution_engine=opts.engine,
                model=opts.model or "",
                duration_ms=duration_ms,
                error=err,
            )
        return CodeRunResult(
            success=bool(payload.get("success")) and proc.returncode == 0,
            final_answer=str(payload.get("final_answer") or ""),
            session_id=payload.get("session_id"),
            execution_engine=str(payload.get("execution_engine") or opts.engine),
            model=str(payload.get("model") or opts.model or ""),
            duration_ms=float(payload.get("duration_ms") or duration_ms),
            usage=_extract_usage_from_dict(payload.get("usage")),
            tools_called=[str(t) for t in (payload.get("tools_called") or [])],
            files_changed=[str(f) for f in (payload.get("files_changed") or [])],
            error=(
                None
                if bool(payload.get("success")) and proc.returncode == 0
                else (proc.stderr.strip() or f"exit code {proc.returncode}")
            ),
            raw_payload=payload,
        )

    def stream_cli(
        self,
        prompt: str,
        *,
        options: CodeRunOptions | None = None,
        env: Mapping[str, str] | None = None,
    ) -> Iterator[CodeStreamEvent]:
        """Run ``echo-ai code`` with ``--output-format stream-json`` and yield events."""
        opts = options or CodeRunOptions()
        cmd = self._build_cli_args(prompt, options=opts, output_format="stream-json")
        run_env = {**os.environ, **(dict(env) if env else {})}
        proc = subprocess.Popen(
            cmd,
            cwd=opts.cwd or None,
            env=run_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        try:
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    parsed = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(parsed, dict):
                    yield CodeStreamEvent(
                        type=str(parsed.get("type") or "unknown"),
                        data=parsed,
                    )
        finally:
            if proc.stdout is not None:
                proc.stdout.close()
            if proc.stderr is not None:
                proc.stderr.close()
            proc.wait(timeout=10)


__all__ = [
    "CodeRunOptions",
    "CodeRunResult",
    "CodeStreamEvent",
    "CodeUsage",
    "EchoCodeClient",
    "compute_cache_weighted_tokens",
]
