"""Harness SWE-style deterministic evaluation scorecard endpoints."""

from __future__ import annotations

import asyncio
import json
import os
import threading
import time
from pathlib import Path
from typing import Any

from runtime.evals.flagship_benchmark import (
    FLAGSHIP_PILLAR_CATALOG,
    format_flagship_markdown,
    run_flagship_benchmark,
)
from runtime.evals.swe_code_eval import SweTaskResult, run_deterministic_suite
from runtime.evals.swe_snapshot import load_swe_snapshot, save_swe_snapshot

from ._observability_helpers import APIRouter
from ._observability_state import ObservabilityContext

_SUITE_ID = "echo-native-swe-deterministic.v1"
_TASK_CATALOG = [
    {
        "name": "cross_file_signature_refactor",
        "title": "跨文件函数签名重构",
        "description": "在 core/api/cli 多文件同步重构参数签名并跑通 pytest",
    },
    {
        "name": "context_eviction_accuracy",
        "title": "超大型仓库上下文驱逐准确度",
        "description": "验证旧文件读取驱逐后仍保持精确重构无回归",
    },
    {
        "name": "repo_map_symbol_navigation",
        "title": "Repo Map 符号索引导航",
        "description": "基于代码库结构化符号图定位跨模块调用链",
    },
    {
        "name": "broken_patch_atomic_rollback",
        "title": "坏补丁原子回滚保证",
        "description": "验证补丁失败时工作区 100% 原子回滚无脏文件",
    },
]

_FLAGSHIP_LOCK = threading.Lock()
_LATEST_FLAGSHIP_SNAPSHOT: dict[str, Any] | None = None


def _flagship_snapshot_path() -> Path:
    data_dir = os.environ.get("ECHO_DATA_DIR", "").strip()
    base = Path(data_dir) if data_dir else Path.home() / ".echo"
    return base / "state" / "flagship_benchmark_latest.json"


def _load_flagship_snapshot() -> dict[str, Any] | None:
    global _LATEST_FLAGSHIP_SNAPSHOT
    expected_path = str(_flagship_snapshot_path())
    with _FLAGSHIP_LOCK:
        if (
            _LATEST_FLAGSHIP_SNAPSHOT is not None
            and _LATEST_FLAGSHIP_SNAPSHOT.get("_snapshot_path") == expected_path
        ):
            out = dict(_LATEST_FLAGSHIP_SNAPSHOT)
            out.pop("_snapshot_path", None)
            return out
    path = _flagship_snapshot_path()
    try:
        if path.is_file():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                with _FLAGSHIP_LOCK:
                    _LATEST_FLAGSHIP_SNAPSHOT = {**raw, "_snapshot_path": expected_path}
                return dict(raw)
    except Exception:  # noqa: BLE001
        return None
    return None


def _save_flagship_snapshot(snapshot: dict[str, Any]) -> None:
    global _LATEST_FLAGSHIP_SNAPSHOT
    path = _flagship_snapshot_path()
    with _FLAGSHIP_LOCK:
        _LATEST_FLAGSHIP_SNAPSHOT = {**snapshot, "_snapshot_path": str(path)}
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(path)
    except Exception:  # noqa: BLE001
        pass


def _grade_for_rate(pass_rate: float) -> str:
    if pass_rate >= 1.0:
        return "S+"
    if pass_rate >= 0.9:
        return "S"
    if pass_rate >= 0.75:
        return "A"
    return "B"


def _serialize_results(results: list[SweTaskResult]) -> dict[str, Any]:
    total = len(results)
    passed = sum(1 for r in results if r.passed)
    pass_rate = round((passed / total), 4) if total else 0.0
    total_duration_ms = round(sum(float(r.duration_ms) for r in results), 1)
    return {
        "has_run": True,
        "suite": _SUITE_ID,
        "total": total,
        "passed": passed,
        "pass_rate": pass_rate,
        "grade": _grade_for_rate(pass_rate) if total else "N/A",
        "total_duration_ms": total_duration_ms,
        "ran_at": time.time(),
        "tasks": _TASK_CATALOG,
        "results": [
            {
                "name": r.name,
                "passed": bool(r.passed),
                "pytest_ok": bool(r.pytest_ok),
                "duration_ms": round(float(r.duration_ms), 1),
                "detail": r.detail,
            }
            for r in results
        ],
    }


def register_harness_eval_endpoints(router: APIRouter, ctx: ObservabilityContext) -> None:
    """Register GET/POST harness and flagship evaluation endpoints onto observability router."""
    _ = ctx
    flagship_run_lock = asyncio.Lock()

    @router.get("/api/observability/harness-eval")
    def get_harness_eval_status() -> dict[str, Any]:
        cached = load_swe_snapshot()
        if cached is not None:
            return cached
        return {
            "has_run": False,
            "suite": _SUITE_ID,
            "total": len(_TASK_CATALOG),
            "passed": 0,
            "pass_rate": 0.0,
            "grade": "N/A",
            "total_duration_ms": 0.0,
            "ran_at": None,
            "tasks": _TASK_CATALOG,
            "results": [],
        }

    @router.post("/api/observability/harness-eval/run")
    async def run_harness_eval_now() -> dict[str, Any]:
        results = await asyncio.to_thread(run_deterministic_suite)
        snapshot = _serialize_results(results)
        save_swe_snapshot(snapshot)
        return snapshot

    @router.get("/api/observability/flagship-benchmark")
    def get_flagship_benchmark_status() -> dict[str, Any]:
        cached = _load_flagship_snapshot()
        if cached is not None:
            return cached
        return {
            "has_run": False,
            "schema": "echo.flagship_benchmark.v1",
            "suite": "echo-flagship-4pillar.v1",
            "overall_passed": False,
            "overall_score": 0.0,
            "grade": "N/A",
            "passed_pillars": 0,
            "total_pillars": len(FLAGSHIP_PILLAR_CATALOG),
            "passed_checks": 0,
            "total_checks": 0,
            "total_duration_ms": 0.0,
            "ran_at": None,
            "pillars": [],
            "catalog": FLAGSHIP_PILLAR_CATALOG,
            "markdown": "",
        }

    @router.post("/api/observability/flagship-benchmark/run")
    async def run_flagship_benchmark_now() -> dict[str, Any]:
        async with flagship_run_lock:
            report = await asyncio.to_thread(run_flagship_benchmark)
            snapshot = {
                **report,
                "has_run": True,
                "catalog": FLAGSHIP_PILLAR_CATALOG,
                "markdown": format_flagship_markdown(report),
            }
            _save_flagship_snapshot(snapshot)
            return snapshot
