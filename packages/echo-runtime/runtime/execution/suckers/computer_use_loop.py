from __future__ import annotations

import json
import re
import sys
import time
import uuid
from collections.abc import Callable
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES, import_review, split_reviews
from runtime.execution.misc.desktop_survey import wants_survey
from runtime.safety.approval.cancellation import current_cancellation_token
from runtime.safety.auth.path_guard import check_path

from ._computer_use_planner import (
    _SYSTEM_PROMPT,
    _VALID_ACTIONS,
    ModelRouterVisionPlanner,
    VisionPlanner,
    _UIAPlanner,
)
from ._computer_use_planner import (
    _UIA_SYSTEM as _UIA_SYSTEM,
)
from ._computer_use_planner import (
    MockVisionPlanner as MockVisionPlanner,
)
from ._computer_use_planner import (
    _compact_history as _compact_history,
)
from ._computer_use_planner import (
    _parse_action_text as _parse_action_text,
)
from .computer_alternative_save import explicit_save
from .computer_feedback import publish_intent_overlay
from .computer_navigation import NavigationWatch, view_signature
from .computer_outcome import Outcome, OutcomeProbe, bind_outcome
from .computer_save_dialog import (
    Export,
    OpenTable,
    SaveAs,
    complete_save_as,
    complete_table_open,
    finish_launcher,
)
from .computer_skills import (
    PYAUTOGUI_AVAILABLE,
    _focus_window,
    _keyboard_press,
    _keyboard_type,
    _mouse_click,
    _mouse_drag,
    _mouse_move,
    _mouse_scroll,
    _native_available,
    _screen_capture,
)
from .computer_som import (
    build_uia_grounding_prompt,
    screenshot_diff_ratio,
    screenshot_dimensions,
    screenshot_fingerprint,
)
from .computer_steering import SteeringHub, get_steering_hub
from .computer_table_dialogs import TableDialogs
from .computer_takeover_guard import HumanTakeoverGuard
from .computer_use_actions import (
    action_roi_center as _action_roi_center,
)
from .computer_use_actions import (
    execute_batch_action as _execute_batch_action,
)
from .computer_use_actions import (
    execute_zoom_click_action as _execute_zoom_click_action,
)
from .computer_use_actions import (
    summarize_action_result as _summarize_action_result,
)
from .computer_use_fast_path import (
    extract_element_rect,
    should_use_uia_fast_path,
    uia_tree_fingerprint,
)
from .computer_use_guard import (
    effect_steps,
    foreground_identity,
    foreground_owns_point,
    outside_frame,
    refresh_control,
    same_unconfirmed_input,
    validate_action,
)
from .computer_use_schema import desktop_loop_schema
from .computer_visual_buttons import (
    button_candidates,
)
from .computer_window_frame import WindowFrame, output_under_pointer, owns_pointer
from .computer_window_survey import InspectionFailure, WindowSurvey
from .computer_workflow import FileWorkflow, default_step_limit
from .computer_workflow_resume import DesktopCheckpoints, DesktopTurn
from .computer_workflow_windows import declared_roles, role_for_output
from .registry import Skill, SkillRegistry


