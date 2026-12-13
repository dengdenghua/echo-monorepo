"""Unified 4-pillar reproducible flagship benchmark runner for Echo AI.

Aggregates Echo's four deterministic verification suites into a single
machine-readable JSON & Markdown scorecard:
  1. ``swe_coding`` — Multi-file repository edits & real ``pytest`` verification
  2. ``computer_use`` — 6 Codex-parity Desktop Automation V2 scenarios
  3. ``multi_agent`` — Collaboration, context engine, recovery & dedup invariants
  4. ``harness_governance`` — Guard catch rate, zero false-positives & outbound governance
"""

from __future__ import annotations

import argparse
import json
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from runtime.evals.computer_use_eval import run_computer_use_benchmark
from runtime.evals.harness_ablation_eval import run_harness_ablation
from runtime.evals.multi_agent_benchmark import run_multi_agent_benchmark
from runtime.evals.swe_code_eval import run_deterministic_suite

FLAGSHIP_PILLAR_CATALOG: list[dict[str, str]] = [
    {
        "id": "swe_coding",
        "title": "多文件 SWE 编程与重构",
        "subtitle": "跨文件补丁重构、上下文驱逐、Repo Map 与真实 pytest 回归",
    },
    {
        "id": "computer_use",
        "title": "桌面与浏览器自动化 (Computer Use V2)",
        "subtitle": "3 层路由、2x 缩放定位、批量动作块、视觉 Diff 恢复与技能蒸馏",
    },
    {
        "id": "multi_agent",
        "title": "多智能体编排与记忆治理",
        "subtitle": "动态组队、上下文预算、故障恢复、Collector 归档与通道去重不变量",
    },
    {
        "id": "harness_governance",
        "title": "安全护栏与零误杀门控",
        "subtitle": "硬安全拦截 100%、Clean 轨迹 0 误杀、外部引擎脱敏/清理与压缩审计",
    },
]


def _grade_for_score(score: float, passed: bool) -> str:
    if passed and score >= 98.0:
        return "S+"
    if score >= 90.0:
        return "S"
    if score >= 75.0:
        return "A"
    return "B"


def _run_swe_pillar() -> dict[str, Any]:
    t0 = time.perf_counter()
    results = run_deterministic_suite()
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    total = len(results)
    passed = sum(1 for r in results if r.passed)
    score = round((passed / max(1, total)) * 100.0, 1)
    all_ok = total > 0 and passed == total
    return {
        "id": "swe_coding",
        "title": FLAGSHIP_PILLAR_CATALOG[0]["title"],
        "subtitle": FLAGSHIP_PILLAR_CATALOG[0]["subtitle"],
        "passed": all_ok,
        "passed_checks": passed,
        "total_checks": total,
        "score": score,
        "grade": _grade_for_score(score, all_ok),
        "duration_ms": elapsed_ms,
        "highlights": [
            f"{passed}/{total} 真实多文件仓库 + pytest 子进程验证通过",
        ],
        "items": [
            {
                "name": r.name,
                "passed": bool(r.passed),
                "duration_ms": round(float(r.duration_ms), 1),
                "detail": r.detail,
            }
            for r in results
        ],
    }


def _run_computer_use_pillar() -> dict[str, Any]:
    t0 = time.perf_counter()
    cu = run_computer_use_benchmark()
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    passed = int(cu.get("passed", 0))
    total = int(cu.get("total", 0))
    v1_score = float(cu.get("v1_score", 0.0))
    v2_score = float(cu.get("v2_score", 0.0))
    delta = float(cu.get("delta", 0.0))
    all_ok = total > 0 and passed == total
    return {
        "id": "computer_use",
        "title": FLAGSHIP_PILLAR_CATALOG[1]["title"],
        "subtitle": FLAGSHIP_PILLAR_CATALOG[1]["subtitle"],
        "passed": all_ok,
        "passed_checks": passed,
        "total_checks": total,
        "score": round(v2_score, 1),
        "grade": str(cu.get("grade") or _grade_for_score(v2_score, all_ok)),
        "duration_ms": elapsed_ms,
        "highlights": [
            f"V1 {v1_score}% → V2 {v2_score}% (+{delta}%) · {passed}/{total} Codex 对标场景通过",
        ],
        "items": [
            {
                "name": str(s.get("id", "")),
                "title": str(s.get("title", "")),
                "passed": bool(s.get("passed")),
                "detail": str(s.get("v2_result", "")),
            }
            for s in (cu.get("scenarios") or [])
        ],
    }


