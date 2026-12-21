"""Deterministic grouping, crop refinement and summaries for desktop actions."""

from __future__ import annotations

from collections.abc import Callable
from copy import deepcopy
from typing import TYPE_CHECKING, Any

from .computer_som import crop_zoom_screenshot, map_zoom_to_screen
from .computer_use_guard import validate_action

if TYPE_CHECKING:
    from .computer_use_loop import VisionPlanner


def action_roi_center(action: dict[str, Any]) -> tuple[int, int] | None:
    if not isinstance(action, dict):
        return None
    kind = action.get("action")
    if kind == "zoom_click":
        rx = action.get("resolved_x", action.get("x"))
        ry = action.get("resolved_y", action.get("y"))
        if rx is not None and ry is not None:
            try:
                return int(rx), int(ry)
            except (TypeError, ValueError):
                return None
    if kind == "batch" and isinstance(action.get("steps"), list):
        for sub in reversed(action["steps"]):
            roi = action_roi_center(sub)
            if roi is not None:
                return roi
        return None
    if action.get("x") is not None and action.get("y") is not None:
        try:
            return int(action["x"]), int(action["y"])
        except (TypeError, ValueError):
            return None
    return None


def execute_batch_action(
    action: dict[str, Any],
    *,
    dispatch_fn: Callable[[dict[str, Any]], dict[str, Any]],
    cancelled_fn: Callable[[], bool],
    wait_fn: Callable[[float], bool],
) -> tuple[dict[str, Any], bool]:
    """Execute up to six atomic actions in sequence.

    Returns ``(result_dict, was_cancelled)``.
    """
    if reason := validate_action(action):
        return {"error": reason, "batch_executed": 0}, False
    steps = action["steps"]

    step_results: list[dict[str, Any]] = []
    for idx, step in enumerate(steps):
        if cancelled_fn():
            return {
                "batch_executed": len(step_results),
                "batch_total": len(steps),
                "step_results": step_results,
            }, True
        sub_kind = step["action"]
        if sub_kind == "wait":
            ms = int(step.get("ms", 0))
            if ms < 0 or ms > 60_000:
                return {"error": f"wait ms out of range: {ms}", "step_results": step_results}, False
            if not wait_fn(ms / 1000.0):
                return {
                    "batch_executed": len(step_results),
                    "batch_total": len(steps),
                    "step_results": step_results,
                }, True
            res = {"waited_ms": ms}
        else:
            res = dispatch_fn(step)
        step_results.append(res)
        if isinstance(res, dict) and "error" in res:
            return {
                "error": f"batch step {idx} failed: {res['error']}",
                "uncertain": bool(idx or res.get("uncertain")),
                "focus_lost": bool(res.get("focus_lost")),
                "batch_executed": len(step_results),
                "batch_total": len(steps),
                "step_results": step_results,
            }, False
    return {
        "batch_executed": len(step_results),
        "batch_total": len(steps),
        "step_results": step_results,
    }, False


def execute_zoom_click_action(
    action: dict[str, Any],
    *,
    goal: str,
    shot_path: str,
    zoom_output_path: str,
    planner: VisionPlanner,
    history: list[dict[str, Any]],
    dispatch_fn: Callable[[dict[str, Any]], dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Two-stage zoom-in grounding: crop 2x patch -> ask planner -> map back to native coords.

    Returns ``(execution_result, optional_terminal_action)``.
    """
    cx = int(action.get("x", 0))
    cy = int(action.get("y", 0))
    box_size = int(action.get("box_size", 320))
    scale = float(action.get("scale", 2.0))
    button = str(action.get("button", "left"))
    clicks = int(action.get("clicks", 1))

    crop_meta = crop_zoom_screenshot(
        shot_path,
        cx,
        cy,
        box_size=box_size,
        scale=scale,
        output_path=zoom_output_path,
        private_regions=getattr(planner, "last_private_regions", None),
    )
    if not crop_meta.get("ok"):
        return {"error": "zoom crop unavailable; no click sent"}, None

    try:
        refined = planner.next_action(
            goal=f"[ZOOM {crop_meta['scale']:.1f}x refine target inside crop] {goal}",
            screenshot_path=zoom_output_path,
            history=deepcopy(history),
        )
    except Exception as exc:
        return {"error": f"zoom refinement failed: {type(exc).__name__}"}, None
    if not isinstance(refined, dict) or "action" not in refined:
        return {"error": "zoom_click planner returned malformed action"}, None

    ref_kind = refined.get("action")
    if ref_kind in ("done", "fail", "ask_user"):
        return {}, refined

    if (
        ref_kind in ("click", "zoom_click")
        and not validate_action(refined)
        and refined["x"] < crop_meta["zoom_width"]
        and refined["y"] < crop_meta["zoom_height"]
    ):
        rx, ry = map_zoom_to_screen(float(refined["x"]), float(refined["y"]), crop_meta)
        ref_button = str(refined.get("button") or button)
        ref_clicks = int(refined.get("clicks") or clicks)
    else:
        return {"error": "zoom refinement must be a click inside the crop"}, None

    action["resolved_x"] = rx
    action["resolved_y"] = ry
    action["button"] = ref_button
    action["clicks"] = ref_clicks
    res = dispatch_fn(
        {"action": "click", "x": rx, "y": ry, "button": ref_button, "clicks": ref_clicks}
    )
    if isinstance(res, dict) and "error" not in res:
        res = {
            **res,
            "zoom_refined": True,
            "crop_box": crop_meta.get("crop_box"),
            "scale": crop_meta.get("scale"),
            "x": rx,
            "y": ry,
        }
    return res, None


def summarize_action_result(
    action: dict[str, Any],
    result: dict[str, Any],
) -> str:
    if "error" in result:
        return f"error: {result['error']}"
    kind = action["action"]
    if kind == "click":
        return f"clicked ({action.get('x')},{action.get('y')})"
    if kind == "zoom_click":
        rx = action.get("resolved_x", action.get("x"))
        ry = action.get("resolved_y", action.get("y"))
        return f"zoom_clicked ({rx},{ry})"
    if kind == "batch":
        return (
            f"batch executed {result.get('batch_executed', 0)}/{result.get('batch_total', 0)} steps"
        )
    if kind == "type":
        return f"typed {len(action.get('text', ''))} chars"
    if kind == "key":
        return f"pressed {action.get('keys')}"
    if kind == "move":
        return f"moved to ({action.get('x')},{action.get('y')})"
    if kind == "scroll":
        return f"scrolled {action.get('clicks')} ({action.get('direction', 'vertical')})"
    if kind == "drag":
        return (
            f"dragged ({action.get('start_x')},{action.get('start_y')})"
            f"->({action.get('end_x')},{action.get('end_y')})"
        )
    if kind == "focus_window":
        return f"focused window {action.get('query')!r}"
    if kind == "wait":
        return f"waited {action.get('ms')}ms"
    return "ok"