def _handle_terminal_action(
    action: dict[str, Any],
    goal: str,
    history: list[dict[str, Any]],
    screenshots_saved: list[str],
    iteration: int,
    *,
    probe: OutcomeProbe | None,
    wait: Callable[[float], bool],
    cancelled: Callable[[], bool],
    timeout_ms: int,
    metrics: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    extra = metrics or {}
    kind = action.get("action")
    if kind == "done":
        # A planner cannot attest its own success. A wait, hover or changed frame
        # cannot clear an error or substitute for the requested result either.
        attempts = [
            h for h in history if "error" in h.get("result", {}) or effect_steps(h["action"])
        ]
        if not attempts:
            outcome = Outcome("none", "no_effect_attempted")
        elif "error" in attempts[-1].get("result", {}):
            outcome = Outcome("action", "action_failed")
        elif probe is not None:
            outcome = probe.check(wait=wait, cancelled=cancelled, timeout_ms=timeout_ms)
        else:
            unchanged = "NO_VISUAL_CHANGE" in attempts[-1].get("result_summary", "")
            outcome = Outcome("none", "no_visual_change" if unchanged else "no_independent_check")
        if cancelled() or outcome.code == "cancelled":
            return _final(
                "cancelled",
                goal,
                history,
                screenshots_saved,
                reason="automation stopped or permission revoked",
                iterations=iteration + 1,
                **extra,
            )
        history.append({"action": {"action": "done"}, "result_summary": outcome.code})
        status = (
            "success"
            if outcome.verified
            else ("unverified" if outcome.kind == "none" else "verification_failed")
        )
        return _final(
            status,
            goal,
            history,
            screenshots_saved,
            verification=outcome,
            summary=str(action.get("summary", "")) if outcome.verified else "",
            reason="" if outcome.verified else outcome.code,
            iterations=iteration + 1,
            **extra,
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
            **extra,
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
            **extra,
        )
    return None


def _emit_action_overlay(
    action: dict[str, Any],
    *,
    phase: str = "active",
    guide_only: bool = False,
    uia_elements: list[dict[str, Any]] | None = None,
    client: WindowFrame | None = None,
) -> tuple[str, dict[str, int] | None]:
    kind = str(action.get("action") or "click")
    overlay_kind = (
        "guide" if guide_only else (kind if kind in ("click", "move", "type", "key") else "click")
    )
    raw_intent = action.get("_intent") or action.get("intent") or ""
    intent = str(raw_intent).strip()[:48]
    rect = action.get("_rect") or extract_element_rect(action, uia_elements)
    x = action.get("x") if type(action.get("x")) is int else None
    y = action.get("y") if type(action.get("y")) is int else None
    if client and x is not None and y is not None:
        x, y = x + client.left, y + client.top
    if (x is None or y is None) and isinstance(rect, dict):
        x = rect["x"] + rect["width"] // 2
        y = rect["y"] + rect["height"] // 2
    publish_intent_overlay(
        overlay_kind,
        phase,
        x=x,
        y=y,
        rect=rect if isinstance(rect, dict) else None,
        intent=intent,
        mode="guide" if guide_only else "act",
    )
    return intent, rect if isinstance(rect, dict) else None


def _plan_next_action(
    goal: str,
    planner: VisionPlanner,
    history: list[dict[str, Any]],
    screenshots_saved: list[str],
    cancelled: Callable[[], bool],
    stopped: Callable[[], dict[str, Any]],
    iteration: int,
    shot_path: str,
    *,
    uia_text: str = "",
    uia_elements: list[dict[str, Any]] | None = None,
    steering_notes: list[str] | None = None,
    guide_only: bool = False,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    effective_goal = goal
    use_rich_kwargs = bool(getattr(planner, "supports_uia_fast_path", False))
    if not use_rich_kwargs and steering_notes:
        notes_line = "; ".join(steering_notes[-3:])
        effective_goal = f"{goal}\n[LIVE USER STEERING]: {notes_line}"
    try:
        if use_rich_kwargs:
            action = cast(_UIAPlanner, planner).next_action(
                goal=goal,
                screenshot_path=shot_path,
                history=deepcopy(history),
                uia_text=uia_text,
                uia_elements=uia_elements,
                steering_notes=steering_notes,
                guide_only=guide_only,
            )
        else:
            action = planner.next_action(
                goal=effective_goal,
                screenshot_path=shot_path,
                history=deepcopy(history),
            )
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
    if not isinstance(kind, str) or kind not in _VALID_ACTIONS:
        return {}, _final(
            "error",
            goal,
            history,
            screenshots_saved,
            reason=f"unknown action: {kind!r}",
            iterations=iteration,
        )
    return action, None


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
    expected: dict[str, Any] | None = None,
    verification_timeout_ms: int = 400,
    read_foreground: Callable[[], tuple[int, int] | None] | None = None,
    guide_only: bool = False,
    uia_fast_path: bool | None = None,
    enable_takeover_guard: bool = False,
    takeover_guard: HumanTakeoverGuard | None = None,
    steering_hub: SteeringHub | None = None,
    uia_provider: Callable[[], tuple[str, list[dict[str, Any]]]] | None = None,
    file_turn: DesktopTurn | None = None,
    save_as: SaveAs | None = None,
    open_table: OpenTable | None = None,
) -> dict[str, Any]:
    history: list[dict[str, Any]] = []
    screenshots_saved: list[str] = []
    prev_fp: str | None = None
    prev_shot_path: str | None = None
    prev_uia_fp: str | None = None
    retried_uia_timeout = False
    last_roi_center: tuple[int, int] | None = None
    unchanged_streak = 0
    uia_fast_steps = 0
    vision_steps = 0
    redacted_regions = 0
    steering_notes: list[str] = []
    escalate_vision_once = False
    dispatch = dispatch_action if dispatch_action is not None else _dispatch_action
    observed_window: tuple[int, int] | None = None
    requested_window: tuple[int, int] | None = None
    frame_size = (0, 0)
    client: WindowFrame | None = None
    run_id = uuid.uuid4().hex
    start_time = time.monotonic()

    def report_files(action: str, flow: FileWorkflow, **counts: int) -> None:
        from .research_progress import notify_progress

        notify_progress(
            action,
            round((time.monotonic() - start_time) * 1000),
            {"checked": len(flow.confirmed), "files": len(flow.outputs), **counts},
        )

    use_uia_fast = (
        bool(
            getattr(planner, "supports_uia_fast_path", False)
            and getattr(planner, "uia_fast_path", True)
        )
        if uia_fast_path is None
        else bool(uia_fast_path)
    )
    guard = takeover_guard or (HumanTakeoverGuard() if enable_takeover_guard else None)

    def takeover_reason() -> str:
        if guard is not None:
            detected = guard.check()
            if detected:
                return detected
            if guard.is_triggered:
                return guard.reason or "user_takeover"
        if steering_hub is not None:
            requested, reason = steering_hub.is_takeover_requested(run_id)
            if requested:
                return reason or "user_requested"
        return ""

    def cancelled() -> bool:
        try:
            if cancellation_check and cancellation_check():
                return True
        except Exception:
            return True  # A broken revocation source must stop automation.
        return bool(takeover_reason())

    def stopped() -> dict[str, Any]:
        t_reason = takeover_reason()
        if t_reason:
            return _final(
                "needs_user_takeover",
                goal,
                history,
                screenshots_saved,
                reason=f"human takeover triggered ({t_reason})",
                iterations=len(history),
                uia_fast_steps=uia_fast_steps,
                vision_steps=vision_steps,
                redacted_regions=redacted_regions,
                steering_applied=list(steering_notes),
                takeover_trigger=t_reason,
            )
        return _final(
            "cancelled",
            goal,
            history,
            screenshots_saved,
            reason="automation stopped or permission revoked",
            iterations=len(history),
            uia_fast_steps=uia_fast_steps,
            vision_steps=vision_steps,
            redacted_regions=redacted_regions,
            steering_applied=list(steering_notes),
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

    def confirm_export(flow: FileWorkflow, job: Export, save: SaveAs) -> bool | str | None:
        """Only a verified, single UIA launcher can initiate a native dialog."""

        def allowed() -> bool:
            if steering_hub:
                steering_notes.extend(steering_hub.drain_steering(run_id))
            return bool(
                not steering_notes
                and not cancelled()
                and file_turn
                and job.name == flow.current_output
                and (not tables or tables.permitted())
                and isinstance(planner, ModelRouterVisionPlanner)
                and planner.named_options(flow).get(job.title) == job.owner
                and flow.inputs_unchanged(cancelled)
                and file_turn.ready_to_write(flow)
                and not cancelled()
            )

        if not read_foreground:
            return False
        try:
            if tables and tables.source:
                if not open_table or not tables.opened(
                    open_table,
                    read_foreground,
                    allowed,
                    wait_interruptibly,
                    uia_provider or build_uia_grounding_prompt,
                ):
                    return False
                return "imported"
            result = finish_launcher(job, save, read_foreground, allowed, wait_interruptibly)
            if result is not True:
                return result
            # Closing a modal proves neither Save nor a durable file. Only
            # observe on a slow write. Never click the export command again.
            output = next(item for item in flow.outputs if item.path == job.name)
            state = output.probe.check(
                wait=wait_interruptibly, cancelled=cancelled, timeout_ms=1800
            )
            if not state.verified:
                if state.code == "row_evidence_invalid":
                    return state.code
                return False
            if tables:
                tables.saved()
            flow.record_input()
            return True
        except Exception:
            return False

    navigation_blocked = False
    menu_view = b""
    named_local = ""
    command_dispatched = False

    def still_missing() -> bool:
        try:
            return bool(probe and probe.observe().code == "file_missing")
        except Exception:
            return False

    def dispatch_fn(action: dict[str, Any]) -> dict[str, Any]:
        nonlocal requested_window, navigation_blocked
        if cancelled():
            return {"error": "cancelled"}
        if reason := validate_action(action):
            return {"error": reason}
        requested = None
        if (
            isinstance(planner, ModelRouterVisionPlanner)
            and workflow
            and action["action"] == "focus_window"
        ):
            requested = planner.window_binding
            if not requested:
                # A normal UIA or vision answer may also ask to switch. Bind
                # its exact title to the pre-inference observation too. Never
                # forward a fuzzy search or accept a model-supplied handle.
                query = str(action.get("query", "")).strip().casefold()
                requested = next(
                    (
                        (name, key)
                        for name, key in planner.window_options.items()
                        if name.casefold() == query
                    ),
                    None,
                )
                if not requested or requested[1] == observed_window:
                    return {"error": "output window is unclear", "focus_lost": True}
                planner.window_binding = requested
                action["query"] = f"win32:{requested[1][0]}:{requested[1][1]}"
            title, identity = requested
            try:
                refreshed_windows = planner.named_options(workflow)
            except (TypeError, ValueError, RuntimeError, OSError):
                refreshed_windows = {}
            if (
                refreshed_windows.get(title) != identity
                or action.get("query") != f"win32:{identity[0]}:{identity[1]}"
            ):
                return {"error": "output window changed before switching", "focus_lost": True}
        writing = action.get("action") in ("type", "key", "drag", "click", "click_element")
        opens_dialog = bool(
            workflow and writing and (tables or workflow.opens_output_dialog(action, uia_elements))
        )
        named_launcher = (
            opens_dialog
            and not client
            and kind == "click"
            and action.get("button", "left") == "left"
            and action.get("clicks", 1) == 1
        )
        visual_point = None
        if client and isinstance(planner, ModelRouterVisionPlanner) and planner.visual_target:
            opens_dialog = planner.visual_target.opens_dialog
            try:
                before = refresh_control(action, uia_provider or build_uia_grounding_prompt)
                visual_point = before["x"], before["y"]
                stable_button = (
                    read_foreground
                    and client.stable(read_foreground)
                    and planner.visual_target.unchanged(
                        client,
                        before,
                        cancelled,
                    )
                )
            except Exception:
                stable_button = False
            if not stable_button or cancelled():
                return {"error": "visual output control changed", "focus_lost": True}
        if tables and writing and not named_launcher:
            return {"error": "table command unverified", "uncertain": True}
        if workflow and writing:
            try:
                stable = workflow.inputs_unchanged(cancelled) and (
                    not file_turn or file_turn.ready_to_write(workflow)
                )
            except Exception:
                stable = False
            if not stable:
                if file_turn:
                    file_turn.before_input()
                return {"error": "workflow files changed during planning", "uncertain": True}
        try:
            if client:
                action = client.absolute(action)
            refreshed = refresh_control(action, uia_provider or build_uia_grounding_prompt)
        except (KeyError, TypeError, ValueError, OSError, RuntimeError):
            return {"error": "control changed; re-observe before clicking"}
        if refreshed is not action:
            action.update(refreshed)
        if visual_point and visual_point != (action.get("x"), action.get("y")):
            return {"error": "visual output control changed", "focus_lost": True}
        if validate_action(action) or (not client and outside_frame(action, frame_size)):
            return {"error": "target outside the observed screen"}
        # UIA rebinding or a zoom refinement can change a target after the
        # initial check. Compare the final pointer before any input is sent.
        if (watch and watch.repeats(action)) or (alternative and not still_missing()):
            navigation_blocked = True
            return {"error": "repeated navigation cycle"}
        if same_unconfirmed_input(action, history):
            return {"error": "duplicate input blocked", "duplicate_prevented": True}
        if read_foreground:
            try:
                if read_foreground() != observed_window and (
                    not wait_interruptibly(0.12) or read_foreground() != observed_window
                ):
                    return {"error": "foreground changed; input stopped", "focus_lost": True}
            except Exception:
                return {"error": "foreground unavailable; input stopped", "focus_lost": True}
        if cancelled():
            return {"error": "cancelled"}
        owner_title = ""
        if (
            workflow
            and workflow.started is not None
            and isinstance(planner, ModelRouterVisionPlanner)
            and action["action"] != "focus_window"
        ):
            try:
                options = planner.named_options(workflow)
                owner_title = next(
                    (title for title, pair in options.items() if pair == observed_window), ""
                )
                still_bound = bool(owner_title)
                if client and (not read_foreground or not client.stable(read_foreground)):
                    still_bound = False
            except Exception:
                still_bound = False
            if not still_bound or cancelled():
                return {"error": "named output windows changed", "focus_lost": True}
            if writing and action.get("action") == "click" and not action.get("_control_identity"):
                try:
                    _, controls = (uia_provider or build_uia_grounding_prompt)()
                    if workflow.conflicting_pixel(output_under_pointer(action, controls)):
                        return {"error": "pixel points to another output", "focus_lost": True}
                except Exception:
                    return {"error": "cannot verify clicked output", "focus_lost": True}
        try:
            if guard is not None:
                guard.pause_mouse_tracking()
            if (
                dispatch_action is None
                and observed_window
                and (
                    (workflow and workflow.started is not None)
                    or (
                        action.get("action") == "click"
                        and (workflow or action.get("_control_identity"))
                    )
                )
                and not owns_pointer(observed_window, action, foreground_owns_point)
            ):
                return {"error": "target point no longer on observed window", "focus_lost": True}
            if alternative:
                # The chosen element may still exist even though another
                # matching entry appeared during inference. Rebind the menu.
                _, live_menu = (uia_provider or build_uia_grounding_prompt)()
                if steering_hub:
                    steering_notes.extend(steering_hub.drain_steering(run_id))
                if (
                    not menu_view
                    or not read_foreground
                    or steering_notes
                    or menu_view != view_signature(observed_window, live_menu, "")
                    or not still_missing()
                    or read_foreground() != observed_window
                    or cancelled()
                ):
                    return {"error": "local save menu changed", "uncertain": True}
            if (tables or survey) and writing:
                _, live = (uia_provider or build_uia_grounding_prompt)()
                if steering_hub:
                    steering_notes.extend(steering_hub.drain_steering(run_id))
                if (
                    (survey is not None and not survey.permits(options, action, live))
                    or (tables is not None and not tables.recheck(action, live, observed_window))
                    or not read_foreground
                    or read_foreground() != observed_window
                    or steering_notes
                    or cancelled()
                ):
                    return {
                        "error": "window survey changed" if survey else "table command unverified",
                        "uncertain": True,
                    }
            if file_turn and effect_steps(action):
                file_turn.before_input(writing=writing)
            result = dispatch(action)
            if guard is not None and action.get("action") in ("click", "move", "drag", "scroll"):
                rx = action.get("end_x", action.get("x"))
                ry = action.get("end_y", action.get("y"))
                guard.note_agent_cursor(rx, ry)
        except Exception as exc:
            return {"error": f"dispatch raised {type(exc).__name__}", "uncertain": True}
        finally:
            if guard is not None:
                guard.resume_mouse_tracking(sync_cursor=True)
        if not isinstance(result, dict):
            return {"error": "invalid action result", "uncertain": True}
        if (
            result.get("ok") is False
            or result.get("success") is False
            or result.get("status") in ("failed", "error", "cancelled", "denied")
        ):
            return {**result, "error": result.get("error") or "action rejected"}
        if workflow and writing and "error" not in result and not opens_dialog:
            workflow.record_input()
        if (
            save_as
            and named_launcher
            and owner_title
            and observed_window
            and workflow
            and file_turn
            and not guide_only
            and not steering_notes
            and "error" not in result
        ):
            job = Export(observed_window, owner_title, root, workflow.current_output)
            saved = confirm_export(workflow, job, save_as)
            if saved == "row_evidence_invalid":
                return {"error": saved, "uncertain": True}
            if saved == "imported":
                if not tables or not tables.mark:
                    return {"error": "unverified table import", "uncertain": True}
                if not cancelled() and file_turn.boundary(
                    workflow, observed_window, table=tables.mark
                ):
                    report_files(
                        "desktop_imported",
                        workflow,
                        imported=len(tables.loaded),
                        inputs=len(tables.inputs()),
                    )
                return {**result, "native_table_import": True}
            if saved is False or (tables and saved is not True):
                return {
                    "error": "unverified table import"
                    if tables and tables.source
                    else "unverified save dialog",
                    "uncertain": True,
                }
            if saved:
                result = {**result, "native_save_dialog": True}
        if action["action"] == "focus_window" and read_foreground and "error" not in result:
            window = result.get("window")
            if isinstance(window, dict) and window.get("hwnd") and window.get("pid"):
                requested_window = (window["hwnd"], window["pid"])
                if requested and requested_window != requested[1]:
                    return {"error": "different output window selected", "focus_lost": True}
            elif observed_window:
                return {"error": "focus target not confirmed", "focus_lost": True}
        return result

    def terminal_action(action: dict[str, Any], step: int) -> dict[str, Any] | None:
        # A matching file may have appeared after opening a storage location
        # or while the model was thinking. It cannot prove which command ran.
        if named_local and action.get("action") == "done" and not command_dispatched:
            action = {"action": "ask_user", "reason": "local command was not sent"}
        return _handle_terminal_action(
            action,
            goal,
            history,
            screenshots_saved,
            step,
            probe=probe,
            wait=wait_interruptibly,
            cancelled=cancelled,
            timeout_ms=verification_timeout_ms,
            metrics={
                "uia_fast_steps": uia_fast_steps,
                "vision_steps": vision_steps,
                "redacted_regions": redacted_regions,
                "steering_applied": list(steering_notes),
            },
        )

    if cancelled():
        return stopped()
    if type(verification_timeout_ms) is not int or not 100 <= verification_timeout_ms <= 10000:
        return _final(
            "error", goal, history, screenshots_saved, reason="invalid verification timeout"
        )

    def review_stop(iterations: int, saved: bool) -> dict[str, Any]:
        return _final(
            "needs_user_takeover",
            goal,
            history,
            screenshots_saved,
            reason="desktop_review_pause" if saved else "desktop_review_unavailable",
            iterations=iterations,
            uia_fast_steps=uia_fast_steps,
            vision_steps=vision_steps,
            redacted_regions=redacted_regions,
            steering_applied=list(steering_notes),
        )

    directory = check_path(screenshot_dir, sandbox_dir=sandbox_dir)
    if not directory.allow or not directory.resolved:
        return _final(
            "error", goal, history, screenshots_saved, reason="screenshot directory blocked"
        )
    shot_dir = Path(directory.resolved)
    workflow: FileWorkflow | None = None
    tables: TableDialogs | None = None
    survey: WindowSurvey | None = None
    probe: OutcomeProbe | None = None
    try:
        root = Path(sandbox_dir).resolve() if sandbox_dir else shot_dir
        if wants_survey(goal) and (
            not file_turn
            or guide_only
            or not read_foreground
            or not use_uia_fast
            or not isinstance(planner, ModelRouterVisionPlanner)
            or not isinstance(expected, dict)
            or expected.get("kind") != "files"
        ):
            raise ValueError("inspection requires an authorized Windows UIA task")
        if isinstance(expected, dict) and expected.get("kind") == "files":
            if not file_turn and not guide_only:
                manifest = expected.get("files")
                if split_reviews(goal, len(manifest) if isinstance(manifest, list) else 0)[
                    1
                ] or import_review(goal):
                    raise ValueError("desktop pause requires an authorized new-file task")
            if read_foreground:
                observed_window = read_foreground()
                if not observed_window:
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason="foreground unavailable",
                    )
            if file_turn and not guide_only:
                workflow = file_turn.restore(
                    expected,
                    root,
                    shot_dir,
                    goal,
                    planner,
                    observed_window,
                    cancelled,
                    wait_interruptibly,
                )
            if not workflow:
                workflow = FileWorkflow.bind(expected, root)
                workflow.plan(planner, goal, cancelled)
            if cancelled():
                return stopped()
            probe = workflow.probe()
            if file_turn and not guide_only:
                file_turn.track_creations(workflow)
                report_files("desktop_resume" if workflow.confirmed else "desktop_plan", workflow)
            tables = TableDialogs.bind(workflow, root, file_turn.table if file_turn else None)
            survey = WindowSurvey.begin(workflow, tables)
            if (survey or tables) and uia_provider is None:
                from .computer_window_controls import window_commands

                def inspect_current_window() -> tuple[str, list[dict[str, Any]]]:
                    return window_commands(
                        observed_window, read_foreground, tables=tables is not None
                    )

                uia_provider = inspect_current_window
            if tables and (
                not file_turn
                or guide_only
                or not open_table
                or not save_as
                or not read_foreground
                or not use_uia_fast
                or not isinstance(planner, ModelRouterVisionPlanner)
            ):
                raise ValueError("table dialogs require a bound Windows UIA session")
            if isinstance(planner, ModelRouterVisionPlanner):
                # The shared planner may be serving a different run. Keep
                # progress and protected regions local to this invocation.
                planner = replace(planner, file_workflow=workflow, cancelled=cancelled)
        else:
            probe = bind_outcome(goal, expected, root)
        shot_dir.mkdir(parents=True, exist_ok=True)
    except (OSError, RuntimeError, ValueError, TypeError) as exc:
        if cancelled():
            return stopped()
        return _final("error", goal, history, screenshots_saved, reason=f"preflight failed: {exc}")

    named_local = (
        probe.new_output
        if probe
        and probe.new_output
        and use_uia_fast
        and read_foreground
        and not (workflow or guide_only)
        and isinstance(planner, ModelRouterVisionPlanner)
        and planner.system_prompt == _SYSTEM_PROMPT
        and explicit_save(goal, probe.new_output)
        else ""
    )

    if named_local and isinstance(planner, ModelRouterVisionPlanner):
        planner = replace(planner, cancelled=cancelled)

    # Verified file workflows track progress by sealed output and inputs.
    # A pair of recurring windows alone is normal in that case.
    watch = (
        NavigationWatch(max_stuck_repeats)
        if max_stuck_repeats > 0 and not (workflow or guide_only)
        else None
    )

    def repeated_route(step: int) -> dict[str, Any]:
        if named_local:
            return _final(
                "needs_user_takeover",
                goal,
                history,
                screenshots_saved,
                reason="local output or menu changed before confirmation",
                iterations=step + 1,
            )
        if cancelled():
            return stopped()
        check = (
            probe.check(
                wait=wait_interruptibly,
                cancelled=cancelled,
                timeout_ms=verification_timeout_ms,
            )
            if probe
            else None
        )
        if cancelled() or check and check.code == "cancelled":
            return stopped()
        verified = check is not None and check.verified
        return {
            **_final(
                "success" if verified else "stuck",
                goal,
                history,
                screenshots_saved,
                reason="" if verified else "repeated navigation cycle",
                verification=check,
                iterations=step + 1,
                uia_fast_steps=uia_fast_steps,
                vision_steps=vision_steps,
                redacted_regions=redacted_regions,
                steering_applied=list(steering_notes),
            ),
            "duplicate_prevented": True,
        }

    def planning_context(controls: list[dict[str, Any]], path: str = "") -> list[dict[str, Any]]:
        if watch is None:
            return history
        period = watch.observe(observed_window, controls, path)
        if not period or not history:
            return history
        # Keep advice scoped to the current observation. After a change
        # only a counter survives, never a stale control number or prompt.
        previous = history[-1]
        previous["navigation_cycle"] = True
        note = watch.reminder(period, controls)
        prompt = {**previous, "result_summary": previous.get("result_summary", "") + " " + note}
        index = watch.blocked_index(controls)
        if (
            not path
            and index
            and observed_window
            and not steering_notes
            and probe
            and probe.new_output
            and isinstance(planner, ModelRouterVisionPlanner)
            and planner.system_prompt == _SYSTEM_PROMPT
        ):
            prompt["_alternative_save"] = (probe.new_output, index)
        return [*history[:-1], prompt]

    if steering_hub is not None:
        steering_hub.register_run(run_id, goal=goal, guide_only=guide_only)
    loop_status = "finished"
    try:
        if guard is not None:
            guard.start()
        for iteration in range(max_iterations):
            if cancelled():
                loop_status = "cancelled"
                return stopped()
            if steering_hub is not None:
                fresh_notes = steering_hub.drain_steering(run_id)
                if fresh_notes:
                    steering_notes.extend(fresh_notes)
                    if watch:
                        watch.clear()
                    if file_turn:
                        file_turn.before_input()
                    escalate_vision_once = False
            if workflow and history and any(effect_steps(h["action"]) for h in history):
                completed_before = len(workflow.confirmed)
                try:
                    phase = workflow.advance(wait_interruptibly, cancelled)
                except Exception:
                    phase = "observer_error"
                if phase == "pending" and len(workflow.confirmed) > completed_before:
                    pause = file_turn is not None and len(workflow.confirmed) in file_turn.pauses
                    saved = False
                    if (
                        file_turn
                        and not steering_notes
                        and "error" not in history[-1].get("result", {})
                        and not cancelled()
                    ):
                        saved = file_turn.boundary(workflow, observed_window)
                        if not pause:
                            report_files("desktop_verified", workflow)
                    if pause and not cancelled():
                        loop_status = "paused"
                        return review_stop(iteration, saved)
                    # An export can change a file without changing any pixels
                    # or control labels. Begin a new observation for the next
                    # deliverable only after a stable independent read.
                    prev_uia_fp = prev_fp = prev_shot_path = None
                    unchanged_streak = 0
                    last_roi_center = None
                    escalate_vision_once = False
                if phase == "cancelled" or cancelled():
                    loop_status = "cancelled"
                    return stopped()
                if phase == "complete":
                    checked = terminal_action({"action": "done"}, iteration)
                    if checked is not None:
                        return checked
                if phase != "pending":
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason=phase,
                        iterations=iteration,
                        uia_fast_steps=uia_fast_steps,
                        vision_steps=vision_steps,
                        redacted_regions=redacted_regions,
                        steering_applied=list(steering_notes),
                    )
            if read_foreground:
                try:
                    current = read_foreground()
                    previous = effect_steps(history[-1]["action"]) if history else []
                    expected_window = requested_window or observed_window
                    requested_window = None
                    if expected_window and current != expected_window:
                        # Never capture a different app or send it input after an
                        # unexpected focus switch. A completed output is still readable.
                        if (
                            probe is not None
                            and probe.kind in ("file", "files", "window")
                            and previous
                        ):
                            checked = terminal_action({"action": "done"}, iteration)
                            if checked and checked["status"] in ("success", "cancelled"):
                                return checked
                        return _final(
                            "needs_user_takeover",
                            goal,
                            history,
                            screenshots_saved,
                            reason="foreground changed between observations",
                            iterations=iteration,
                            uia_fast_steps=uia_fast_steps,
                            vision_steps=vision_steps,
                            redacted_regions=redacted_regions,
                            steering_applied=list(steering_notes),
                        )
                    observed_window = current
                except Exception:
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason="foreground unavailable",
                        iterations=iteration,
                        uia_fast_steps=uia_fast_steps,
                        vision_steps=vision_steps,
                        redacted_regions=redacted_regions,
                        steering_applied=list(steering_notes),
                    )

            step_goal = workflow.guidance(goal) if workflow else goal
            # UIA locations are already native screen positions. Never
            # inherit a previous observation's pixel dimensions or offset.
            frame_size = (0, 0)
            client = None
            if workflow:
                workflow.active_window = observed_window
            activation: dict[str, Any] | None = None
            options: dict[str, tuple[int, int]] = {}
            if (
                workflow
                and workflow.started is not None
                and isinstance(planner, ModelRouterVisionPlanner)
            ):
                # A desktop request often starts in the chat window. Ask
                # about the named titles only, before reading any controls
                # or capturing an unrelated foreground. A later focus loss
                # is a stop, never an invitation to recapture the desktop.
                try:
                    options = planner.named_options(workflow)
                    if (
                        not options
                        or not observed_window
                        or steering_notes
                        or (tables and not survey and not tables.check_windows(options))
                    ):
                        activation = {
                            "action": "ask_user",
                            "reason": "named output windows unavailable",
                        }
                    elif not history and file_turn and file_turn.refocus:
                        binding = file_turn.original_window(options)
                        if not binding:
                            activation = {
                                "action": "ask_user",
                                "reason": "saved output window unavailable",
                            }
                        else:
                            planner.window_binding = binding
                            planner.returning_to_saved_window = True
                            hwnd, pid = binding[1]
                            activation = {
                                "action": "focus_window",
                                "query": f"win32:{hwnd}:{pid}",
                            }
                    elif observed_window not in options.values():
                        if history or workflow.confirmed:
                            activation = {
                                "action": "ask_user",
                                "reason": "named output windows changed",
                            }
                        elif survey:
                            activation = survey.inspect(planner, options, [], cancelled)
                        else:
                            activation = planner.select_output_window(workflow, options)
                    elif (
                        not survey
                        and (
                            owner := role_for_output(
                                workflow.current_output, declared_roles(workflow.goal, options)
                            )
                        )
                        and options[owner] != observed_window
                    ):
                        # Even another named app may show an identically labelled
                        # command. Resolve an explicit role before observing it.
                        activation = planner.select_output_window(workflow, options)
                except Exception:
                    activation = {
                        "action": "ask_user",
                        "reason": "desktop_survey_undecided"
                        if survey
                        else "cannot identify output window",
                    }
                if cancelled():
                    return stopped()
            uia_text = ""
            uia_elements: list[dict[str, Any]] = []
            if not activation and (
                use_uia_fast
                or (isinstance(planner, ModelRouterVisionPlanner) and planner.include_som_overlay)
            ):
                try:
                    uia_text, uia_elements = (uia_provider or build_uia_grounding_prompt)()
                except (OSError, RuntimeError, ValueError, TypeError):
                    uia_text, uia_elements = ("", [])
                if cancelled():
                    return stopped()
                if read_foreground and observed_window:
                    try:
                        stable = read_foreground() == observed_window
                    except Exception:
                        stable = False
                    if not stable:
                        return _final(
                            "needs_user_takeover",
                            goal,
                            history,
                            screenshots_saved,
                            reason="foreground changed during control observation",
                            iterations=iteration,
                        )

            # After focus, bind an import to a verified source *and* a fresh
            # control. No fallback to pixels or free-form model actions.
            if tables and file_turn and not activation:
                try:
                    if file_turn.check_merge(tables, options, uia_elements, cancelled):
                        if cancelled():
                            return stopped()
                        loop_status = "paused"
                        return review_stop(iteration, True)
                except Exception:
                    if cancelled():
                        return stopped()
                    activation = {"action": "ask_user", "reason": "table command unverified"}

            if survey and not activation:
                try:
                    before_scan = len(survey.offers)
                    activation = survey.inspect(planner, options, uia_elements, cancelled)
                    if len(survey.offers) > before_scan:
                        report_files(
                            "desktop_inspected",
                            survey.flow,
                            inspected=len(survey.offers),
                            windows=len(survey.names),
                        )
                except InspectionFailure as exc:
                    activation = {"action": "ask_user", "reason": exc.code}
                except Exception:
                    activation = {
                        "action": "ask_user",
                        "reason": "export window or button could not be verified",
                    }
                if cancelled():
                    return stopped()
            if tables and not activation:
                try:
                    if tables.inputs():
                        activation = tables.plan(planner, options, uia_elements, cancelled)
                except Exception:
                    activation = {"action": "ask_user", "reason": "table command unverified"}
                if cancelled():
                    return stopped()
            can_fast_path = False
            if (
                not activation
                and workflow
                and workflow.started is not None
                and isinstance(planner, ModelRouterVisionPlanner)
                and button_candidates(uia_elements)
            ):
                # Resolve the destination before taking pixels. An unrelated
                # window with similar filenames must not influence the choice.
                try:
                    if not planner.window_binding or planner.returning_to_saved_window:
                        choice = planner.output_window(workflow, options)
                        if not choice or options.get(choice) != observed_window:
                            activation = planner.select_output_window(
                                workflow, options, selected=choice
                            )
                    escalate_vision_once = True
                except Exception:
                    activation = {"action": "ask_user", "reason": "cannot identify output window"}
                if cancelled():
                    return stopped()
            if use_uia_fast and not escalate_vision_once:
                can_fast_path, _ = should_use_uia_fast_path(
                    workflow.routing_goal(step_goal, options) if workflow else step_goal,
                    uia_elements,
                    force_vision=escalate_vision_once,
                    min_elements=1
                    if tables
                    and any(
                        c.get("control_type") in ("Button", "ButtonControl")
                        and tables.flow._output_command(c)
                        == (tables.flow.current_output.casefold(), True)
                        for c in uia_elements
                    )
                    else 3,
                )
            escalate_vision_once = False

            action: dict[str, Any] = {}
            shot_path = ""
            used_fast_path = False
            alternative = False
            destination = False
            if named_local:
                if (
                    not can_fast_path
                    or not observed_window
                    or steering_notes
                    or not still_missing()
                    or history
                    and (prev_uia_fp == uia_tree_fingerprint(uia_elements) or len(history) > 1)
                ):
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason="cannot verify the local file menu",
                        iterations=iteration,
                        steering_applied=list(steering_notes),
                    )
                # At most one change of location before choosing an exact
                # file command. No screen or keyboard fallback on ambiguity.
                destination = not history and not any(
                    named_local.casefold() in str(c.get("name") or "").casefold()
                    for c in uia_elements
                )
            if activation:
                action = activation
                used_fast_path = can_fast_path = True
                uia_fast_steps += int(activation["action"] in ("focus_window", "click"))
            elif can_fast_path:
                cur_uia_fp = uia_tree_fingerprint(uia_elements)
                last_kind = history[-1].get("action", {}).get("action") if history else None
                if prev_uia_fp and cur_uia_fp == prev_uia_fp and history and last_kind != "wait":
                    history[-1]["result_summary"] = (
                        f"{history[-1].get('result_summary', '')} [NO_UIA_CHANGE: trying visual observation]"
                    )
                    can_fast_path = False
                else:
                    prev_uia_fp = cur_uia_fp
                    context = (
                        [
                            *history,
                            {
                                "_alternative_save": (named_local, None),
                                "_storage_location": destination,
                            },
                        ]
                        if named_local
                        else planning_context(uia_elements)
                    )
                    alternative = bool(context and context[-1].get("_alternative_save"))
                    if alternative:
                        menu_view = view_signature(observed_window, uia_elements, "")
                    if alternative and not still_missing():
                        return repeated_route(iteration)
                    action, terminal = _plan_next_action(
                        step_goal,
                        planner,
                        context,
                        screenshots_saved,
                        cancelled,
                        stopped,
                        iteration,
                        "",
                        uia_text=uia_text,
                        uia_elements=uia_elements,
                        steering_notes=steering_notes,
                        guide_only=guide_only,
                    )
                    if terminal is not None:
                        return terminal
                    if (
                        action.pop("_uia_request_timeout", False) is True
                        and action.get("action") == "fail"
                        and isinstance(planner, ModelRouterVisionPlanner)
                        and workflow
                        and (not history or workflow.started == set(workflow.confirmed))
                        and observed_window
                        and not (guide_only or steering_notes or retried_uia_timeout)
                        and iteration + 1 < max_iterations
                    ):
                        # No action was submitted. Consume a normal step, recheck
                        # cancellation and focus, and take a fresh UIA observation.
                        # Never replay a write whose outcome is still unknown.
                        retried_uia_timeout = True
                        prev_uia_fp = None
                        continue
                    if action.get("action") == "need_vision":
                        can_fast_path = False
                    else:
                        used_fast_path = True
                        uia_fast_steps += 1

            if tables and not can_fast_path:
                return _final(
                    "needs_user_takeover",
                    goal,
                    history,
                    screenshots_saved,
                    reason="table command unverified",
                    iterations=iteration,
                )
            if not can_fast_path:
                requested_shot_path = str(shot_dir / f"{run_id}_iter_{iteration:03d}.png")
                try:
                    if (
                        workflow
                        and workflow.started is not None
                        and isinstance(planner, ModelRouterVisionPlanner)
                    ):
                        if not observed_window or not read_foreground:
                            raise ValueError("missing target window")
                        title = next(
                            k
                            for k, v in planner.named_options(workflow).items()
                            if v == observed_window
                        )
                        client = WindowFrame.locate(observed_window, title)
                        uia_elements = client.project(uia_elements)
                        if not check_path(requested_shot_path, sandbox_dir=root).allow:
                            raise ValueError("capture outside the task root")
                        client.save(Path(requested_shot_path), read_foreground, cancelled)
                        cap: dict[str, Any] = {"path": requested_shot_path}
                    else:
                        cap = (capture_screen or _screen_capture)(
                            path=requested_shot_path, sandbox_dir=sandbox_dir
                        )
                except Exception as exc:
                    if cancelled():
                        return stopped()
                    if workflow and workflow.started is not None:
                        return _final(
                            "needs_user_takeover",
                            goal,
                            history,
                            screenshots_saved,
                            reason="output window image unavailable",
                            iterations=iteration,
                        )
                    cap = {"error": f"capture raised {type(exc).__name__}"}
                if cancelled():
                    return stopped()
                if not isinstance(cap, dict):
                    cap = {"error": "malformed capture result"}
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
                if not check_path(shot_path, sandbox_dir=root).allow:
                    return _final(
                        "error",
                        goal,
                        history,
                        screenshots_saved,
                        reason="capture outside the task root",
                        iterations=iteration,
                    )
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
                if read_foreground and observed_window:
                    try:
                        stable = read_foreground() == observed_window
                    except Exception:
                        stable = False
                    if not stable:
                        return _final(
                            "needs_user_takeover",
                            goal,
                            history,
                            screenshots_saved,
                            reason="foreground changed during capture",
                            iterations=iteration,
                        )
                frame_size = screenshot_dimensions(shot_path)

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
                    step_goal,
                    planner,
                    planning_context(uia_elements, shot_path),
                    screenshots_saved,
                    cancelled,
                    stopped,
                    iteration,
                    shot_path,
                    uia_text=uia_text,
                    uia_elements=uia_elements,
                    steering_notes=steering_notes,
                    guide_only=guide_only,
                )
                if terminal is not None:
                    return terminal
                vision_steps += 1
                redacted_regions += int(getattr(planner, "last_redacted_count", 0) or 0)

            invalid_number = used_fast_path and action.pop("_invalid_control", False) is True
            if workflow and (invalid_number or workflow.conflicting_button(action, uia_elements)):
                if survey:
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason="inspection control changed",
                        iterations=iteration,
                    )
                # The first proposal has not dispatched anything. Ask once
                # more on the same observation, with no stale click in history.
                if cancelled():
                    return stopped()
                issue = (
                    "The control number was invalid. Use an integer from the current list."
                    if invalid_number
                    else "The chosen control would write a different output."
                )
                reminder = (
                    "\n"
                    + issue
                    + " Re-read the current controls. Choose only the action for "
                    + json.dumps(workflow.current_output, ensure_ascii=False)
                    + " or ask for help."
                )
                correction_planner = planner
                if (
                    used_fast_path
                    and not (steering_notes or guide_only)
                    and isinstance(planner, ModelRouterVisionPlanner)
                    and planner.system_prompt == _SYSTEM_PROMPT
                ):
                    correction_planner = replace(planner, reselect_output=True)
                action, terminal = _plan_next_action(
                    workflow.guidance(goal + reminder),
                    correction_planner,
                    history,
                    screenshots_saved,
                    cancelled,
                    stopped,
                    iteration,
                    shot_path,
                    uia_text=uia_text,
                    uia_elements=uia_elements,
                    steering_notes=steering_notes,
                    guide_only=guide_only,
                )
                if terminal is not None:
                    return terminal
                if workflow.conflicting_button(action, uia_elements, correction=True):
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason="control would overwrite or skip a planned output",
                        iterations=iteration + 1,
                        uia_fast_steps=uia_fast_steps,
                        vision_steps=vision_steps,
                        redacted_regions=redacted_regions,
                    )
            kind = action.get("action")
            if kind == "need_vision":
                escalate_vision_once = True
                continue
            if steering_hub is not None and not workflow:
                # New instructions may have arrived during inference. Replan
                # from a fresh view before sending any input for the old goal.
                updated = steering_hub.drain_steering(run_id)
                if updated:
                    steering_notes.extend(updated)
                    if watch:
                        watch.clear()
                    prev_uia_fp = prev_fp = prev_shot_path = None
                    last_roi_center = None
                    unchanged_streak = 0
                    continue
            if watch and watch.repeats(action):
                return repeated_route(iteration)
            intent_caption, target_rect = _emit_action_overlay(
                action,
                phase="active",
                guide_only=guide_only,
                uia_elements=uia_elements,
                client=client,
            )
            if steering_hub is not None:
                steering_hub.update_run(
                    run_id,
                    iteration=iteration + 1,
                    uia_fast_steps=uia_fast_steps,
                    vision_steps=vision_steps,
                    redacted_regions=redacted_regions,
                    last_intent=intent_caption,
                )
            if guide_only:
                clean_action = {k: v for k, v in action.items() if k not in ("_intent", "_rect")}
                history.append(
                    {
                        "action": clean_action,
                        "result": {"guided": True},
                        "result_summary": "guided overlay shown",
                    }
                )
                return _final(
                    "guided",
                    goal,
                    history,
                    screenshots_saved,
                    summary=intent_caption
                    or f"Highlighted target for: {clean_action.get('action')}",
                    iterations=iteration + 1,
                    uia_fast_steps=uia_fast_steps,
                    vision_steps=vision_steps,
                    redacted_regions=redacted_regions,
                    steering_applied=list(steering_notes),
                    guide_target={
                        "action": clean_action,
                        "intent": intent_caption,
                        "rect": target_rect,
                    },
                )

            terminal = terminal_action(action, iteration)
            if terminal is not None:
                return terminal

            if cancelled():
                return stopped()
            clean_action = {k: v for k, v in action.items() if k not in ("_intent", "_rect")}
            if reason := validate_action(clean_action):
                result: dict[str, Any] = {"error": reason}
            elif tables and (
                kind not in ("click", "focus_window", "wait")
                or (kind == "focus_window" and not activation)
            ):
                # Never allow a free-form batch to span multiple dialogs.
                # Only a role-bound activation can select another owner.
                result = {"error": "table command unverified", "uncertain": True}
            elif not used_fast_path and outside_frame(clean_action, frame_size):
                result = {"error": "target outside the observed screen"}
            elif same_unconfirmed_input(clean_action, history):
                # Only read a postcondition. Do not submit twice to check a slow UI.
                guarded = terminal_action({"action": "done"}, iteration)
                if guarded is not None:
                    return {**guarded, "duplicate_prevented": True}
                return stopped()
            elif kind == "batch" and file_turn and file_turn.requested_review:
                # Do not allow several mutations to cross a review point.
                result = {
                    "error": "desktop review requires one action at a time",
                    "uncertain": True,
                }
            elif kind == "batch":
                result, was_cancelled = _execute_batch_action(
                    clean_action,
                    dispatch_fn=dispatch_fn,
                    cancelled_fn=cancelled,
                    wait_fn=wait_interruptibly,
                )
                if was_cancelled:
                    return stopped()
            elif kind == "zoom_click":
                if not shot_path:
                    escalate_vision_once = True
                    continue
                zoom_path = str(shot_dir / f"{run_id}_iter_{iteration:03d}_zoom.png")
                result, terminal_refined = _execute_zoom_click_action(
                    clean_action,
                    goal=step_goal,
                    shot_path=shot_path,
                    zoom_output_path=zoom_path,
                    planner=planner,
                    history=history,
                    dispatch_fn=dispatch_fn,
                )
                if terminal_refined is not None:
                    if cancelled():
                        return stopped()
                    done_res = terminal_action(terminal_refined, iteration)
                    if done_res is not None:
                        return done_res
            elif kind == "wait":
                ms = int(clean_action.get("ms", 0))
                if ms < 0 or ms > 60_000:
                    result = {"error": f"wait ms out of range: {ms}"}
                else:
                    if not wait_interruptibly(ms / 1000):
                        return stopped()
                    result = {"waited_ms": ms}
            else:
                result = dispatch_fn(clean_action)
            _emit_action_overlay(
                action,
                phase="error" if "error" in result else "done",
                guide_only=False,
                uia_elements=uia_elements,
                client=client,
            )
            if navigation_blocked:
                return repeated_route(iteration)
            if result.get("duplicate_prevented"):
                checked = terminal_action({"action": "done"}, iteration)
                if checked:
                    return {**checked, "duplicate_prevented": True}
            last_roi_center = _action_roi_center(clean_action)
            summary = _summarize_action_result(clean_action, result)
            history.append({"action": clean_action, "result": result, "result_summary": summary})
            if watch:
                watch.record(clean_action, result)
            if (
                alternative
                and not destination
                and not ("error" in result or result.get("uncertain") or result.get("focus_lost"))
            ):
                command_dispatched = True
                # Re-read the exact file after one bounded attempt. Do not
                # ask the model to validate its own write or try another save.
                verified = terminal_action({"action": "done"}, iteration)
                if verified is not None:
                    return verified
            if cancelled():
                return stopped()
            if (
                result.get("focus_lost")
                or result.get("uncertain")
                # An alternative file command may already have reached the
                # app when it reported an error. Never try a second route.
                or ((tables or alternative) and "error" in result)
            ):
                return _final(
                    "needs_user_takeover",
                    goal,
                    history,
                    screenshots_saved,
                    reason=summary,
                    iterations=iteration + 1,
                    uia_fast_steps=uia_fast_steps,
                    vision_steps=vision_steps,
                    redacted_regions=redacted_regions,
                    steering_applied=list(steering_notes),
                )
            if (
                file_turn
                and file_turn.import_after
                and tables
                and workflow
                and result.get("native_table_import") is True
                and len(workflow.confirmed) == len(workflow.outputs) - 1
                and len(tables.loaded) == file_turn.import_after
            ):
                # Stop only after the dialog closed, the receiving window
                # acknowledged this exact input and its inventory stabilized.
                # No subsequent model choice, switch or save on this turn.
                loop_status = "paused"
                return review_stop(iteration + 1, file_turn.review_imported(tables.mark))
            if "error" in result and stop_on_error:
                return _final(
                    "error",
                    goal,
                    history,
                    screenshots_saved,
                    reason=f"action failed: {summary}",
                    iterations=iteration + 1,
                    uia_fast_steps=uia_fast_steps,
                    vision_steps=vision_steps,
                    redacted_regions=redacted_regions,
                    steering_applied=list(steering_notes),
                )
            if wait_between_ms > 0 and not wait_interruptibly(wait_between_ms / 1000.0):
                return stopped()

        # The last action can still require a foreground check and file readback.
        # Keep takeover active until that verification has returned.
        if workflow and history and effect_steps(history[-1]["action"]):
            if file_turn and not steering_notes and "error" not in history[-1].get("result", {}):
                previous_count = len(workflow.confirmed)
                try:
                    phase = workflow.advance(wait_interruptibly, cancelled)
                except Exception:
                    phase = "observer_error"
                if phase == "cancelled" or cancelled():
                    return stopped()
                if phase in {"row_evidence_invalid", "row_values_mismatch"}:
                    # The last permitted action has the same evidence contract
                    # as any earlier write. Never fall through to a second read
                    # that could turn a rejected comparison into success.
                    return _final(
                        "needs_user_takeover",
                        goal,
                        history,
                        screenshots_saved,
                        reason=phase,
                        iterations=max_iterations,
                        uia_fast_steps=uia_fast_steps,
                        vision_steps=vision_steps,
                        redacted_regions=redacted_regions,
                    )
                if (
                    phase == "pending"
                    and len(workflow.confirmed) > previous_count
                    and file_turn.boundary(workflow, observed_window)
                ):
                    if len(workflow.confirmed) in file_turn.pauses:
                        return review_stop(max_iterations, True)
                    return _final(
                        "max_iterations",
                        goal,
                        history,
                        screenshots_saved,
                        reason=f"reached max_iterations={max_iterations} after a verified output",
                        iterations=max_iterations,
                        uia_fast_steps=uia_fast_steps,
                        vision_steps=vision_steps,
                        redacted_regions=redacted_regions,
                    )
            final_check = terminal_action({"action": "done"}, max_iterations - 1)
            if final_check is not None:
                return final_check
        return _final(
            "max_iterations",
            goal,
            history,
            screenshots_saved,
            reason=f"reached max_iterations={max_iterations}",
            iterations=max_iterations,
            uia_fast_steps=uia_fast_steps,
            vision_steps=vision_steps,
            redacted_regions=redacted_regions,
            steering_applied=list(steering_notes),
        )
    finally:
        try:
            if guard is not None:
                guard.stop()
        finally:
            if steering_hub is not None:
                steering_hub.unregister_run(run_id, status=loop_status)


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


