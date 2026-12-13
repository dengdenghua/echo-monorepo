"""Computer Use V2 benchmark and 3-tier execution routing preview endpoints."""

from __future__ import annotations

import threading
from typing import Any

from fastapi import APIRouter

from runtime.evals.computer_use_eval import run_computer_use_benchmark
from runtime.execution.misc.desktop_intent import recommend_execution_tier

from .computer_router_state import ComputerRouterState

_BENCHMARK_CACHE_LOCK = threading.Lock()
_CACHED_BENCHMARK: dict[str, Any] | None = None

_V2_CAPABILITIES = [
    {
        "id": "tier_routing",
        "label": "三层结构化路由",
        "detail": "CLI/API → Browser CDP → Win32/UIA → Zoom GUI",
    },
    {
        "id": "zoom_click",
        "label": "2× 局部缩放精确定位",
        "detail": "320×320 裁切 2× 放大与原生像素回映",
    },
    {
        "id": "batch_chunking",
        "label": "动作批处理 (Batch)",
        "detail": "单轮至多 6 步串联执行，推理轮数降 75%",
    },
    {
        "id": "roi_visual_diff",
        "label": "局部 ROI 视觉差分自愈",
        "detail": "点击无视觉变化自动注入 [NO_VISUAL_CHANGE]",
    },
    {
        "id": "dual_helix",
        "label": "双螺旋 SkillForge 沉淀",
        "detail": "成功轨迹自动展平转原子技能，失败归类修复",
    },
]


def _get_or_run_benchmark(*, force_refresh: bool = False) -> dict[str, Any]:
    global _CACHED_BENCHMARK
    with _BENCHMARK_CACHE_LOCK:
        if force_refresh or _CACHED_BENCHMARK is None:
            _CACHED_BENCHMARK = run_computer_use_benchmark()
        return dict(_CACHED_BENCHMARK)


def _register_v2_routes(router: APIRouter, _state: ComputerRouterState) -> None:
    """Register Computer Use V2 benchmark & 3-tier route preview routes."""

    @router.get("/v2/benchmark")
    def get_computer_use_v2_benchmark() -> dict[str, Any]:
        return _get_or_run_benchmark(force_refresh=False)

    @router.post("/v2/benchmark/run")
    def run_computer_use_v2_benchmark() -> dict[str, Any]:
        return _get_or_run_benchmark(force_refresh=True)

    @router.post("/v2/route-preview")
    def preview_computer_use_v2_route(body: dict[str, Any] | None = None) -> dict[str, Any]:
        goal = str((body or {}).get("goal") or "").strip()
        decision = recommend_execution_tier(goal)
        return {
            "ok": True,
            "goal": goal,
            **decision,
            "capabilities": list(_V2_CAPABILITIES),
        }
