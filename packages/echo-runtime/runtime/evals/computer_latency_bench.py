"""End-to-end local latency benchmark for Echo's Skydive-class Co-Pilot pipeline.

Measures p50 / p95 / max latency (in milliseconds) for every local control-plane
and overlay stage without touching real desktop input or external LLM APIs:
  1. Speculative route-preview HTTP roundtrip (``/api/computer/v2/route-preview``)
  2. Live mid-run voice/text steering (``/api/computer/v2/copilot/steer``)
  3. Instant stop / human takeover (``/api/computer/v2/copilot/takeover``)
  4. Multi-annotation draw + composite layout (``/api/computer/v2/copilot/annotate``)
  5. Annotation clear (``/api/computer/v2/copilot/annotations/clear``)
  6. Zero-screenshot UIA fast-path fingerprint & decision
  7. Directory fallback checks on a 48-entry menu and source vote replay
     with fixed answers. Both exclude browser, network and model time.
  8. Optional live Windows foreground UIA tree probe (``--live-uia``)

Usage:
    python -m runtime.evals.computer_latency_bench --iterations 25 --live-uia
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import time
from collections.abc import Callable
from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.suckers import browser_research_reference as reference
from runtime.execution.suckers.computer_native_overlay import (
    compute_composite_overlay_layout,
    get_annotation_registry,
)
from runtime.execution.suckers.computer_plan_needs import MATERIAL_PROMPT, choose_material
from runtime.execution.suckers.computer_steering import get_steering_hub
from runtime.execution.suckers.computer_use_fast_path import (
    should_use_uia_fast_path,
    uia_tree_fingerprint,
)
from runtime.sensing.gateway.computer_router import create_computer_router

SCHEMA = "echo.computer_latency_benchmark.v1"

_SAMPLE_ELEMENTS: list[dict[str, Any]] = [
    {
        "index": i,
        "name": f"Control {i}",
        "automation_id": f"ctrl_{i}",
        "enabled": True,
        "control_type": "Button" if i % 2 == 0 else "Edit",
        "center": {"x": 80 + (i % 8) * 140, "y": 60 + (i // 8) * 50},
    }
    for i in range(1, 33)
]


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = min(len(sorted_vals) - 1, max(0, int(round((pct / 100.0) * (len(sorted_vals) - 1)))))
    return round(sorted_vals[idx], 3)


def _measure(fn: Callable[[], Any], iterations: int) -> dict[str, float]:
    # One warmup call so lazy imports / route caches don't skew p50.
    fn()
    samples: list[float] = []
    for _ in range(max(1, iterations)):
        t0 = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - t0) * 1000.0)
    samples.sort()
    return {
        "iterations": float(len(samples)),
        "p50_ms": round(statistics.median(samples), 3),
        "p95_ms": _percentile(samples, 95.0),
        "max_ms": round(samples[-1], 3),
    }


def _directory_review() -> None:
    """Time local checks on a missed branch, a collection and a repeated title."""
    headings = ("Name", "Wing span")
    parent = {f"Project {n}": f"p{n}" for n in range(47)}
    parent["Research library"] = "library"
    labels = list(parent)
    if not reference.inherited_menu(labels, dict(parent), parent, headings):
        raise ValueError("expected global menu")
    if reference.archive_candidate(labels, parent, headings, returned=True) != "Research library":
        raise ValueError("no archive candidate")
    posts = [
        "Birds",
        *(f"Reading {n}" for n in range(45)),
        "Songbird measurements",
        "Raptor statistics",
    ]
    if reference.archive_articles("Birds", posts, headings) != posts[-2:]:
        raise ValueError("missing reference titles")


def _source_review() -> None:
    """Measure local source binding using two fixed replies, excluding model latency."""

    def answer(system: str, _input: Any, _limit: int) -> str:
        return '{"source":"B"}' if system == MATERIAL_PROMPT else '{"A":1,"B":0}'

    chosen = choose_material(
        [
            "List spruce and pine with commas between fields",
            "List bricks and tiles with commas between fields",
        ],
        "tree species",
        answer,
    )
    if chosen != 0:
        raise ValueError("incorrect source")


def _build_client() -> TestClient:
    app = FastAPI()
    app.include_router(create_computer_router())
    return TestClient(app)


def run_computer_latency_benchmark(
    *,
    iterations: int = 20,
    live_uia: bool = False,
) -> dict[str, Any]:
    """Run all local Co-Pilot latency probes and return a structured report."""
    prev_overlay_env = os.environ.get("ECHO_NATIVE_OVERLAY")
    os.environ["ECHO_NATIVE_OVERLAY"] = "0"
    hub = get_steering_hub()
    reg = get_annotation_registry()
    bench_run_id = "bench-copilot-run"

    opened: TestClient | None = None
    try:
        opened = _build_client()
        client = opened

        def _route_preview() -> None:
            r = client.post(
                "/api/computer/v2/route-preview",
                json={"goal": "把 Windows 设置里的深色模式打开"},
            )
            assert r.status_code == 200

        def _steer() -> None:
            hub.register_run(bench_run_id, goal="bench", guide_only=False)
            r = client.post(
                "/api/computer/v2/copilot/steer",
                json={"instruction": "图例移到右边", "run_id": bench_run_id, "source": "voice"},
            )
            assert r.status_code == 200
            hub.drain_steering(bench_run_id)

        def _takeover() -> None:
            hub.register_run(bench_run_id, goal="bench", guide_only=False)
            r = client.post(
                "/api/computer/v2/copilot/takeover",
                json={"reason": "live_stop:voice_interim", "run_id": bench_run_id},
            )
            assert r.status_code == 200

        def _annotate_and_composite() -> None:
            reg.clear()
            r1 = client.post(
                "/api/computer/v2/copilot/annotate",
                json={"kind": "note", "x": 200, "y": 160, "text": "这里切换深色模式"},
            )
            r2 = client.post(
                "/api/computer/v2/copilot/annotate",
                json={"kind": "arrow", "x": 620, "y": 380, "text": "点击此处"},
            )
            assert r1.status_code == 200 and r2.status_code == 200
            compute_composite_overlay_layout(
                [
                    {
                        "kind": "note",
                        "phase": "active",
                        "x": 200,
                        "y": 160,
                        "note": "这里切换深色模式",
                    },
                    {"kind": "arrow", "phase": "active", "x": 620, "y": 380, "intent": "点击此处"},
                ],
                screen_size=(1920, 1080),
            )

        def _clear_annotations() -> None:
            reg.add(kind="note", x=100, y=100, text="tmp")
            r = client.post("/api/computer/v2/copilot/annotations/clear", json={})
            assert r.status_code == 200

        def _uia_fast_path() -> None:
            uia_tree_fingerprint(_SAMPLE_ELEMENTS)
            should_use_uia_fast_path("点击 Windows 设置中的保存按钮", _SAMPLE_ELEMENTS)

        stages: dict[str, dict[str, float]] = {
            "route_preview_http": _measure(_route_preview, iterations),
            "steering_barge_in_http": _measure(_steer, iterations),
            "stop_takeover_http": _measure(_takeover, iterations),
            "annotate_multi_http": _measure(_annotate_and_composite, iterations),
            "clear_annotations_http": _measure(_clear_annotations, iterations),
            "uia_fast_path_decision": _measure(_uia_fast_path, iterations),
            "directory_recovery_local": _measure(_directory_review, iterations),
            "source_vote_replay": _measure(_source_review, iterations),
        }

        live_uia_result: dict[str, Any] = {"enabled": False}
        if live_uia:
            try:
                from runtime.execution.suckers.computer_uia_skills import _computer_uia_tree

                def _probe_live_uia() -> None:
                    _computer_uia_tree(root="foreground", max_depth=3, max_nodes=40)

                live_uia_result = {
                    "enabled": True,
                    **_measure(_probe_live_uia, min(5, max(1, iterations))),
                }
            except Exception as exc:
                live_uia_result = {"enabled": True, "error": str(exc)}

        local_control_plane_p50 = round(
            stages["route_preview_http"]["p50_ms"]
            + stages["steering_barge_in_http"]["p50_ms"]
            + stages["uia_fast_path_decision"]["p50_ms"],
            3,
        )
        return {
            "schema": SCHEMA,
            "platform": sys.platform,
            "iterations": iterations,
            "stages": stages,
            "live_uia": live_uia_result,
            "local_control_plane_p50_ms": local_control_plane_p50,
            "within_skydive_local_budget": local_control_plane_p50 < 50.0,
        }
    finally:
        hub.unregister_run(bench_run_id)
        reg.clear()
        if prev_overlay_env is None:
            os.environ.pop("ECHO_NATIVE_OVERLAY", None)
        else:
            os.environ["ECHO_NATIVE_OVERLAY"] = prev_overlay_env
        if opened is not None:
            opened.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Echo Computer Co-Pilot latency benchmark")
    parser.add_argument("--iterations", type=int, default=20, help="Measured iterations per stage")
    parser.add_argument(
        "--live-uia", action="store_true", help="Also probe live OS foreground UIA tree"
    )
    parser.add_argument("--json", action="store_true", dest="as_json", help="Emit JSON output")
    args = parser.parse_args(argv)

    report = run_computer_latency_benchmark(iterations=args.iterations, live_uia=args.live_uia)
    if args.as_json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(
            f"Echo Computer Co-Pilot Latency Benchmark ({report['platform']}, n={report['iterations']})"
        )
        for name, stats in report["stages"].items():
            print(
                f"  {name:26s} p50={stats['p50_ms']:6.2f}ms  p95={stats['p95_ms']:6.2f}ms  max={stats['max_ms']:6.2f}ms"
            )
        live = report["live_uia"]
        if live.get("enabled"):
            if "p50_ms" in live:
                print(
                    f"  {'live_uia_foreground':26s} p50={live['p50_ms']:6.2f}ms  p95={live['p95_ms']:6.2f}ms  max={live['max_ms']:6.2f}ms"
                )
            else:
                print(f"  {'live_uia_foreground':26s} unavailable ({live.get('error', 'unknown')})")
        print(
            f"  => local_control_plane_p50 = {report['local_control_plane_p50_ms']:.2f}ms (budget < 50ms: {report['within_skydive_local_budget']})"
        )
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