def _final(
    status: str,
    goal: str,
    history: list[dict[str, Any]],
    screenshots: list[str],
    *,
    summary: str = "",
    reason: str = "",
    iterations: int = 0,
    verification: Outcome | None = None,
    uia_fast_steps: int = 0,
    vision_steps: int = 0,
    redacted_regions: int = 0,
    steering_applied: list[str] | None = None,
    takeover_trigger: str = "",
    guide_target: dict[str, Any] | None = None,
) -> dict[str, Any]:
    evidence = verification or Outcome("none", "not_checked")
    if status == "success" and not evidence.verified:
        status = "unverified"
    payload: dict[str, Any] = {
        "status": status,
        "ok": status in ("success", "guided"),
        "verification": evidence.as_dict(),
        "action_errors": sum("error" in h.get("result", {}) for h in history),
        "unchanged_frames": sum("NO_VISUAL_CHANGE" in h.get("result_summary", "") for h in history),
        "goal": goal,
        "iterations": iterations,
        "summary": summary,
        "reason": reason,
        "actions_taken": [h["action"] for h in history],
        "screenshots": screenshots,
        "uia_fast_steps": uia_fast_steps,
        "vision_steps": vision_steps,
        "redacted_regions": redacted_regions,
    }
    if repeats := sum(bool(h.get("navigation_cycle")) for h in history):
        payload["navigation_cycles"] = repeats
    if steering_applied:
        payload["steering_applied"] = steering_applied
    if takeover_trigger:
        payload["takeover_trigger"] = takeover_trigger
    if guide_target is not None:
        payload["guide_target"] = guide_target
    return payload


