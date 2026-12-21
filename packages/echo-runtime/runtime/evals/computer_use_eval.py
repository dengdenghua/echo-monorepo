"""Local Computer Use diagnostics with explicit coverage and measured evidence.

Component checks use scripted actions and temporary files. The read-only
desktop probe and isolated browser suite are listed as separate scopes.
No cross-product or autonomous model benchmark is implied.
"""

from __future__ import annotations

import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from runtime.execution.misc.desktop_intent import recommend_execution_tier
from runtime.execution.suckers.computer_feedback import simulated_input_feedback
from runtime.execution.suckers.computer_som import (
    crop_zoom_screenshot,
    map_zoom_to_screen,
)
from runtime.execution.suckers.computer_use_loop import (
    MockVisionPlanner,
    _run_computer_use_loop,
)
from runtime.execution.suckers.computer_use_record import loop_result_to_trajectory
from runtime.execution.suckers.desktop_grounding import (
    combined_desktop_grounding,
    window_grounding,
)


def _write_png_canvas(
    path: Path,
    *,
    width: int = 1280,
    height: int = 720,
    highlight_box: tuple[int, int, int, int] | None = None,
    highlight_color: tuple[int, int, int] = (239, 68, 68),
) -> None:
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (width, height), (24, 28, 36))
    draw = ImageDraw.Draw(img)
    draw.rectangle([40, 40, width - 40, 96], fill=(38, 45, 58), outline=(71, 85, 105))
    if highlight_box is not None:
        draw.rectangle(list(highlight_box), fill=highlight_color)
    img.save(path, format="PNG")


def _routing() -> tuple[bool, str]:
    from runtime.execution.misc.desktop_intent import prioritize_execution_tools

    cases = [
        ("Run git status and pytest unit tests", "cli_api", "exec_shell"),
        ("在浏览器里把本月订单导出为 CSV", "browser_cdp", "browser_state"),
        ("在浏览器打开 https://echo.test 导出 CSV", "browser_cdp", "browser_verified_task"),
        ("在当前标签页导出 CSV", "browser_cdp", "live_browser_state"),
        ("在记事本保存 report.json", "uia_structured", "computer_observe"),
        ("Click the tiny unlabeled Canvas icon in Figma", "vision_zoom_gui", "computer_observe"),
    ]
    available = [
        "computer_use_loop",
        "browser_click",
        "live_browser_state",
        "browser_verified_task",
        "computer_observe",
        "browser_state",
        "exec_shell",
    ]
    matched = sum(
        recommend_execution_tier(goal)["tier"] == tier
        and prioritize_execution_tools(goal, available)[0] == first
        for goal, tier, first in cases
    )
    return matched == len(cases), f"{matched}/{len(cases)} 条指令匹配预期工具"


def _zoom(tmp: Path) -> tuple[bool, str]:
    from PIL import Image

    shot = tmp / "zoom.png"
    _write_png_canvas(shot, highlight_box=(807, 413, 817, 423), highlight_color=(255, 0, 0))
    output = tmp / "crop.png"
    meta = crop_zoom_screenshot(str(shot), 790, 405, box_size=320, scale=2, output_path=str(output))
    if not meta.get("ok"):
        return False, "未生成局部放大图"
    # Locate the actual marker in the crop. Computing the coordinates from
    # crop metadata alone would let inverted transform errors cancel out.
    with Image.open(output) as patch:
        r, g, _ = patch.convert("RGB").split()
        from PIL import ImageChops

        bounds = ImageChops.subtract(r, g).point(lambda value: 255 if value > 180 else 0).getbbox()
    if not bounds:
        return False, "放大图中缺少目标"
    left, top, right, bottom = bounds
    x, y = map_zoom_to_screen((left + right - 1) / 2, (top + bottom - 1) / 2, meta)
    error = max(abs(x - 812), abs(y - 418))
    return error <= 1, f"局部放大后回到原图，最大偏差 {error} 像素"


@simulated_input_feedback()
def _loop(
    root: Path,
    actions: list[dict[str, Any]],
    dispatch: Callable[..., Any],
    *,
    planner: Any = None,
    capture: Any = None,
) -> dict[str, Any]:
    def grab(path: str, **kw: Any) -> dict[str, Any]:
        _write_png_canvas(Path(path), width=320, height=180)
        return {"path": path}

    return _run_computer_use_loop(
        "Export report.csv",
        planner or MockVisionPlanner(actions=actions),
        sandbox_dir=str(root),
        screenshot_dir=str(root / "shots"),
        max_iterations=5,
        stop_on_error=False,
        wait_between_ms=0,
        capture_screen=capture or grab,
        dispatch_action=dispatch,
        expected={"kind": "file", "path": "report.csv", "columns": ["id", "price"]},
        verification_timeout_ms=120,
    )


