"""Evaluate reference implementations or model endpoints against the same task fixtures."""

from __future__ import annotations

import json
import math
import os
import socket
import tempfile
import time
import urllib.request
from collections import defaultdict
from collections.abc import Sequence
from contextlib import nullcontext
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from runtime.execution.host_model_bridge import HostModelBridge, UpstreamModelSpec
from runtime.sensing.model_router.prefix_stability import PrefixStabilityTracker

from benchmarks.eval_harness import Verdict
from tools.eval.eval_trends import (
    append_history_entry,
    comparison_scope,
    load_history,
    render_trend_markdown_section,
    render_trends_svg,
)
from tools.eval.tasks.base import MultiStepTask
from tools.eval.tasks.toolbox import TaskToolbox
from tools.eval.trajectory_exporter import (
    distill_tool_repair_hints,
    export_dpo_pairs_jsonl,
    export_sft_jsonl,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_REPORT_DIR = REPO_ROOT / "tools" / "eval" / "reports"
REFERENCE_SCOPE = (
    "Offline reference solutions exercise task fixtures and graders. "
    "Token counts and TTFT are synthetic. No model was called."
)
ENDPOINT_SCOPE = (
    "Configured endpoint trials use the evaluation tool loop and simulated browser and engineering "
    "tools. Cost is estimated. Endpoint identity and production agent performance are unverified."
)

# (input_usd_per_1m, cached_input_usd_per_1m, output_usd_per_1m)
MODEL_PRICING_PER_1M_USD: dict[str, tuple[float, float, float]] = {
    "deterministic-reference": (0.0, 0.0, 0.0),
    "qwen3.5-flash": (0.15, 0.03, 0.60),
    "qwen3.5-plus": (0.80, 0.20, 2.40),
    "octopus-agent": (0.50, 0.10, 1.50),
    "gpt-4o": (2.50, 1.25, 10.00),
    "gpt-4o-mini": (0.15, 0.075, 0.60),
    "claude-sonnet-4": (3.00, 0.30, 15.00),
    "claude-sonnet-4-6": (3.00, 0.30, 15.00),
    "gemini-2.5-flash": (0.15, 0.0375, 0.60),
    "gemini-2.5-pro": (1.25, 0.3125, 10.00),
    "deepseek-chat": (0.27, 0.07, 1.10),
}


def estimate_cost_usd(
    model: str,
    input_tokens: int,
    output_tokens: int,
    cached_tokens: int = 0,
) -> float:
    """Compute estimated USD cost with cached prompt token discount."""
    in_rate, cache_rate, out_rate = MODEL_PRICING_PER_1M_USD.get(
        model,
        MODEL_PRICING_PER_1M_USD.get(model.lower(), (0.50, 0.125, 1.50)),
    )
    cached = max(0, min(int(cached_tokens), int(input_tokens)))
    uncached = max(0, int(input_tokens) - cached)
    usd = (
        (uncached / 1_000_000.0) * in_rate
        + (cached / 1_000_000.0) * cache_rate
        + (max(0, int(output_tokens)) / 1_000_000.0) * out_rate
    )
    return round(usd, 6)


def percentile(values: Sequence[float], pct: float) -> float:
    """Compute linear-interpolated percentile (0..100) for non-empty sequences."""
    if not values:
        return 0.0
    ordered = sorted(float(v) for v in values)
    if len(ordered) == 1:
        return round(ordered[0], 3)
    rank = (max(0.0, min(100.0, pct)) / 100.0) * (len(ordered) - 1)
    lo = int(math.floor(rank))
    hi = min(len(ordered) - 1, int(math.ceil(rank)))
    frac = rank - lo
    return round(ordered[lo] + (ordered[hi] - ordered[lo]) * frac, 3)


_PROVIDER_ENV_PRESETS: tuple[tuple[str, str, str], ...] = (
    ("ECHO_EVAL_API_KEY", "https://api.echo-age.com", "qwen3.5-flash"),
    ("OPENAI_API_KEY", "https://api.openai.com/v1", "gpt-4o-mini"),
    ("ANTHROPIC_API_KEY", "https://api.anthropic.com", "claude-sonnet-4-6"),
    ("DEEPSEEK_API_KEY", "https://api.deepseek.com", "deepseek-chat"),
    ("DASHSCOPE_API_KEY", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.5-flash"),
    ("OPENROUTER_API_KEY", "https://openrouter.ai/api/v1", "qwen/qwen-2.5-72b-instruct"),
)


def _ollama_reachable(host: str = "127.0.0.1", port: int = 11434) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.25):
            return True
    except OSError:
        return False


def _discover_custom_model_entry(preferred_model: str | None = None) -> dict[str, str] | None:
    """Discover a configured BYOK entry from Echo's ``custom_models.json`` stores."""
    catalog: dict[str, Any] = {}
    try:
        from runtime.platform.models.custom_model_flags import read_custom_models

        loaded = read_custom_models()
        if isinstance(loaded, dict):
            catalog.update(loaded)
    except Exception:  # noqa: BLE001 — optional runtime helper fallback
        pass

    if not catalog:
        extra_paths = [
            Path(os.environ.get("ECHO_DATA_DIR") or "") / "custom_models.json",
            Path(os.environ.get("APPDATA") or "") / "echo-frontend" / "data" / "custom_models.json",
            Path(os.environ.get("LOCALAPPDATA") or "") / "EchoAI" / "custom_models.json",
            Path.home() / ".echo" / "custom_models.json",
        ]
        for path in extra_paths:
            if not str(path) or not path.is_file():
                continue
            try:
                parsed = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(parsed, dict) and parsed:
                    catalog.update(parsed)
                    break
            except (OSError, ValueError):
                continue

    candidates: list[dict[str, str]] = []
    for entry_id, raw in catalog.items():
        if not isinstance(raw, dict):
            continue
        key = str(raw.get("api_key") or "").strip()
        provider = (
            str(raw.get("provider") or ("anthropic" if key.startswith("sk-ant-") else "openai"))
            .strip()
            .lower()
        )
        base = str(
            raw.get("base_url") or ("https://api.anthropic.com" if provider == "anthropic" else "")
        ).strip()
        model_id = str(raw.get("model") or raw.get("model_id") or entry_id).strip()
        if key and base and model_id:
            candidates.append(
                {
                    "provider": provider,
                    "base_url": base.rstrip("/"),
                    "model": model_id,
                    "api_key": key,
                }
            )

    if not candidates:
        return None
    if preferred_model:
        for item in candidates:
            if item["model"] == preferred_model:
                return item
    return candidates[0]


def resolve_live_model_config(
    *,
    base_url: str | None = None,
    model: str | None = None,
    api_key: str | None = None,
) -> dict[str, Any]:
    """Resolve OpenAI/Anthropic endpoint defaults & readiness from CLI, env, or custom_models.json."""
    source = "unconfigured"
    detected_provider = "oct"
    detected_key = api_key or ""
    preset_url = ""
    preset_model = ""
    if detected_key:
        source = "cli"
        if detected_key.startswith("sk-ant-"):
            detected_provider = "anthropic"
    else:
        for env_key, p_url, p_model in _PROVIDER_ENV_PRESETS:
            val = os.environ.get(env_key, "").strip()
            if val:
                detected_key = val
                detected_provider = env_key.replace("_API_KEY", "").lower()
                preset_url = p_url
                preset_model = p_model
                source = f"env:{env_key}"
                break

    if not detected_key:
        custom = _discover_custom_model_entry(model)
        if custom is not None:
            detected_key = custom["api_key"]
            detected_provider = custom["provider"]
            preset_url = custom["base_url"]
            preset_model = custom["model"]
            source = "custom_models.json"

    if not detected_key and not base_url and _ollama_reachable():
        detected_provider = "ollama"
        preset_url = "http://127.0.0.1:11434/v1"
        preset_model = os.environ.get("ECHO_EVAL_MODEL") or "qwen2.5-coder:7b"
        detected_key = "ollama"
        source = "ollama"

    cfg_base = ""
    cfg_model = ""
    cfg_path = REPO_ROOT / "config.local.yaml"
    needs_defaults = not (base_url or preset_url) or not (model or preset_model)
    if needs_defaults and cfg_path.is_file():
        try:
            import yaml

            parsed = yaml.safe_load(cfg_path.read_text(encoding="utf-8")) or {}
            oct_cfg = parsed.get("oct") if isinstance(parsed, dict) else {}
            if isinstance(oct_cfg, dict):
                cfg_base = str(oct_cfg.get("base_url") or "").strip()
                cfg_model = str(oct_cfg.get("default_model") or "").strip()
        except Exception:  # noqa: BLE001 — optional config parse fallback
            pass

    resolved_url = (
        base_url
        or os.environ.get("ECHO_EVAL_BASE_URL")
        or os.environ.get("OPENAI_BASE_URL")
        or preset_url
        or cfg_base
        or "https://api.echo-age.com"
    ).rstrip("/")
    resolved_model = (
        model or os.environ.get("ECHO_EVAL_MODEL") or preset_model or cfg_model or "qwen3.5-flash"
    )
    ready = bool(detected_key)
    hint = (
        ""
        if ready
        else "Set ECHO_EVAL_API_KEY / OPENAI_API_KEY / DEEPSEEK_API_KEY / ANTHROPIC_API_KEY or save a key in custom_models.json."
    )
    return {
        "provider": detected_provider,
        "base_url": resolved_url,
        "model": resolved_model,
        "api_key": detected_key,
        "source": source,
        "ready": ready,
        "hint": hint,
    }


def _stream_chat_completion(
    *,
    base_url: str,
    model: str,
    api_key: str,
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]],
    timeout_s: float = 60.0,
) -> dict[str, Any]:
    """POST /v1/chat/completions with SSE streaming; measures exact TTFT."""
    endpoint = (
        base_url
        if base_url.endswith("/chat/completions")
        else (
            f"{base_url}/chat/completions"
            if base_url.endswith("/v1")
            else f"{base_url}/v1/chat/completions"
        )
    )
    body = json.dumps(
        {
            "model": model,
            "messages": messages,
            "tools": tools,
            "temperature": 0.0,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
    ).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    req = urllib.request.Request(endpoint, data=body, headers=headers, method="POST")
    t_start = time.perf_counter()
    first_token_at: float | None = None
    content_parts: list[str] = []
    tool_acc: dict[int, dict[str, Any]] = {}
    usage: dict[str, Any] = {}

    with urllib.request.urlopen(req, timeout=timeout_s) as resp:  # noqa: S310
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line.startswith("data:"):
                continue
            payload_str = line[5:].strip()
            if payload_str == "[DONE]":
                break
            if not payload_str:
                continue
            chunk = json.loads(payload_str)
            if isinstance(chunk.get("usage"), dict):
                usage = chunk["usage"]
            choices = chunk.get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            if first_token_at is None and (delta.get("content") or delta.get("tool_calls")):
                first_token_at = time.perf_counter()
            if delta.get("content"):
                content_parts.append(str(delta["content"]))
            for tc in delta.get("tool_calls") or []:
                idx = int(tc.get("index", 0))
                slot = tool_acc.setdefault(idx, {"id": "", "name": "", "arguments": []})
                if tc.get("id"):
                    slot["id"] = str(tc["id"])
                fn = tc.get("function") or {}
                if fn.get("name"):
                    slot["name"] += str(fn["name"])
                if fn.get("arguments"):
                    slot["arguments"].append(str(fn["arguments"]))

    t_end = time.perf_counter()
    if first_token_at is None:
        raise ValueError("model endpoint returned no content or tool calls")
    ttft_ms = (first_token_at - t_start) * 1000.0
    parsed_calls = [
        {
            "id": slot["id"] or f"call_{idx}",
            "type": "function",
            "function": {"name": slot["name"], "arguments": "".join(slot["arguments"]) or "{}"},
        }
        for idx, slot in sorted(tool_acc.items())
    ]
    prompt_tok = int(usage.get("prompt_tokens") or 0)
    comp_tok = int(usage.get("completion_tokens") or 0)
    cached_tok = int(
        (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
        or usage.get("prompt_cache_hit_tokens")
        or 0
    )
    return {
        "content": "".join(content_parts),
        "tool_calls": parsed_calls,
        "ttft_ms": round(ttft_ms, 3),
        "latency_ms": round((t_end - t_start) * 1000.0, 3),
        "input_tokens": prompt_tok,
        "output_tokens": comp_tok,
        "cached_tokens": cached_tok,
    }


def _run_live_trial(
    task: MultiStepTask,
    *,
    base_url: str,
    model: str,
    api_key: str,
    max_turns: int,
    timeout_s: float,
    prefix_tracker: PrefixStabilityTracker | None = None,
) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix=f"echo-live-{task.id}-") as td:
        root = Path(td)
        tb = TaskToolbox(root, live=True)
        state = task.setup_fn(root, tb)
        sys_prompt = (
            "You are executing an isolated benchmark task. Use the provided tools to inspect "
            "the workspace/browser/MCP inputs, make the required changes, verify results, "
            "and then state the concise outcome."
        )
        messages: list[dict[str, Any]] = [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": task.prompt},
        ]
        tools = tb.openai_tool_schemas()
        t0 = time.perf_counter()
        first_ttft_ms: float | None = None
        in_tok = out_tok = cached_tok = 0
        final_text = ""
        error_msg = ""

        try:
            for _turn in range(max_turns):
                if prefix_tracker is not None:
                    prefix_tracker.observe(system_prompt=sys_prompt, tools=tools)
                res = _stream_chat_completion(
                    base_url=base_url,
                    model=model,
                    api_key=api_key,
                    messages=messages,
                    tools=tools,
                    timeout_s=timeout_s,
                )
                if first_ttft_ms is None:
                    first_ttft_ms = res["ttft_ms"]
                in_tok += res["input_tokens"]
                out_tok += res["output_tokens"]
                cached_tok += res["cached_tokens"]
                tcalls = res["tool_calls"]
                if not tcalls:
                    final_text = res["content"]
                    break
                messages.append(
                    {"role": "assistant", "content": res["content"] or None, "tool_calls": tcalls}
                )
                for tc in tcalls:
                    fn_name = tc["function"]["name"]
                    fn_args = json.loads(tc["function"]["arguments"] or "{}")
                    try:
                        out = tb.dispatch_tool(fn_name, fn_args)
                    except Exception as exc:  # noqa: BLE001 — return tool error to model
                        out = json.dumps({"error": str(exc)})
                    messages.append({"role": "tool", "tool_call_id": tc["id"], "content": out})
        except Exception as exc:  # noqa: BLE001 — capture live transport/model failure cleanly
            error_msg = f"live_error: {exc}"

        total_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        verdict = (
            Verdict(passed=False, score=0.0, reason=error_msg)
            if error_msg
            else task.grade_fn(root, state, tb, final_text)
        )
        return {
            "task_id": task.id,
            "category": task.category,
            "prompt": task.prompt,
            "model": model,
            "passed": bool(verdict.passed),
            "score": float(verdict.score),
            "reason": verdict.reason,
            "final_text": final_text,
            "ttft_ms": round(first_ttft_ms if first_ttft_ms is not None else total_ms, 3),
            "latency_ms": total_ms,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cached_tokens": cached_tok,
            "cost_usd": estimate_cost_usd(model, in_tok, out_tok, cached_tok),
            "tool_calls": len(tb.tool_calls),
            "tool_trace": list(tb.tool_calls),
            "messages": [*messages, {"role": "assistant", "content": final_text}],
        }


def _run_deterministic_trial(task: MultiStepTask) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix=f"echo-eval-{task.id}-") as td:
        root = Path(td)
        tb = TaskToolbox(root)
        t0 = time.perf_counter()
        state = task.setup_fn(root, tb)
        t_after_setup = time.perf_counter()
        final_text = task.reference_fn(root, state, tb)
        t_after_run = time.perf_counter()
        verdict = task.grade_fn(root, state, tb, final_text)

        ttft_ms = round(max(0.05, (t_after_setup - t0) * 1000.0 + 0.15), 3)
        total_ms = round(max(ttft_ms, (t_after_run - t0) * 1000.0), 3)
        est_in = 180 + len(tb.tool_calls) * 95
        est_out = 45 + len(tb.tool_calls) * 32
        return {
            "task_id": task.id,
            "category": task.category,
            "prompt": task.prompt,
            "model": "deterministic-reference",
            "passed": bool(verdict.passed),
            "score": float(verdict.score),
            "reason": verdict.reason,
            "final_text": final_text,
            "ttft_ms": ttft_ms,
            "latency_ms": total_ms,
            "input_tokens": est_in,
            "output_tokens": est_out,
            "cached_tokens": 0,
            "cost_usd": 0.0,
            "tool_calls": len(tb.tool_calls),
            "tool_trace": list(tb.tool_calls),
        }


