"""Historical eval run ledger and SVG benchmark curve renderer."""

from __future__ import annotations

import json
import subprocess
from collections.abc import Sequence
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def comparison_scope(report: dict[str, Any]) -> dict[str, Any]:
    """Identify the evidence that can share a trend or baseline."""
    return {
        "mode": report.get("mode"),
        "model": report.get("model"),
        "endpoint": report.get("endpoint"),
        "engine": report.get("engine"),
        "via_bridge": report.get("via_bridge"),
        "k": (report.get("summary") or {}).get("k"),
        "tasks": sorted(t["id"] for t in report.get("tasks", [])),
    }


def _current_git_sha() -> str:
    try:
        proc = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        return proc.stdout.strip() if proc.returncode == 0 else "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def append_history_entry(report: dict[str, Any], history_path: Path | str) -> dict[str, Any]:
    """Append a compact snapshot of ``report`` to ``history.jsonl``."""
    summary = report.get("summary") or {}
    posture = report.get("sandbox_posture") or {}
    entry = {
        "generated_at": str(report.get("generated_at") or ""),
        "git_sha": _current_git_sha(),
        "mode": str(report.get("mode") or "deterministic"),
        "comparison_scope": comparison_scope(report),
        "model": str(report.get("model") or "unknown"),
        "sandbox_backend": str(posture.get("backend") or "unknown"),
        "sandbox_enforcement": str(posture.get("enforcement") or "unknown"),
        "total_tasks": int(summary.get("total_tasks") or 0),
        "pass_at_1": float(summary.get("pass_at_1") or 0.0),
        "pass_pow_k": float(summary.get("pass_pow_k") or 0.0),
        "ttft_p50_ms": float(summary.get("ttft_p50_ms") or 0.0),
        "ttft_p95_ms": float(summary.get("ttft_p95_ms") or 0.0),
        "total_cost_usd": float(summary.get("total_cost_usd") or 0.0),
        "categories": {
            cat: float((cs or {}).get("pass_at_1") or 0.0)
            for cat, cs in (report.get("categories") or {}).items()
        },
    }
    path = Path(history_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, ensure_ascii=False) + "\n")
    return entry