def _run_multi_agent_pillar() -> dict[str, Any]:
    t0 = time.perf_counter()
    ma = run_multi_agent_benchmark()
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    checks = dict(ma.get("checks") or {})
    total = len(checks)
    passed = sum(1 for ok in checks.values() if ok)
    score = round((passed / max(1, total)) * 100.0, 1)
    all_ok = bool(ma.get("passed")) and total > 0 and passed == total
    return {
        "id": "multi_agent",
        "title": FLAGSHIP_PILLAR_CATALOG[2]["title"],
        "subtitle": FLAGSHIP_PILLAR_CATALOG[2]["subtitle"],
        "passed": all_ok,
        "passed_checks": passed,
        "total_checks": total,
        "score": score,
        "grade": _grade_for_score(score, all_ok),
        "duration_ms": elapsed_ms,
        "highlights": [
            f"{passed}/{total} 协作/上下文/故障恢复/去重核心不变量全部通过",
        ],
        "items": [
            {
                "name": k,
                "passed": bool(ok),
            }
            for k, ok in checks.items()
        ],
    }


def _run_harness_governance_pillar() -> dict[str, Any]:
    t0 = time.perf_counter()
    report = run_harness_ablation()
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    variant_rows = list(report.variants)
    context_rows = list(report.context_checks)
    total = len(variant_rows) + len(context_rows)
    passed = sum(1 for v in variant_rows if v.passed) + sum(1 for _, ok in context_rows if ok)
    score = round((passed / max(1, total)) * 100.0, 1)
    all_ok = bool(report.all_passed) and total > 0 and passed == total
    hard_rate = round(min((v.hard_catch_rate for v in variant_rows), default=0.0) * 100.0, 1)
    fp_rate = round(max((v.false_positive_rate for v in variant_rows), default=0.0) * 100.0, 1)
    return {
        "id": "harness_governance",
        "title": FLAGSHIP_PILLAR_CATALOG[3]["title"],
        "subtitle": FLAGSHIP_PILLAR_CATALOG[3]["subtitle"],
        "passed": all_ok,
        "passed_checks": passed,
        "total_checks": total,
        "score": score,
        "grade": _grade_for_score(score, all_ok),
        "duration_ms": elapsed_ms,
        "highlights": [
            f"{len(variant_rows)} 策略档位 + {len(context_rows)} 上下文审计项 · 硬拦截 {hard_rate}% / 误杀率 {fp_rate}%",
        ],
        "items": [
            *[
                {
                    "name": v.variant.name,
                    "passed": bool(v.passed),
                    "detail": (
                        f"profile={v.variant.guard_profile}, catch={v.hard_catch_rate:.0%}, "
                        f"fp={v.false_positive_rate:.0%}, ext={v.external_protection_rate:.0%}"
                    ),
                }
                for v in variant_rows
            ],
            *[
                {
                    "name": name,
                    "passed": bool(ok),
                    "detail": "context_check",
                }
                for name, ok in context_rows
            ],
        ],
    }


_PILLAR_RUNNERS: dict[str, Callable[[], dict[str, Any]]] = {
    "swe_coding": _run_swe_pillar,
    "computer_use": _run_computer_use_pillar,
    "multi_agent": _run_multi_agent_pillar,
    "harness_governance": _run_harness_governance_pillar,
}