# ═══════════════════════════════════════════════════════════
# ═══════════════════════════════════════════════════════════


def make_computer_use_loop_skill(
    planner: VisionPlanner,
    *,
    journal: Any = None,
    default_screenshot_dir: str = ".",
    default_sandbox_dir: str | None = None,
    default_max_iterations: int | None = None,
    default_wait_between_ms: int = 300,
    default_stop_on_error: bool = False,
    cancellation_check: Callable[[], bool] | None = None,
) -> Skill:
    checkpoints = DesktopCheckpoints(planner, cancellation_check)

    def _handler(
        goal: str = "",
        *,
        screenshot_dir: str = default_screenshot_dir,
        sandbox_dir: str | None = default_sandbox_dir,
        max_iterations: int | None = None,
        wait_between_ms: int = default_wait_between_ms,
        stop_on_error: bool = default_stop_on_error,
        expected: dict[str, Any] | None = None,
        resume: str | None = None,
        verification_timeout_ms: int = 1000,
        guide_only: bool = False,
        uia_fast_path: bool | None = None,
        privacy_mask: bool = True,
        **_kw: Any,
    ) -> dict[str, Any]:
        if not isinstance(goal, str) or not goal.strip():
            return {"error": "missing goal"}
        multi = isinstance(expected, dict) and expected.get("kind") == "files"
        if not multi and not guide_only:
            from runtime.execution.misc.desktop_intent import is_desktop_continuation
            from runtime.execution.misc.desktop_request import desktop_request, requests_review

            from .research_intent import host_task

            task = host_task()
            if task is not None:
                text = task.authorization_intent or task.goal
                if (
                    desktop_request(text)
                    or requests_review(text)
                    or wants_survey(text)
                    or is_desktop_continuation(text, explicit=True)
                ):
                    return {"error": "desktop file task requires its full output conditions"}
        if sandbox_dir and screenshot_dir == ".":
            # A host injects the scoped directory. The process working
            # directory is not the selected workspace.
            screenshot_dir = str(Path(sandbox_dir) / ".desktop-frames")
        effective_guide_only = bool(guide_only) or bool(
            re.search(r"(?:^|\s)@guide\b", goal, re.IGNORECASE)
        )
        if resume is not None and (resume != "last" or effective_guide_only or not multi):
            return {"error": "resume requires the same authorized multi-file task"}
        file_turn = (
            DesktopTurn(checkpoints, resume is not None)
            if multi and not effective_guide_only
            else None
        )
        if not (PYAUTOGUI_AVAILABLE or _native_available()):
            return {"error": "desktop input driver unavailable; install the desktop extra"}
        if max_iterations is None:
            max_iterations = (
                default_step_limit(expected, goal)
                if default_max_iterations is None
                else default_max_iterations
            )
        if type(max_iterations) is not int or not 1 <= max_iterations <= 200:
            return {"error": f"max_iterations out of range: {max_iterations}"}
        if type(wait_between_ms) is not int or not 0 <= wait_between_ms <= 60_000:
            return {"error": "invalid wait_between_ms"}
        if default_sandbox_dir is not None:
            if (
                not sandbox_dir
                or not check_path(sandbox_dir, sandbox_dir=default_sandbox_dir).allow
            ):
                return {"error": "cannot override the configured sandbox"}
            sandbox_dir = check_path(sandbox_dir, sandbox_dir=default_sandbox_dir).resolved
        token = current_cancellation_token()

        def cancelled() -> bool:
            return token.is_cancelled or bool(cancellation_check and cancellation_check())

        started = time.monotonic()
        # A tool argument cannot switch off a host protection. Keep last
        # frame metadata local to this run when the host shares the router.
        run_planner = (
            replace(planner, enable_privacy_mask=planner.enable_privacy_mask or bool(privacy_mask))
            if isinstance(planner, ModelRouterVisionPlanner)
            else planner
        )
        result = _run_computer_use_loop(
            goal=goal,
            planner=run_planner,
            screenshot_dir=screenshot_dir,
            sandbox_dir=sandbox_dir,
            max_iterations=max_iterations,
            wait_between_ms=wait_between_ms,
            stop_on_error=stop_on_error,
            cancellation_check=cancelled,
            expected=expected,
            verification_timeout_ms=verification_timeout_ms,
            read_foreground=foreground_identity,
            guide_only=effective_guide_only,
            uia_fast_path=uia_fast_path,
            enable_takeover_guard=True,
            steering_hub=get_steering_hub(),
            file_turn=file_turn,
            save_as=complete_save_as if sys.platform == "win32" else None,
            open_table=complete_table_open if sys.platform == "win32" else None,
        )
        if file_turn:
            file_turn.finish(result)
        result["duration_ms"] = round((time.monotonic() - started) * 1000)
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
            elif (
                result.get("status") != "cancelled"
                and result.get("reason") != "desktop_review_pause"
            ):
                record_failed_loop(result)
        return result

    if default_screenshot_dir == ".":
        # Metadata on the registered handler follows the plugin lifetime.
        _handler._desktop_checkpoints = checkpoints  # type: ignore[attr-defined]
    return Skill(
        name="computer_use_loop",
        input_schema=desktop_loop_schema(),
        description=(
            "Autonomous perception-action loop for desktop automation. "
            'Set expected before execution, e.g. {"kind":"file","path":"report.csv","columns":["id"],'
            '"min_rows":1} relative to the sandbox or screenshot directory, or '
            '{"kind":"uia","text":"Saved"} / {"kind":"window","text":"Report"} for a new '
            f"foreground state. For a long multi-output job use kind=files with 2-{MAX_DESKTOP_FILES} separate path "
            "conditions and optional one-based after dependencies. A text planner orders them and "
            "the controller rechecks all outputs before success. Never replay an uncertain submission."
        ),
        affinity=["desktop", "autonomous", "loop", "dangerous"],
        exclusive_resource="device:desktop",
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