def load_history(history_path: Path | str, *, limit: int = 30) -> list[dict[str, Any]]:
    """Read up to the most recent ``limit`` entries from ``history.jsonl``."""
    path = Path(history_path)
    if not path.is_file():
        return []
    rows: list[dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line:
            continue
        try:
            parsed = json.loads(line)
            if isinstance(parsed, dict):
                rows.append(parsed)
        except ValueError:
            continue
    return rows[-max(1, limit) :]


def _series_points(
    values: Sequence[float], x0: float, y0: float, w: float, h: float, y_max: float
) -> str:
    n = len(values)
    top_max = y_max if y_max > 0 else 1.0
    pts: list[str] = []
    for idx, val in enumerate(values):
        px = x0 + (w / 2.0 if n == 1 else (idx / (n - 1)) * w)
        clamped = max(0.0, min(top_max, float(val)))
        py = y0 + h - (clamped / top_max) * h
        pts.append(f"{px:.1f},{py:.1f}")
    return " ".join(pts)


def render_trends_svg(entries: Sequence[dict[str, Any]]) -> str:
    """Render a clean 3-panel SVG showing Pass@1, TTFT p50/p95, and Cost trends."""
    data = list(entries[-20:])
    width, height = 960, 260
    panels = [
        (
            "Pass@1 (%)",
            [float(e.get("pass_at_1", 0.0)) * 100.0 for e in data],
            100.0,
            "#10b981",
            None,
            None,
        ),
        (
            "TTFT p50 / p95 (ms)",
            [float(e.get("ttft_p50_ms", 0.0)) for e in data],
            max([10.0, *[float(e.get("ttft_p95_ms", 0.0)) for e in data]]),
            "#38bdf8",
            [float(e.get("ttft_p95_ms", 0.0)) for e in data],
            "#f59e0b",
        ),
        (
            "Total Cost (USD)",
            [float(e.get("total_cost_usd", 0.0)) for e in data],
            max([0.001, *[float(e.get("total_cost_usd", 0.0)) for e in data]]),
            "#a78bfa",
            None,
            None,
        ),
    ]
    scope = (
        "Offline reference, synthetic TTFT"
        if data and all(e.get("mode") == "deterministic" for e in data)
        else "Eval trends"
    )
    runs = "run" if len(data) == 1 else "runs"
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<rect width="100%" height="100%" rx="10" fill="#0f172a"/>',
        f'<text x="20" y="28" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="14" font-weight="600">Echo AI {scope} ({len(data)} {runs})</text>',
    ]
    panel_w = 290.0
    chart_h = 155.0
    chart_y = 64.0
    for idx, (title, primary, y_max, color, secondary, sec_color) in enumerate(panels):
        px = 20.0 + idx * 310.0
        parts.append(
            f'<rect x="{px}" y="42" width="{panel_w}" height="198" rx="8" fill="#1e293b" stroke="#334155"/>'
        )
        parts.append(
            f'<text x="{px + 12}" y="60" fill="#cbd5e1" font-family="Segoe UI, sans-serif" font-size="12" font-weight="600">{title}</text>'
        )
        cx, cw = px + 14.0, panel_w - 28.0
        parts.append(
            f'<line x1="{cx}" y1="{chart_y + chart_h}" x2="{cx + cw}" y2="{chart_y + chart_h}" stroke="#475569" stroke-width="1"/>'
        )
        if primary:
            pts1 = _series_points(primary, cx, chart_y + 10.0, cw, chart_h - 16.0, y_max)
            parts.append(
                f'<polyline fill="none" stroke="{color}" stroke-width="2.5" points="{pts1}"/>'
            )
            if secondary and sec_color:
                pts2 = _series_points(secondary, cx, chart_y + 10.0, cw, chart_h - 16.0, y_max)
                parts.append(
                    f'<polyline fill="none" stroke="{sec_color}" stroke-width="2" stroke-dasharray="4 3" points="{pts2}"/>'
                )
            latest_label = (
                f"latest: {primary[-1]:.2f}"
                if title != "Total Cost (USD)"
                else f"latest: ${primary[-1]:.6f}"
            )
            parts.append(
                f'<text x="{cx}" y="228" fill="#94a3b8" font-family="Consolas, monospace" font-size="11">{latest_label} | max={y_max:.2f}</text>'
            )
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def render_trend_markdown_section(entries: Sequence[dict[str, Any]], *, max_rows: int = 10) -> str:
    """Format recent runs as a compact Markdown table for eval-dashboard.md."""
    recent = list(entries[-max_rows:])
    lines = [
        "## Recent Trend History",
        "",
        "| Timestamp | Mode / Model | Sandbox | Pass@1 | TTFT p50 / p95 | Cost (USD) |",
        "| --- | --- | --- | ---: | ---: | ---: |",
    ]
    if not recent:
        lines.append("| _none_ | - | - | - | - | - |")
        return "\n".join(lines)
    for row in reversed(recent):
        ts = str(row.get("generated_at") or "")[:19].replace("T", " ")
        mm = f"`{row.get('mode')}` / `{row.get('model')}`"
        sb = f"`{row.get('sandbox_backend')}` ({row.get('sandbox_enforcement')})"
        p1 = f"{float(row.get('pass_at_1') or 0.0):.2%}"
        ttft = f"{float(row.get('ttft_p50_ms') or 0.0):.2f} / {float(row.get('ttft_p95_ms') or 0.0):.2f} ms"
        cost = f"${float(row.get('total_cost_usd') or 0.0):.6f}"
        lines.append(f"| {ts} | {mm} | {sb} | {p1} | {ttft} | {cost} |")
    lines.append("")
    return "\n".join(lines)