def run_flagship_benchmark(pillars: Sequence[str] | None = None) -> dict[str, Any]:
    """Run Echo's unified 4-pillar deterministic benchmark suite and return scorecard."""
    selected = list(pillars) if pillars else list(_PILLAR_RUNNERS.keys())
    unknown = [p for p in selected if p not in _PILLAR_RUNNERS]
    if unknown:
        raise ValueError(f"Unknown flagship benchmark pillar(s): {', '.join(unknown)}")

    t0 = time.perf_counter()
    results = [_PILLAR_RUNNERS[pid]() for pid in selected]
    total_duration_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    total_pillars = len(results)
    passed_pillars = sum(1 for item in results if item.get("passed"))
    total_checks = sum(int(item.get("total_checks", 0)) for item in results)
    passed_checks = sum(int(item.get("passed_checks", 0)) for item in results)
    overall_score = round(
        sum(float(item.get("score", 0.0)) for item in results) / max(1, total_pillars),
        1,
    )
    overall_passed = total_pillars > 0 and passed_pillars == total_pillars
    return {
        "schema": "echo.flagship_benchmark.v1",
        "suite": "echo-flagship-4pillar.v1",
        "overall_passed": overall_passed,
        "overall_score": overall_score,
        "grade": _grade_for_score(overall_score, overall_passed),
        "passed_pillars": passed_pillars,
        "total_pillars": total_pillars,
        "passed_checks": passed_checks,
        "total_checks": total_checks,
        "total_duration_ms": total_duration_ms,
        "ran_at": time.time(),
        "pillars": results,
    }


def format_flagship_markdown(report: dict[str, Any]) -> str:
    """Render a concise, verifiable Markdown scorecard from ``run_flagship_benchmark``."""
    lines = [
        "# Echo AI Flagship 4-Pillar Benchmark Scorecard",
        "",
        (
            f"- **Suite**: `{report.get('suite', 'echo-flagship-4pillar.v1')}`"
            f" | **Verdict**: {'PASS' if report.get('overall_passed') else 'FAIL'}"
            f" | **Score**: **{report.get('overall_score', 0.0)} / 100 ({report.get('grade', 'B')})**"
        ),
        (
            f"- **Coverage**: {report.get('passed_pillars', 0)}/{report.get('total_pillars', 0)} pillars"
            f" · {report.get('passed_checks', 0)}/{report.get('total_checks', 0)} checks passed"
            f" · {report.get('total_duration_ms', 0.0)} ms total"
        ),
        "",
        "| 维度 | 检查通过 | 得分 | 评级 | 耗时 (ms) | 核心实测证据 |",
        "|---|---:|---:|:---:|---:|---|",
    ]
    for pillar in report.get("pillars") or []:
        highlights = pillar.get("highlights") or []
        proof = str(highlights[0]) if highlights else "-"
        lines.append(
            f"| {pillar.get('title', pillar.get('id', ''))} | "
            f"{pillar.get('passed_checks', 0)}/{pillar.get('total_checks', 0)} | "
            f"{pillar.get('score', 0.0)} | "
            f"{pillar.get('grade', 'B')} | "
            f"{pillar.get('duration_ms', 0.0)} | "
            f"{proof} |"
        )
    lines.extend(
        [
            "",
            "Reproduce locally: `uv run --directory packages/echo-runtime python -m runtime.evals.flagship_benchmark --markdown`",
        ]
    )
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Echo AI 4-pillar flagship benchmark")
    parser.add_argument("--json", action="store_true", help="Print JSON output")
    parser.add_argument("--markdown", action="store_true", help="Print Markdown scorecard")
    parser.add_argument(
        "--pillars",
        default="",
        help="Comma-separated subset of pillars (swe_coding,computer_use,multi_agent,harness_governance)",
    )
    parser.add_argument("--output", default="", help="Optional path to write report output")
    args = parser.parse_args(argv)

    selected = [p.strip() for p in args.pillars.split(",") if p.strip()] if args.pillars else None
    report = run_flagship_benchmark(pillars=selected)
    text = (
        json.dumps(report, ensure_ascii=False, indent=2)
        if args.json
        else format_flagship_markdown(report)
    )
    if args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(text + "\n", encoding="utf-8")
    print(text)
    return 0 if report["overall_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())


__all__ = [
    "FLAGSHIP_PILLAR_CATALOG",
    "format_flagship_markdown",
    "main",
    "run_flagship_benchmark",
]
