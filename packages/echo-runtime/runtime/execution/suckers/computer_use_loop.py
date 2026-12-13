from __future__ import annotations

import base64
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from runtime.execution.misc.desktop_intent import recommend_execution_tier
from runtime.sensing.model_router import Message, ModelRequest, ModelRouter

from .computer_skills import (
    PYAUTOGUI_AVAILABLE,
    _focus_window,
    _keyboard_press,
    _keyboard_type,
    _mouse_click,
    _mouse_drag,
    _mouse_move,
    _mouse_scroll,
    _screen_capture,
)
from .computer_som import (
    build_uia_grounding_prompt,
    crop_zoom_screenshot,
    map_zoom_to_screen,
    normalize_grounder_action,
    parse_uitars_action_text,
    prepare_vision_screenshot,
    screenshot_diff_ratio,
    screenshot_dimensions,
    screenshot_fingerprint,
)
from .registry import Skill, SkillRegistry

_MAX_BATCH_STEPS = 6
_BATCH_ALLOWED_ACTIONS = frozenset(
    {
        "click",
        "click_element",
        "move",
        "scroll",
        "drag",
        "type",
        "key",
        "wait",
        "focus_window",
    }
)

_VALID_ACTIONS = {
    "click",
    "click_element",
    "zoom_click",
    "move",
    "scroll",
    "drag",
    "type",
    "key",
    "batch",
    "wait",
    "focus_window",
    "ask_user",
    "done",
    "fail",
}


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


class VisionPlanner(Protocol):
    def next_action(
        self,
        *,
        goal: str,
        screenshot_path: str,
        history: list[dict[str, Any]],
    ) -> dict[str, Any]: ...


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


@dataclass
class MockVisionPlanner:
    actions: list[dict[str, Any]] = field(default_factory=list)
    calls: list[dict[str, Any]] = field(default_factory=list)

    def next_action(
        self,
        *,
        goal: str,
        screenshot_path: str,
        history: list[dict[str, Any]],
    ) -> dict[str, Any]:
        self.calls.append(
            {
                "goal": goal,
                "screenshot_path": screenshot_path,
                "history_len": len(history),
            }
        )
        if self.calls and len(self.calls) - 1 < len(self.actions):
            return dict(self.actions[len(self.calls) - 1])
        return {"action": "fail", "reason": "mock script exhausted"}


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


_SYSTEM_PROMPT = """You are a desktop-automation planner. You see a screenshot \
and output EXACTLY one action as a JSON object on a single line. No prose.

Allowed schemas:
  {"action":"click_element","element_id":INT,"button":"left|right","clicks":1}
  {"action":"click","x":INT,"y":INT,"button":"left|right|middle","clicks":1}
  {"action":"zoom_click","x":INT,"y":INT,"box_size":320,"button":"left","clicks":1}
  {"action":"move","x":INT,"y":INT}
  {"action":"scroll","clicks":INT,"x":INT,"y":INT,"direction":"vertical|horizontal"}
  {"action":"drag","start_x":INT,"start_y":INT,"end_x":INT,"end_y":INT,"button":"left"}
  {"action":"focus_window","query":STRING}
  {"action":"type","text":STRING}
  {"action":"key","keys":["ctrl","c"]}
  {"action":"batch","steps":[{"action":"click","x":100,"y":200},{"action":"key","keys":["ctrl","a"]},{"action":"type","text":"hello"},{"action":"key","keys":["enter"]}]}
  {"action":"wait","ms":INT}
  {"action":"ask_user","reason":STRING}
  {"action":"done","summary":STRING}
  {"action":"fail","reason":STRING}

Prefer "click_element" using [#N] when matching Interactive UIA elements are listed. \
Use "batch" (max 6 deterministic steps) to execute predictable form/shortcut sequences in one turn. \
Use "zoom_click" for tiny/unlabeled targets or Canvas UI so the harness crops 2x and asks you to refine. \
If history reports [NO_VISUAL_CHANGE], switch tactic (try "zoom_click", "click_element", "focus_window", or "scroll"). \
Use "ask_user" for login, 2FA, CAPTCHA, or payment. Prefer "done" when satisfied. \
Coordinates are 0-indexed pixels from top-left of the provided screenshot."""