def _batch(tmp: Path) -> tuple[bool, str]:
    steps = [
        {"action": "click", "x": 50, "y": 55},
        {"action": "key", "keys": ["ctrl", "a"]},
        {"action": "type", "text": "42"},
        {"action": "key", "keys": ["enter"]},
    ]
    executed = []

    def dispatch(a: dict[str, Any]) -> dict[str, Any]:
        executed.append(a)
        if executed == steps:
            (tmp / "report.csv").write_bytes(b"id,price\n42,7\n")
        return {"ok": True}

    result = _loop(tmp, [{"action": "batch", "steps": steps}, {"action": "done"}], dispatch)
    verified = result["ok"] and executed == steps and result["iterations"] == 2
    return verified, f"{len(executed)} 个操作，{result['iterations']} 轮规划，回读导出文件"


def _recovery(tmp: Path) -> tuple[bool, str]:
    class Planner:
        def next_action(self, *, history: list[dict[str, Any]], **kw: Any) -> dict[str, Any]:
            if not history:
                return {"action": "click", "x": 40, "y": 60}
            if len(history) == 1 and "NO_VISUAL_CHANGE" in history[-1]["result_summary"]:
                return {"action": "click", "x": 79, "y": 60}
            return {"action": "done"}

    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        if action.get("x") == 79:
            (tmp / "report.csv").write_bytes(b"id,price\n42,7\n")
        return {"ok": True}

    result = _loop(tmp, [], dispatch, planner=Planner())
    ok = result["ok"] and result["iterations"] == 3 and result["unchanged_frames"] == 2
    return ok, f"静止画面 {result['unchanged_frames']} 帧，切换目标后回读文件"


def _controls() -> tuple[bool, str]:
    from runtime.execution.suckers.desktop_grounding import _format_uia_grounding

    node = {"control_type": "Button", "name": "Export", "center": {"x": 12, "y": 34}}
    tree = {
        "ok": True,
        "nodes": [
            node,
            {**node, "name": "Disabled", "enabled": False},
            {**node, "name": "Offscreen", "offscreen": True},
        ],
    }
    text = _format_uia_grounding(tree, 10)
    valid = (
        "Export" in text
        and "(12,34)" in text
        and "Disabled" not in text
        and "Offscreen" not in text
    )
    return valid, "从样例控件树中过滤禁用与屏外按钮"


def _learning(tmp: Path) -> tuple[bool, str]:
    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        if action["action"] == "key":
            (tmp / "report.csv").write_bytes(b"id,price\n42,7\n")
        return {"ok": True}

    actions: list[dict[str, Any]] = [
        {"action": "click", "x": 40, "y": 50},
        {"action": "key", "keys": ["enter"]},
        {"action": "done"},
    ]
    result = _loop(tmp, actions, dispatch)
    traj = loop_result_to_trajectory(result)
    rejected = loop_result_to_trajectory({**result, "verification": {}}) is None
    ok = traj is not None and len(traj.steps) == 2 and rejected
    return ok, "验证后的两步操作可供审核，缺少证据的副本被排除" if ok else "学习门槛检查未通过"


def _negative_controls(tmp: Path, metrics: dict[str, int]) -> tuple[bool, str]:
    for case in ("noop", "failed", "stale", "empty", "wrong_columns"):
        folder = tmp / case
        folder.mkdir()
        output = folder / "report.csv"
        if case == "stale":
            output.write_bytes(b"id,price\n42,7\n")

        def dispatch(_: Any, case: str = case, output: Path = output) -> dict[str, Any]:
            if case == "empty":
                output.touch()
            if case == "wrong_columns":
                output.write_bytes(b"id,name\n42,A\n")
            return {"error": "disabled"} if case == "failed" else {"ok": True}

        result = _loop(folder, [{"action": "click", "x": 1, "y": 1}, {"action": "done"}], dispatch)
        metrics["negative_trials"] += 1
        metrics["false_successes"] += int(result["status"] == "success" or result["ok"])
        metrics["correct_rejections"] += int(result["status"] == "verification_failed")
    return metrics["correct_rejections"] == 5 and metrics["false_successes"] == 0, (
        f"5 个失败样例，误报 {metrics['false_successes']} 次"
    )