def run_multi_step_suite(
    tasks: Sequence[MultiStepTask],
    *,
    k: int = 1,
    live: bool = False,
    base_url: str | None = None,
    model: str | None = None,
    api_key: str | None = None,
    max_turns: int = 8,
    timeout_s: float = 60.0,
    via_bridge: bool = False,
    engine_label: str = "echo",
    extra_invariants: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run multi-step tasks (deterministic or live streaming) and build metrics."""
    if not tasks:
        raise ValueError("at least one multi-step task is required")
    if k < 1:
        raise ValueError("k must be positive")
    cfg = resolve_live_model_config(base_url=base_url, model=model, api_key=api_key) if live else {}
    active_model = cfg["model"] if live else "deterministic-reference"
    k_val = int(k)

    task_rows: list[dict[str, Any]] = []
    trial_records: list[dict[str, Any]] = []
    all_ttft: list[float] = []
    all_latency: list[float] = []
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    prefix_tracker = PrefixStabilityTracker()
    degraded_params: list[str] = []

    use_bridge = live and (via_bridge or cfg.get("provider") == "anthropic")
    bridge_cm = (
        HostModelBridge(
            UpstreamModelSpec(
                provider=str(cfg.get("provider") or "openai"),
                base_url=str(cfg["base_url"]),
                model=str(cfg["model"]),
                api_key=str(cfg["api_key"]),
                timeout_s=timeout_s,
            )
        )
        if use_bridge
        else None
    )

    with bridge_cm if bridge_cm is not None else nullcontext():
        run_url = bridge_cm.base_url if bridge_cm is not None else cfg.get("base_url", "")
        run_key = bridge_cm.token if bridge_cm is not None else cfg.get("api_key", "")

        for task in tasks:
            trials: list[dict[str, Any]] = []
            for _ in range(k_val):
                trial = (
                    _run_live_trial(
                        task,
                        base_url=run_url,
                        model=cfg["model"],
                        api_key=run_key,
                        max_turns=max_turns,
                        timeout_s=timeout_s,
                        prefix_tracker=prefix_tracker,
                    )
                    if live
                    else _run_deterministic_trial(task)
                )
                trials.append(trial)
                trial_records.append(trial)
                all_ttft.append(trial["ttft_ms"])
                all_latency.append(trial["latency_ms"])

            passes = sum(1 for t in trials if t["passed"])
            pass_at_1 = 1.0 if trials[0]["passed"] else 0.0
            pass_at_k = 1.0 if passes >= 1 else 0.0
            pass_pow_k = 1.0 if passes == k_val else 0.0
            row = {
                "id": task.id,
                "category": task.category,
                "title": task.title,
                "difficulty": task.difficulty,
                "k": k_val,
                "passes": passes,
                "pass_at_1": pass_at_1,
                "pass_at_k": pass_at_k,
                "pass_pow_k": pass_pow_k,
                "avg_ttft_ms": round(sum(t["ttft_ms"] for t in trials) / k_val, 3),
                "avg_latency_ms": round(sum(t["latency_ms"] for t in trials) / k_val, 3),
                "input_tokens": sum(t["input_tokens"] for t in trials),
                "output_tokens": sum(t["output_tokens"] for t in trials),
                "cached_tokens": sum(t["cached_tokens"] for t in trials),
                "cost_usd": round(sum(t["cost_usd"] for t in trials), 6),
                "avg_tool_calls": round(sum(t["tool_calls"] for t in trials) / k_val, 2),
                "last_reason": trials[-1]["reason"],
                "passed": passes == k_val,
            }
            task_rows.append(row)
            by_cat[task.category].append(row)

        if bridge_cm is not None:
            degraded_params = list(bridge_cm.capabilities.degraded_params)

    total_tasks = len(task_rows)
    passed_trials = sum(r["passes"] for r in task_rows)
    total_cost = round(sum(r["cost_usd"] for r in task_rows), 6)
    categories_summary = {
        cat: {
            "count": len(rows),
            "pass_at_1": round(sum(r["pass_at_1"] for r in rows) / len(rows), 4),
            "pass_at_k": round(sum(r["pass_at_k"] for r in rows) / len(rows), 4),
            "pass_pow_k": round(sum(r["pass_pow_k"] for r in rows) / len(rows), 4),
            "ttft_p50_ms": percentile([r["avg_ttft_ms"] for r in rows], 50.0),
            "avg_latency_ms": round(sum(r["avg_latency_ms"] for r in rows) / len(rows), 3),
            "cost_usd": round(sum(r["cost_usd"] for r in rows), 6),
        }
        for cat, rows in sorted(by_cat.items())
    }

    prefix_summary = prefix_tracker.summary()
    summary = {
        "total_tasks": len(task_rows),
        "total_trials": len(trial_records),
        "passed_trials": passed_trials,
        "trial_pass_rate": passed_trials / len(trial_records),
        "k": k_val,
        "pass_at_1": round(sum(r["pass_at_1"] for r in task_rows) / total_tasks, 4),
        "pass_at_k": round(sum(r["pass_at_k"] for r in task_rows) / total_tasks, 4),
        "pass_pow_k": round(sum(r["pass_pow_k"] for r in task_rows) / total_tasks, 4),
        "ttft_mean_ms": round(sum(all_ttft) / len(all_ttft), 3) if all_ttft else 0.0,
        "ttft_p50_ms": percentile(all_ttft, 50.0),
        "ttft_p95_ms": percentile(all_ttft, 95.0),
        "avg_latency_ms": round(sum(all_latency) / len(all_latency), 3) if all_latency else 0.0,
        "total_input_tokens": sum(r["input_tokens"] for r in task_rows),
        "total_output_tokens": sum(r["output_tokens"] for r in task_rows),
        "total_cached_tokens": sum(r["cached_tokens"] for r in task_rows),
        "total_cost_usd": total_cost,
        "avg_cost_per_task_usd": round(total_cost / total_tasks, 6),
        "prefix_cache_hit_rate": prefix_summary["hit_rate"],
        "degraded_params": degraded_params,
    }
    return {
        "schema": "echo.e2e_eval_dashboard.v1",
        "generated_at": datetime.now(UTC).isoformat(),
        "engine": engine_label,
        "via_bridge": use_bridge,
        "mode": "live" if live else "deterministic",
        "evidence_kind": "model_endpoint_trials" if live else "reference_self_test",
        "evidence_scope": ENDPOINT_SCOPE if live else REFERENCE_SCOPE,
        "telemetry_source": "endpoint_stream" if live else "synthetic_reference",
        "live_endpoint_requested": live,
        "production_agent_evaluated": False,
        "model": active_model,
        "endpoint": "host-model-bridge"
        if use_bridge
        else (cfg["base_url"] if live else "in-process"),
        "sandbox_posture": (
            {"backend": "runtime-selected", "mode": "strict", "enforcement": "full-required"}
            if live
            else {"backend": "trusted-reference", "mode": "direct", "enforcement": "none"}
        ),
        "summary": summary,
        "categories": categories_summary,
        "invariants": list(extra_invariants or ()),
        "tasks": task_rows,
        "trial_records": trial_records,
        "all_passed": all(r["pass_pow_k"] == 1.0 for r in task_rows)
        and (
            extra_invariants is None
            or (
                bool(extra_invariants)
                and all(inv.get("pass_pow_k") == 1.0 for inv in extra_invariants)
            )
        ),
    }


def run_multi_engine_comparison(
    tasks: Sequence[MultiStepTask],
    *,
    engines: Sequence[str],
    k: int = 1,
    live: bool = False,
    base_url: str | None = None,
    model: str | None = None,
    api_key: str | None = None,
    max_turns: int = 8,
    timeout_s: float = 60.0,
    extra_invariants: Sequence[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Compare route labels using the same endpoint, evaluation loop and task set."""
    reports: list[dict[str, Any]] = []
    leaderboard: list[dict[str, Any]] = []
    for eng in engines:
        clean = eng.strip()
        if not clean:
            continue
        use_bridge = "bridge" in clean or clean in {"codex", "opencode", "dsh", "acp"}
        rep = run_multi_step_suite(
            tasks,
            k=k,
            live=live,
            base_url=base_url,
            model=model,
            api_key=api_key,
            max_turns=max_turns,
            timeout_s=timeout_s,
            via_bridge=use_bridge,
            engine_label=clean,
            extra_invariants=(extra_invariants if not reports else None),
        )
        s = rep["summary"]
        reports.append(rep)
        leaderboard.append(
            {
                "engine": clean,
                "via_bridge": rep["via_bridge"],
                "pass_at_1": s["pass_at_1"],
                "pass_pow_k": s["pass_pow_k"],
                "ttft_p50_ms": s["ttft_p50_ms"],
                "ttft_p95_ms": s["ttft_p95_ms"],
                "total_cost_usd": s["total_cost_usd"],
                "prefix_cache_hit_rate": s["prefix_cache_hit_rate"],
            }
        )
    if not reports:
        raise ValueError("at least one route label is required")
    primary = dict(reports[0])
    primary["evidence_scope"] += (
        " Route labels share one evaluator and model. Summary metrics cover the first route. "
        "No external engine runtime was launched."
    )
    primary["engine_leaderboard"] = leaderboard
    primary["all_passed"] = all(r["all_passed"] for r in reports)
    return primary


def compare_with_baseline(
    current: dict[str, Any],
    baseline: dict[str, Any],
    *,
    max_pass_drop: float = 0.02,
    max_ttft_regression_pct: float = 25.0,
    max_cost_regression_pct: float = 25.0,
) -> dict[str, Any]:
    """Compare current eval report against a saved baseline report."""
    cur_s = current.get("summary") or {}
    base_s = baseline.get("summary") or {}
    current_scope = comparison_scope(current)
    base_scope = comparison_scope(baseline)
    mismatches = [key for key in current_scope if current_scope[key] != base_scope[key]]
    if mismatches:
        return {"comparable": False, "mismatches": mismatches, "regressed": None}

    d_pass1 = round(float(cur_s.get("pass_at_1", 0.0)) - float(base_s.get("pass_at_1", 0.0)), 4)
    d_pass_k = round(float(cur_s.get("pass_pow_k", 0.0)) - float(base_s.get("pass_pow_k", 0.0)), 4)
    d_ttft_p50 = round(
        float(cur_s.get("ttft_p50_ms", 0.0)) - float(base_s.get("ttft_p50_ms", 0.0)), 3
    )
    d_ttft_p95 = round(
        float(cur_s.get("ttft_p95_ms", 0.0)) - float(base_s.get("ttft_p95_ms", 0.0)), 3
    )
    d_cost = round(
        float(cur_s.get("total_cost_usd", 0.0)) - float(base_s.get("total_cost_usd", 0.0)), 6
    )

    cur_by_id = {t["id"]: t for t in current.get("tasks", [])}
    base_by_id = {t["id"]: t for t in baseline.get("tasks", [])}
    newly_failed = sorted(
        tid
        for tid, row in cur_by_id.items()
        if not row.get("passed") and base_by_id.get(tid, {}).get("passed")
    )
    newly_fixed = sorted(
        tid
        for tid, row in cur_by_id.items()
        if row.get("passed") and tid in base_by_id and not base_by_id[tid].get("passed")
    )

    reasons: list[str] = []
    if d_pass1 < -abs(max_pass_drop):
        reasons.append(f"pass@1 dropped by {abs(d_pass1):.2%}")
    if d_pass_k < -abs(max_pass_drop):
        reasons.append(f"pass^k dropped by {abs(d_pass_k):.2%}")
    if newly_failed:
        reasons.append(f"newly failing tasks: {', '.join(newly_failed[:5])}")
    base_p95 = float(base_s.get("ttft_p95_ms") or 0.0)
    measured = current.get("mode") != "deterministic"
    if measured and base_p95 > 5.0 and ((d_ttft_p95 / base_p95) * 100.0) > max_ttft_regression_pct:
        reasons.append(f"TTFT p95 regressed by +{(d_ttft_p95 / base_p95) * 100.0:.1f}%")
    base_cost = float(base_s.get("total_cost_usd") or 0.0)
    if measured and base_cost > 0.0 and ((d_cost / base_cost) * 100.0) > max_cost_regression_pct:
        reasons.append(f"cost regressed by +{(d_cost / base_cost) * 100.0:.1f}%")

    return {
        "comparable": True,
        "baseline_generated_at": baseline.get("generated_at", "unknown"),
        "delta_pass_at_1": d_pass1,
        "delta_pass_pow_k": d_pass_k,
        "delta_ttft_p50_ms": d_ttft_p50,
        "delta_ttft_p95_ms": d_ttft_p95,
        "delta_cost_usd": d_cost,
        "newly_failed": newly_failed,
        "newly_fixed": newly_fixed,
        "regressed": len(reasons) > 0,
        "regression_reasons": reasons,
    }


def render_markdown_dashboard(
    report: dict[str, Any],
    diff: dict[str, Any] | None = None,
    history_entries: Sequence[dict[str, Any]] | None = None,
) -> str:
    """Render a concise, scannable Markdown scorecard & regression report."""
    s = report["summary"]
    posture = report.get("sandbox_posture") or {}
    trial_metrics = []
    if "passed_trials" in s:
        trial_metrics.append(
            f"| Trial pass rate | `{s['passed_trials']}/{s['total_trials']}` (`{s['trial_pass_rate']:.2%}`) |"
        )
    lines = [
        "# Echo Task Evaluation",
        "",
        report.get("evidence_scope")
        or (REFERENCE_SCOPE if report.get("mode") == "deterministic" else ENDPOINT_SCOPE),
        "",
        f"- **Generated**: `{report['generated_at']}`",
        f"- **Mode / Model**: `{report['mode']}` / `{report['model']}` (`{report['endpoint']}`)",
        f"- **Python check policy** `{posture.get('backend')}` (`enforcement={posture.get('enforcement')}`)",
        "",
        "## Executive Scorecard",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Tasks | `{s['total_tasks']}` (`k={s['k']}`) |",
        *trial_metrics,
        f"| Pass@1 | `{s['pass_at_1']:.2%}` |",
        f"| Pass@k | `{s['pass_at_k']:.2%}` |",
        f"| Pass^k | `{s['pass_pow_k']:.2%}` |",
        f"| TTFT p50 / p95 | `{s['ttft_p50_ms']:.2f} ms` / `{s['ttft_p95_ms']:.2f} ms` |",
        f"| Avg Task Latency | `{s['avg_latency_ms']:.2f} ms` |",
        f"| Tokens (in / out / cached) | `{s['total_input_tokens']}` / `{s['total_output_tokens']}` / `{s['total_cached_tokens']}` |",
        f"| Total Cost (USD) | `${s['total_cost_usd']:.6f}` (`${s['avg_cost_per_task_usd']:.6f}`/task) |",
        "",
        "## Category Breakdown",
        "",
        "| Category | Tasks | Pass@1 | Pass^k | TTFT p50 (ms) | Avg Latency (ms) | Cost (USD) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for cat, cs in (report.get("categories") or {}).items():
        lines.append(
            f"| `{cat}` | {cs['count']} | {cs['pass_at_1']:.2%} | {cs['pass_pow_k']:.2%} | "
            f"{cs['ttft_p50_ms']:.2f} | {cs['avg_latency_ms']:.2f} | ${cs['cost_usd']:.6f} |"
        )

    if report.get("engine_leaderboard"):
        lines.extend(
            [
                "",
                "## Multi-Engine Leaderboard (route labels only)",
                "",
                "| Engine | Host Bridge | Pass@1 | Pass^k | TTFT p50 / p95 | Cost (USD) |",
                "| --- | --- | ---: | ---: | ---: | ---: |",
            ]
        )
        for row in report["engine_leaderboard"]:
            lines.append(
                f"| `{row['engine']}` | `{row['via_bridge']}` | {row['pass_at_1']:.2%} | {row['pass_pow_k']:.2%} | "
                f"{row['ttft_p50_ms']:.2f} / {row['ttft_p95_ms']:.2f} ms | ${row['total_cost_usd']:.6f} |"
            )

    if report.get("invariants"):
        inv_pass = sum(1 for r in report["invariants"] if r.get("pass_pow_k") == 1.0)
        lines.extend(
            [
                "",
                "## Runtime Invariant Checks",
                "",
                f"- Invariants passed: `{inv_pass}/{len(report['invariants'])}`",
            ]
        )

    if diff and not diff.get("comparable", True):
        lines.extend(
            [
                "",
                "## Baseline comparison skipped",
                "",
                f"Different {', '.join(diff['mismatches'])}.",
            ]
        )
    elif diff is not None:
        badge = "REGRESSION" if diff["regressed"] else "PASS"
        lines.extend(
            [
                "",
                f"## Baseline Comparison (`{badge}`)",
                "",
                f"- **Baseline Timestamp**: `{diff['baseline_generated_at']}`",
                f"- **Delta Pass@1**: `{diff['delta_pass_at_1']:+.2%}` | **Delta Pass^k**: `{diff['delta_pass_pow_k']:+.2%}`",
                f"- **Delta TTFT p50 / p95**: `{diff['delta_ttft_p50_ms']:+.2f} ms` / `{diff['delta_ttft_p95_ms']:+.2f} ms`",
                f"- **Delta Cost**: `${diff['delta_cost_usd']:+.6f}`",
                f"- **Newly Failed**: `{diff['newly_failed']}` | **Newly Fixed**: `{diff['newly_fixed']}`",
            ]
        )
        if diff["regression_reasons"]:
            lines.append(f"- **Reasons**: `{' ; '.join(diff['regression_reasons'])}`")

    failing = [r for r in report.get("tasks", []) if not r.get("passed")]
    lines.extend(["", "## Failing Tasks", ""])
    if not failing:
        lines.append("_None — all tasks passed._")
    else:
        for row in failing:
            lines.append(
                f"- `{row['id']}` (`{row['category']}`): {row['last_reason']} (tools={row['avg_tool_calls']})"
            )
    if history_entries:
        lines.extend(["", render_trend_markdown_section(history_entries)])
    lines.append("")
    return "\n".join(lines)


def write_dashboard_artifacts(
    report: dict[str, Any],
    *,
    report_dir: Path = DEFAULT_REPORT_DIR,
    diff: dict[str, Any] | None = None,
    update_baseline: bool = False,
    record_history: bool = True,
    export_trajectories: bool = False,
) -> dict[str, Path]:
    """Persist latest.json, eval-dashboard.md, trends SVG/JSONL, and optional RL datasets."""
    report_dir.mkdir(parents=True, exist_ok=True)
    latest_json = report_dir / "latest.json"
    dashboard_md = report_dir / "eval-dashboard.md"
    baseline_json = report_dir / "baseline.json"
    history_jsonl = report_dir / "history.jsonl"
    trends_svg = report_dir / "eval-trends.svg"

    compact_report = {k: v for k, v in report.items() if k != "trial_records"}
    payload = dict(compact_report)
    if diff is not None:
        payload["baseline_diff"] = diff
    latest_json.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    if record_history:
        append_history_entry(compact_report, history_jsonl)
    scope = comparison_scope(compact_report)
    history_entries = [
        row for row in load_history(history_jsonl) if row.get("comparison_scope") == scope
    ]
    trends_svg.write_text(render_trends_svg(history_entries), encoding="utf-8")
    dashboard_md.write_text(
        render_markdown_dashboard(compact_report, diff=diff, history_entries=history_entries),
        encoding="utf-8",
    )

    out: dict[str, Path] = {
        "latest_json": latest_json,
        "dashboard_md": dashboard_md,
        "history_jsonl": history_jsonl,
        "trends_svg": trends_svg,
    }
    if update_baseline:
        baseline_json.write_text(
            json.dumps(compact_report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        out["baseline_json"] = baseline_json
    if export_trajectories:
        trials = list(report.get("trial_records") or [])
        sft_path = report_dir / "sft_trajectories.jsonl"
        dpo_path = report_dir / "dpo_pairs.jsonl"
        hints_path = report_dir / "tool_repair_hints.json"
        export_sft_jsonl(trials, sft_path)
        export_dpo_pairs_jsonl(trials, dpo_path)
        distill_tool_repair_hints(trials, hints_path)
        out["sft_jsonl"] = sft_path
        out["dpo_jsonl"] = dpo_path
        out["repair_hints_json"] = hints_path
    return out