@dataclass
class ModelRouterVisionPlanner:
    router: ModelRouter
    model: str = "claude-sonnet-4-6"
    system_provider: str = "anthropic"  # anthropic / openai / mock
    max_tokens: int = 512
    system_prompt: str = _SYSTEM_PROMPT
    # Optional semantic-grounding hook. Called fresh each step; its text (e.g.
    # the on-screen window list) is added to the prompt alongside the
    # screenshot. ``None`` or a "" return → pure-pixel behaviour (unchanged).
    grounding: Callable[[], str] | None = None
    scale_screenshots: bool = True
    include_som_overlay: bool = True

    def next_action(
        self,
        *,
        goal: str,
        screenshot_path: str,
        history: list[dict[str, Any]],
    ) -> dict[str, Any]:
        grounding_text = ""
        elements: list[dict[str, Any]] = []
        if self.grounding is not None:
            try:
                grounding_text = self.grounding() or ""
            except Exception:  # noqa: BLE001 — grounding is best-effort, never fatal
                grounding_text = ""
        if self.include_som_overlay:
            som_text, elements = build_uia_grounding_prompt()
            if not grounding_text:
                grounding_text = som_text

        native_w, native_h = screenshot_dimensions(screenshot_path)
        scale_x, scale_y = 1.0, 1.0
        try:
            if self.scale_screenshots:
                image_bytes, scale_x, scale_y = prepare_vision_screenshot(
                    screenshot_path,
                    elements if self.include_som_overlay else None,
                )
            else:
                image_bytes = Path(screenshot_path).read_bytes()
        except OSError as e:
            return {
                "action": "fail",
                "reason": f"screenshot read failed: {e}",
            }
        b64 = base64.standard_b64encode(image_bytes).decode("ascii")

        history_text = _compact_history(history)
        route_hint = recommend_execution_tier(goal)
        route_line = (
            f"Recommended execution tier: {route_hint.get('tier')} "
            f"({route_hint.get('rationale', '')})\n\n"
        )
        grounding_block = f"{grounding_text}\n\n" if grounding_text else ""
        user_text = (
            f"Goal: {goal}\n\n"
            f"{route_line}"
            f"{grounding_block}"
            f"Previous actions (most recent last):\n{history_text}\n\n"
            f"Output ONE JSON action."
        )

        request = ModelRequest(
            model=self.model,
            messages=[
                Message(role="system", content=self.system_prompt),
                Message(role="user", content=user_text),
            ],
            max_tokens=self.max_tokens,
            system_provider=self.system_provider,
            images_b64=[b64],
        )

        try:
            resp = self.router.call(request)
        except Exception as e:  # noqa: BLE001
            return {
                "action": "fail",
                "reason": f"router call failed: {type(e).__name__}: {e}",
            }

        parsed = _parse_action_text(resp.text)
        if parsed.get("action") == "fail" and "(" in resp.text and ")" in resp.text:
            uitars = parse_uitars_action_text(
                resp.text, screen_width=native_w, screen_height=native_h
            )
            if uitars is not None:
                return uitars
        return normalize_grounder_action(
            parsed,
            screen_width=native_w,
            screen_height=native_h,
            scale_x=scale_x,
            scale_y=scale_y,
            elements=elements,
        )


def _compact_history(history: list[dict[str, Any]]) -> str:
    if not history:
        return "(none)"
    tail = history[-10:]
    lines = []
    for i, h in enumerate(tail):
        action = h.get("action", {}).get("action", "?")
        result_summary = h.get("result_summary", "")
        lines.append(f"{i + 1}. {action} → {result_summary}")
    return "\n".join(lines)


def _parse_action_text(text: str) -> dict[str, Any]:
    text = text.strip()
    if "```" in text:
        try:
            after = text.split("```", 1)[1]
            if "\n" in after:
                after = after.split("\n", 1)[1]
            text = after.split("```", 1)[0].strip()
        except IndexError:  # noqa: BLE001 — empty list edge case; benign
            pass
    if "{" in text and "}" in text:
        text = text[text.index("{") : text.rindex("}") + 1]
    try:
        obj = json.loads(text)
    except json.JSONDecodeError:
        return {"action": "fail", "reason": f"planner JSON parse failed: {text[:200]}"}
    if not isinstance(obj, dict) or "action" not in obj:
        return {"action": "fail", "reason": "planner output missing 'action'"}
    return obj


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