def _scenario_cross_platform_grounding() -> tuple[bool | None, str]:
    windows = window_grounding()
    full = combined_desktop_grounding()
    if not isinstance(windows, str) or not isinstance(full, str):
        return False, "窗口或控件读取器返回异常"
    # Do not retain window titles, control labels or any screenshot.
    window_count = sum(line.startswith("- ") and " @ (" in line for line in windows.splitlines())
    control_count = sum(
        line.startswith("- ") and " @ (" in line and line.endswith(")")
        for line in full.splitlines()
    )
    if not window_count or not control_count:
        return None, "未读到可用窗口或前台控件，无法验证当前桌面"
    return True, f"检测到 {window_count} 个窗口和 {control_count} 个前台控件"


def run_computer_use_benchmark(
    *,
    probe_desktop: bool = True,
    include_browser: bool = False,
    cancellation_check: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Report measured component checks separately from optional host/browser evidence."""
    started = time.perf_counter()
    scenarios: list[dict[str, Any]] = []
    metrics = {"negative_trials": 0, "false_successes": 0, "correct_rejections": 0}
    live: dict[str, Any] | None = None

    def check(
        key: str, title: str, fn: Callable[[], tuple[bool | None, str]], scope: str = "component"
    ) -> None:
        start = time.perf_counter()
        try:
            ok, detail = fn()
        except ImportError:
            ok, detail = None, "缺少运行此检查所需的可选组件"
        except Exception as exc:
            ok, detail = False, f"检查异常（{type(exc).__name__}）"
        scenarios.append(
            {
                "id": key,
                "title": title,
                "scope": scope,
                "status": "skipped" if ok is None else "passed" if ok else "failed",
                "passed": ok is True,
                "detail": detail,
                "v2_result": detail,
                "duration_ms": round((time.perf_counter() - start) * 1000, 1),
            }
        )

    def browser() -> tuple[bool | None, str]:
        nonlocal live
        from runtime.evals.browser_task_eval import run_browser_trials

        try:
            live = run_browser_trials(cancellation_check=cancellation_check)
        except Exception as exc:
            if "executable doesn't exist" in str(exc).lower():
                return None, "未找到可用的 Chromium 或 Edge"
            if isinstance(exc, InterruptedError):
                return None, "浏览器测试已取消"
            raise
        return live["passed"] == live["trials"], (
            f"{live['completed']}/{live['positive_trials']} 次有效任务完成，"
            f"误报 {live['false_successes']} 次，多提交 {live['extra_submissions']} 次"
        )

    with tempfile.TemporaryDirectory(prefix="echo-cu-eval-") as td:
        root = Path(td).resolve()
        check("tier_routing", "四类任务分流", _routing)
        check("zoom_grounding", "局部放大定位", lambda: _zoom(root))
        check("action_chunking", "批量操作", lambda: _batch(root / "batch"))
        check("visual_diff_recovery", "静止画面恢复", lambda: _recovery(root / "retry"))
        check("control_tree", "控件可见性", _controls)
        check("verified_recording", "操作记录审核", lambda: _learning(root / "learning"))
        check("false_completion", "错误完成拦截", lambda: _negative_controls(root, metrics))
    if probe_desktop:
        check(
            "cross_platform_grounding", "当前桌面识别", _scenario_cross_platform_grounding, "host"
        )
    if include_browser:
        check("isolated_browser", "独立浏览器实测", browser, "browser")

    total = len(scenarios)
    passed = sum(s["passed"] for s in scenarios)
    skipped = sum(s["status"] == "skipped" for s in scenarios)
    failed = total - passed - skipped
    return {
        "schema": "echo.computer_use_v2_benchmark.v2",
        "scope": "scripted_local",
        "grade": "failed" if failed else "incomplete" if skipped else "complete",
        "total": total,
        "passed": passed,
        "skipped": skipped,
        "failed": failed,
        "v2_score": round(100 * passed / total, 1),
        "duration_ms": round((time.perf_counter() - started) * 1000),
        "ran_at": time.time(),
        "scenarios": scenarios,
        "metrics": metrics,
        "browser": live,
    }