def _handle_terminal_action(
    action: dict[str, Any],
    goal: str,
    history: list[dict[str, Any]],
    screenshots_saved: list[str],
    iteration: int,
) -> dict[str, Any] | None:
    kind = action.get("action")
    if kind == "done":
        history.append({"action": action, "result_summary": "done"})
        return _final(
            "success",
            goal,
            history,
            screenshots_saved,
            summary=str(action.get("summary", "")),
            iterations=iteration + 1,
        )
    if kind == "fail":
        history.append({"action": action, "result_summary": "fail"})
        return _final(
            "planner_gave_up",
            goal,
            history,
            screenshots_saved,
            reason=str(action.get("reason", "")),
            iterations=iteration + 1,
        )
    if kind == "ask_user":
        history.append({"action": action, "result_summary": "ask_user"})
        return _final(
            "needs_user_takeover",
            goal,
            history,
            screenshots_saved,
            reason=str(action.get("reason", "user takeover requested")),
            iterations=iteration + 1,
        )
    return None


def _action_roi_center(action: dict[str, Any]) -> tuple[int, int] | None:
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
            roi = _action_roi_center(sub)
            if roi is not None:
                return roi
        return None
    if action.get("x") is not None and action.get("y") is not None:
        try:
            return int(action["x"]), int(action["y"])
        except (TypeError, ValueError):
            return None
    return None


def _execute_batch_action(
    action: dict[str, Any],
    *,
    dispatch_fn: Callable[[dict[str, Any]], dict[str, Any]],
    cancelled_fn: Callable[[], bool],
    wait_fn: Callable[[float], bool],
) -> tuple[dict[str, Any], bool]:
    """Execute up to ``_MAX_BATCH_STEPS`` atomic actions in sequence.

    Returns ``(result_dict, was_cancelled)``.
    """
    steps = action.get("steps")
    if not isinstance(steps, list) or not steps:
        return {"error": "batch action requires a non-empty list 'steps'"}, False
    if len(steps) > _MAX_BATCH_STEPS:
        return {"error": f"batch exceeds max steps ({len(steps)} > {_MAX_BATCH_STEPS})"}, False

    step_results: list[dict[str, Any]] = []
    for idx, step in enumerate(steps):
        if cancelled_fn():
            return {
                "batch_executed": len(step_results),
                "batch_total": len(steps),
                "step_results": step_results,
            }, True
        if not isinstance(step, dict):
            return {
                "error": f"batch step {idx} must be a dict",
                "step_results": step_results,
            }, False
        sub_kind = step.get("action")
        if sub_kind not in _BATCH_ALLOWED_ACTIONS:
            return {
                "error": f"batch step {idx} action {sub_kind!r} not allowed in batch",
                "step_results": step_results,
            }, False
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
                "batch_executed": len(step_results),
                "batch_total": len(steps),
                "step_results": step_results,
            }, False
    return {
        "batch_executed": len(step_results),
        "batch_total": len(steps),
        "step_results": step_results,
    }, False


def _execute_zoom_click_action(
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
    )
    if not crop_meta.get("ok"):
        action["resolved_x"] = cx
        action["resolved_y"] = cy
        res = dispatch_fn({"action": "click", "x": cx, "y": cy, "button": button, "clicks": clicks})
        if isinstance(res, dict) and "error" not in res:
            res = {**res, "zoom_fallback": True, "x": cx, "y": cy}
        return res, None

    refined = planner.next_action(
        goal=f"[ZOOM {crop_meta['scale']:.1f}x refine target inside crop] {goal}",
        screenshot_path=zoom_output_path,
        history=list(history),
    )
    if not isinstance(refined, dict) or "action" not in refined:
        return {"error": "zoom_click planner returned malformed action"}, None

    ref_kind = refined.get("action")
    if ref_kind in {"done", "fail", "ask_user"}:
        return {}, refined

    if (
        ref_kind in {"click", "zoom_click"}
        and refined.get("x") is not None
        and refined.get("y") is not None
    ):
        rx, ry = map_zoom_to_screen(float(refined["x"]), float(refined["y"]), crop_meta)
        ref_button = str(refined.get("button") or button)
        ref_clicks = int(refined.get("clicks") or clicks)
    else:
        rx, ry = cx, cy
        ref_button, ref_clicks = button, clicks

    action["resolved_x"] = rx
    action["resolved_y"] = ry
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


def _plan_next_action(
    goal: str,
    planner: VisionPlanner,
    history: list[dict[str, Any]],
    screenshots_saved: list[str],
    cancelled: Callable[[], bool],
    stopped: Callable[[], dict[str, Any]],
    iteration: int,
    shot_path: str,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    try:
        action = planner.next_action(goal=goal, screenshot_path=shot_path, history=list(history))
    except Exception as e:  # noqa: BLE001
        return {}, _final(
            "error",
            goal,
            history,
            screenshots_saved,
            reason=f"planner raised: {type(e).__name__}: {e}",
            iterations=iteration,
        )
    if cancelled():
        return {}, stopped()
    if not isinstance(action, dict) or "action" not in action:
        return {}, _final(
            "error",
            goal,
            history,
            screenshots_saved,
            reason="planner returned malformed action",
            iterations=iteration,
        )

    kind = action.get("action")
    if kind not in _VALID_ACTIONS:
        return {}, _final(
            "error",
            goal,
            history,
            screenshots_saved,
            reason=f"unknown action: {kind!r}",
            iterations=iteration,
        )
    terminal = _handle_terminal_action(action, goal, history, screenshots_saved, iteration)
    return action, terminal


def _run_computer_use_loop(
    goal: str,
    planner: VisionPlanner,
    *,
    screenshot_dir: str,
    sandbox_dir: str | None,
    max_iterations: int,
    wait_between_ms: int,
    stop_on_error: bool,
    capture_screen: Callable[..., dict[str, Any]] | None = None,
    dispatch_action: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
    cancellation_check: Callable[[], bool] | None = None,
    max_stuck_repeats: int = 3,
) -> dict[str, Any]:
    history: list[dict[str, Any]] = []
    screenshots_saved: list[str] = []
    prev_fp: str | None = None
    prev_shot_path: str | None = None
    last_roi_center: tuple[int, int] | None = None
    unchanged_streak = 0
    dispatch_fn = dispatch_action if dispatch_action is not None else _dispatch_action

    def cancelled() -> bool:
        try:
            return bool(cancellation_check and cancellation_check())
        except Exception:
            return True  # A broken revocation source must stop automation.

    def stopped() -> dict[str, Any]:
        return _final(
            "cancelled",
            goal,
            history,
            screenshots_saved,
            reason="automation stopped or permission revoked",
            iterations=len(history),
        )

    def wait_interruptibly(seconds: float) -> bool:
        if cancellation_check is None:
            time.sleep(seconds)
            return True
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            if cancelled():
                return False
            time.sleep(min(0.1, max(0, deadline - time.monotonic())))
        return not cancelled()

    if cancelled():
        return stopped()
    shot_dir = Path(screenshot_dir)
    shot_dir.mkdir(parents=True, exist_ok=True)

    for iteration in range(max_iterations):
        if cancelled():
            return stopped()
        requested_shot_path = str(shot_dir / f"iter_{iteration:03d}.png")
        cap = (capture_screen or _screen_capture)(path=requested_shot_path, sandbox_dir=sandbox_dir)
        if "error" in cap:
            return _final(
                "error",
                goal,
                history,
                screenshots_saved,
                reason=f"screenshot failed: {cap['error']}",
                iterations=iteration,
            )
        shot_path = str(cap.get("path") or requested_shot_path)
        if not Path(shot_path).is_file():
            return _final(
                "error",
                goal,
                history,
                screenshots_saved,
                reason=f"screenshot capture returned no readable artifact: {shot_path!r}",
                iterations=iteration,
            )
        screenshots_saved.append(shot_path)

        cur_fp = screenshot_fingerprint(shot_path)
        last_kind = history[-1].get("action", {}).get("action") if history else None
        if prev_shot_path and history and last_kind != "wait":
            diff_info = screenshot_diff_ratio(
                prev_shot_path,
                shot_path,
                roi_center=last_roi_center,
            )
            history[-1]["visual_diff"] = diff_info
            screen_unchanged = (
                not bool(diff_info.get("changed", True))
                if diff_info.get("method") == "pil"
                else bool(prev_fp and cur_fp and cur_fp == prev_fp)
            )
        elif prev_fp and cur_fp and cur_fp == prev_fp and last_kind != "wait":
            screen_unchanged = True
        else:
            screen_unchanged = False

        if screen_unchanged:
            unchanged_streak += 1
            history[-1]["result_summary"] = (
                f"{history[-1].get('result_summary', '')} "
                "[screen unchanged] [NO_VISUAL_CHANGE: try zoom_click, click_element, focus_window, or scroll]"
            )
            if max_stuck_repeats > 0 and unchanged_streak >= max_stuck_repeats:
                return _final(
                    "stuck",
                    goal,
                    history,
                    screenshots_saved,
                    reason=f"screen did not change for {unchanged_streak} consecutive actions",
                    iterations=iteration,
                )
        else:
            unchanged_streak = 0
        prev_fp = cur_fp
        prev_shot_path = shot_path

        if cancelled():
            return stopped()
        action, terminal = _plan_next_action(
            goal, planner, history, screenshots_saved, cancelled, stopped, iteration, shot_path
        )
        if terminal is not None:
            return terminal
        kind = action.get("action")

        if cancelled():
            return stopped()
        if kind == "batch":
            result, was_cancelled = _execute_batch_action(
                action,
                dispatch_fn=dispatch_fn,
                cancelled_fn=cancelled,
                wait_fn=wait_interruptibly,
            )
            if was_cancelled:
                return stopped()
        elif kind == "zoom_click":
            zoom_path = str(shot_dir / f"iter_{iteration:03d}_zoom.png")
            result, terminal_refined = _execute_zoom_click_action(
                action,
                goal=goal,
                shot_path=shot_path,
                zoom_output_path=zoom_path,
                planner=planner,
                history=history,
                dispatch_fn=dispatch_fn,
            )
            if terminal_refined is not None:
                done_res = _handle_terminal_action(
                    terminal_refined, goal, history, screenshots_saved, iteration
                )
                if done_res is not None:
                    return done_res
        elif kind == "wait" and cancellation_check is not None:
            ms = int(action.get("ms", 0))
            if ms < 0 or ms > 60_000:
                result = {"error": f"wait ms out of range: {ms}"}
            else:
                if not wait_interruptibly(ms / 1000):
                    return stopped()
                result = {"waited_ms": ms}
        else:
            result = dispatch_fn(action)
        last_roi_center = _action_roi_center(action)
        summary = _summarize_action_result(action, result)
        history.append({"action": action, "result": result, "result_summary": summary})
        if cancelled():
            return stopped()
        if "error" in result and stop_on_error:
            return _final(
                "error",
                goal,
                history,
                screenshots_saved,
                reason=f"action failed: {summary}",
                iterations=iteration + 1,
            )
        if wait_between_ms > 0 and not wait_interruptibly(wait_between_ms / 1000.0):
            return stopped()

    return _final(
        "max_iterations",
        goal,
        history,
        screenshots_saved,
        reason=f"reached max_iterations={max_iterations}",
        iterations=max_iterations,
    )


def _dispatch_action(action: dict[str, Any]) -> dict[str, Any]:
    kind = action["action"]
    if kind == "click_element":
        from .computer_som import resolve_element_id_action

        _, elements = build_uia_grounding_prompt()
        resolved = resolve_element_id_action(action, elements)
        if resolved.get("action") == "fail":
            return {"error": str(resolved.get("reason") or "click_element resolution failed")}
        action = resolved
        kind = "click"
    if kind == "click":
        return _mouse_click(
            x=int(action.get("x", -1)),
            y=int(action.get("y", -1)),
            button=str(action.get("button", "left")),
            clicks=int(action.get("clicks", 1)),
        )
    if kind == "type":
        return _keyboard_type(text=str(action.get("text", "")))
    if kind == "key":
        keys = action.get("keys")
        if not isinstance(keys, list):
            return {"error": "key action requires list 'keys'"}
        return _keyboard_press(keys=keys)
    if kind == "move":
        return _mouse_move(
            x=int(action.get("x", -1)),
            y=int(action.get("y", -1)),
        )
    if kind == "scroll":
        return _mouse_scroll(
            clicks=int(action.get("clicks", 0)),
            x=int(action["x"]) if action.get("x") is not None else None,
            y=int(action["y"]) if action.get("y") is not None else None,
            direction=str(action.get("direction", "vertical")),
        )
    if kind == "drag":
        return _mouse_drag(
            start_x=int(action.get("start_x", -1)),
            start_y=int(action.get("start_y", -1)),
            end_x=int(action.get("end_x", -1)),
            end_y=int(action.get("end_y", -1)),
            button=str(action.get("button", "left")),
            duration=float(action.get("duration", 0.3)),
        )
    if kind == "focus_window":
        return _focus_window(query=str(action.get("query", "")))
    if kind == "wait":
        ms = int(action.get("ms", 0))
        if ms < 0 or ms > 60_000:
            return {"error": f"wait ms out of range: {ms}"}
        time.sleep(ms / 1000.0)
        return {"waited_ms": ms}
    return {"error": f"unreachable action kind: {kind!r}"}


def _summarize_action_result(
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


def _final(
    status: str,
    goal: str,
    history: list[dict[str, Any]],
    screenshots: list[str],
    *,
    summary: str = "",
    reason: str = "",
    iterations: int = 0,
) -> dict[str, Any]:
    return {
        "status": status,
        "goal": goal,
        "iterations": iterations,
        "summary": summary,
        "reason": reason,
        "actions_taken": [h["action"] for h in history],
        "screenshots": screenshots,
    }


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


def make_computer_use_loop_skill(
    planner: VisionPlanner,
    *,
    journal: Any = None,
    default_screenshot_dir: str = ".",
    default_sandbox_dir: str | None = None,
    default_max_iterations: int = 10,
    default_wait_between_ms: int = 300,
    default_stop_on_error: bool = False,
    cancellation_check: Callable[[], bool] | None = None,
) -> Skill:

    def _handler(
        goal: str = "",
        *,
        screenshot_dir: str = default_screenshot_dir,
        sandbox_dir: str | None = default_sandbox_dir,
        max_iterations: int = default_max_iterations,
        wait_between_ms: int = default_wait_between_ms,
        stop_on_error: bool = default_stop_on_error,
        **_kw: Any,
    ) -> dict[str, Any]:
        if not goal:
            return {"error": "missing goal"}
        if not PYAUTOGUI_AVAILABLE:
            return {"error": "pyautogui not installed"}
        if max_iterations <= 0 or max_iterations > 200:
            return {"error": f"max_iterations out of range: {max_iterations}"}
        result = _run_computer_use_loop(
            goal=goal,
            planner=planner,
            screenshot_dir=screenshot_dir,
            sandbox_dir=sandbox_dir,
            max_iterations=max_iterations,
            wait_between_ms=wait_between_ms,
            stop_on_error=stop_on_error,
            cancellation_check=cancellation_check,
        )
        # Record loop outcomes (best-effort; never break the live loop).
        # Success → a journal Trajectory SkillForge can distil into an
        # (immune-gated) macro. Failure → a review-queue case the
        # browser-desktop repair-recipe pipeline clusters into a repair.
        if journal is not None:
            from runtime.execution.suckers.computer_use_record import (
                record_failed_loop,
                record_successful_loop,
            )

            if result.get("status") == "success":
                record_successful_loop(journal, result)
            elif result.get("status") != "cancelled":
                record_failed_loop(result)
        return result

    return Skill(
        name="computer_use_loop",
        description=(
            "Autonomous perception-action loop for desktop automation. "
            "Screenshots → vision planner → action → verify. "
            "Requires vision-capable planner + pyautogui."
        ),
        affinity=["desktop", "autonomous", "loop", "dangerous"],
        cost_profile="high",
        trusted_source="skill://public/computer_use_loop",
        handler=_handler,
        tests=[],  # Implementation note.
    )


def register_computer_use_loop(
    registry: SkillRegistry,
    planner: VisionPlanner,
    **kwargs: Any,
) -> int:
    skill = make_computer_use_loop_skill(planner, **kwargs)
    registry.register(skill, verify_tests=False)
    return 1
