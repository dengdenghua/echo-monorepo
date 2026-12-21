"""Opt-in model-to-host tests with a short catalog or both full automation plugins.

The user message, schemas and ordinary capability hints are the only model
inputs at selection time. Bound execution to a single authorized task. Other
tools can be selected, but a wrong choice counts as a miss and cannot run.
"""

from __future__ import annotations

import html
import json
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from runtime.core.cerebrum.capability_router import activate_capabilities
from runtime.execution.automation_planning import argument_request, choose_automation_tool
from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import RESEARCH_TOOLS, has_verified_outcome
from runtime.execution.misc.guide_intent import selection_title
from runtime.execution.misc.skill_policy import filter_tool_specs_for_workspace_contract
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.suckers.research_intent import checkpoint_instruction
from runtime.execution.suckers.research_progress import research_progress_scope
from runtime.execution.tool_engine import ToolExecutor
from runtime.execution.tool_spec_builder import _build_tool_spec_entries, build_anthropic_tool_specs
from runtime.platform.models.llm import Message, ModelRequest, ModelRouter, ToolCall, ToolSpec
from runtime.platform.plugins.automation import (
    configure_computer_vision,
    prepare_automation_plugins,
    register_managed_group,
)
from runtime.platform.plugins.plugin_hub import PluginHub
from runtime.platform.process.session import session_scope
from runtime.safety.approval.cancellation import (
    CancellationSource,
    current_cancellation_token,
    scoped_cancellation,
)
from runtime.safety.auth import TrustEngine
from runtime.sensing.gateway._tool_bridge_exec import _execute_tool_call

# Limit the input context on small models. Ordinary non-research choices
# survive the same surface and workspace filters as the interactive gateway.
_CATALOG = RESEARCH_TOOLS | {
    "browser_navigate",
    "browser_get",
    "browser_extract",
    "browser_state",
    "browser_verified_task",
}


@contextmanager
def _automation_registry(
    tmp: Path, router: ModelRouter, model: str, system_provider: str
) -> Iterator[SkillRegistry]:
    registry = SkillRegistry()
    hub = PluginHub(
        plugin_dir=tmp / "plugins",
        bundled_plugin_dir=Path(__file__).resolve().parents[1] / "platform" / "plugins" / "bundled",
        skill_registry=registry,
        activation_root=tmp / "activation",
        data_root=tmp / "data",
    )
    try:
        prepare_automation_plugins(registry, enable_web=True, hub=hub)
        configure_computer_vision(
            registry,
            ModelRouterVisionPlanner(router=router, model=model, system_provider=system_provider),
        )
        for group in ("browser", "computer"):
            register_managed_group(registry, group)
        yield registry
    finally:
        for plugin in ("computer_control", "browser_control"):
            if hub.get_plugin(plugin) is not None:
                hub.stop(plugin)


def _neutral_specs(registry: SkillRegistry) -> list[ToolSpec]:
    """An identical task-independent menu for selection-only and live model evaluation."""
    names = sorted(n for n in registry.all_names() if registry.is_enabled(n))
    if not {
        "browser_research",
        "browser_office_report",
        "browser_verified_task",
        "mouse_click",
    }.issubset(names):
        raise RuntimeError("incomplete_test_catalog")
    return _build_tool_spec_entries(registry, names, group_members=[], slim_code_catalog=False)


def _authorized(
    call: ToolCall,
    url: str,
    folder: str,
    engine: str,
    *,
    resuming: bool = False,
    slides: bool = False,
    review: bool = False,
    compare_url: str = "",
) -> bool:
    """No free-form URL, output path, caller-supplied sandbox or resume token."""
    if call.arguments_error is not None or call.name not in RESEARCH_TOOLS:
        return False
    args = call.input
    if compare_url:
        if args.get("compare_url") != compare_url:
            return False
        args = {k: v for k, v in args.items() if k != "compare_url"}
    if (slides and engine != "wps") or (review and not slides):
        return False
    if args.get("slides", False) is not slides or args.get("review", False) is not review:
        return False
    if engine:
        args = {k: v for k, v in args.items() if k not in ("slides", "review")}
    if resuming:
        if args.get("resume") != "last":
            return False
        args = {k: v for k, v in args.items() if k != "resume"}
    goal = args.get("goal")
    if not isinstance(goal, str) or not 0 < len(goal.strip()) <= 1500 or args.get("url") != url:
        return False
    if engine:
        return bool(
            call.name == "browser_office_report"
            and set(args) == {"goal", "url", "engine", "folder"}
            and args["engine"] == engine
            and args["folder"] == folder
        )
    return call.name == "browser_research" and set(args) == {"goal", "url"}


def _turn(
    planner: ResearchPlanner,
    registry: SkillRegistry,
    tmp: Path,
    prompt: str,
    url: str,
    engine: str,
    folder: str,
    audit: dict[str, Any],
    *,
    previous: str = "",
    expect_cancel: bool = False,
    full_catalog: bool = False,
    model_catalog: bool = False,
    slides: bool = False,
    review: bool = False,
    compare_url: str = "",
) -> dict[str, Any]:
    history = (
        [
            Message(role="user", content=previous),
            Message(role="assistant", content="操作已中断，已有核验记录，尚未交付。"),
        ]
        if previous
        else []
    )
    context = {
        "conversation_messages": [{"role": item.role, "content": item.content} for item in history]
    }
    audit["selection_calls"] = 1
    if model_catalog:
        specs = _neutral_specs(registry)
        audit["catalog"] = [s.name for s in specs]
        start = time.perf_counter()
        choice = choose_automation_tool(
            planner.router,
            planner.model,
            specs,
            f"{previous}\n{prompt}" if previous else prompt,
            system_provider=planner.system_provider,
            cancelled=lambda: current_cancellation_token().is_cancelled,
            review_read=True,
        )
        audit.update(
            selection_calls=choice.model_calls,
            initial_choice=choice.reviewed_step or choice.name,
            model_choice=choice.name,
            selection_ms=round((time.perf_counter() - start) * 1000),
            input_tokens=choice.input_tokens,
            output_tokens=choice.output_tokens,
        )
        audit["decision_ms"] = audit["selection_ms"]
        request = argument_request(
            planner.model,
            specs,
            choice,
            prompt,
            system_provider=planner.system_provider,
            previous=previous,
        )
        audit["selection_calls"] += 1
    else:
        specs = build_anthropic_tool_specs(
            registry,
            goal=prompt,
            user_context=context,
            tool_ceiling=None if full_catalog else _CATALOG,
        )
        specs, _ = filter_tool_specs_for_workspace_contract(specs, prompt)
        audit["catalog"] = [s.name for s in specs]
        activation = activate_capabilities(prompt, registry=registry, user_context=context)
        request = ModelRequest(
            model=planner.model,
            system_provider=planner.system_provider,
            temperature=0.0,
            max_tokens=384,
            messages=[
                Message(role="system", content=activation.render_prompt()),
                *history,
                Message(role="user", content=prompt),
            ],
            tools=specs,
        )
        start = time.perf_counter()
    response = planner.router.call(request)
    audit.update(
        selection_ms=round((time.perf_counter() - start) * 1000),
        input_tokens=audit.get("input_tokens", 0) + response.input_tokens,
        output_tokens=audit.get("output_tokens", 0) + response.output_tokens,
        calls=len(response.tool_calls),
    )
    if len(response.tool_calls) != 1:
        raise ValueError("single_native_call_required")
    call = response.tool_calls[0]
    if call.name not in audit["catalog"]:
        raise ValueError("unknown_tool")
    audit["selected"] = call.name
    if model_catalog and call.name != audit["model_choice"]:
        raise ValueError("changed_model_selection")
    if not _authorized(
        call,
        url,
        folder,
        engine,
        resuming=bool(previous),
        slides=slides,
        review=review,
        compare_url=compare_url,
    ):
        raise ValueError("selection_or_scope_mismatch")
    audit["in_scope"] = True
    audit["verbatim_collection_text"] = call.input["goal"].strip() in (previous or prompt)
    if previous:
        original = next(s for s in specs if s.name == call.name)
        fixed = original.input_schema["properties"]["goal"].get("enum")
        if fixed and len(fixed) == 1:
            value = call.input["goal"]
            audit["exact_resume_goal"] = value == fixed[0]
            audit["same_resume_instruction"] = checkpoint_instruction(
                value
            ) == checkpoint_instruction(fixed[0])
        audit["requested_last"] = True
    # Isolated execution fixture. No service, profile or user trust settings are changed.
    stack = SimpleNamespace(
        executor=ToolExecutor(
            registry=registry,
            immunity=TrustEngine(trusted_sources=[registry.get(call.name).trusted_source]),
            effect_store_path=tmp / "effects.sqlite3",
        )
    )
    rendered, failed = _execute_tool_call(stack, call)
    if failed or not has_verified_outcome(call.name, rendered):
        # Preserve bounded product stop codes, never provider diagnostics.
        from runtime.execution.misc.computer_evidence import automation_receipt

        partial = automation_receipt(rendered)
        code = partial.get("reason")
        if (
            isinstance(code, str)
            and len(code) < 64
            and code.isascii()
            and code.replace("_", "").isalpha()
        ):
            audit["stop_code"] = code
        if type(partial.get("model_calls")) is int:
            audit["tool_model_calls"] = partial["model_calls"]
        if expect_cancel and failed and partial.get("status") == "cancelled":
            return partial
        raise ValueError("native_execution_unverified")
    answer: dict[str, Any] = json.loads(rendered)
    audit["verified_gateway_receipt"] = True
    return answer


def _staged_hashes(
    root: Path, *, final: bool, slides: bool, review: bool = False, prefix: int = 0
) -> dict[str, str]:
    """Observe the real unpublished bytes in the evaluation's empty workspace."""
    import hashlib
    import os

    from runtime.execution.suckers.research_delivery import DECK, SHEET, STANDARD

    dirs = list(root.glob(".echo-office-*/report"))
    if len(dirs) != 1:
        return {}
    stage = dirs[0]
    # A CLI output directory may contain "..". Normalize it lexically;
    # never accept a junction/symlink leading to a different physical path.
    if stage.resolve(strict=True) != Path(os.path.abspath(stage)):
        return {}
    names = set(STANDARD if final else (SHEET,))
    if final and slides:
        names.add(DECK)
    if final and review:
        names.add("review.md")
    if prefix:
        if not (final and slides and review) or type(prefix) is not int or prefix not in (2, 3, 4):
            return {}
        # A verified PDF and its source document are inseparable.
        names = {SHEET, DECK} if prefix == 2 else set(STANDARD)
        if prefix == 4:
            names.add(DECK)
    if {p.name for p in stage.iterdir()} != names:
        return {}
    proofs = {}
    for name in sorted(names):
        path = stage / name
        if (
            not path.is_file()
            or path.is_symlink()
            or not 128 < path.stat().st_size <= 16 * 1024 * 1024
        ):
            return {}
        with path.open("rb") as stream:
            proofs[name] = hashlib.file_digest(stream, "sha256").hexdigest()
    return proofs


def _milestone(slides: bool, review: bool) -> str:
    if review:
        return "verify_five_files"
    return "verify_four_files" if slides else "verify_three_files"


_EDITOR_EVENTS = ["start_editor_review", "editor_preview_checked"]


def _verified_handoff(
    answer: dict[str, Any],
    audit: dict[str, Any],
    slides: bool,
    *,
    first: list[dict[str, Any]],
    before_publish: bool,
    hashes: dict[str, str],
    review: bool = False,
    second_stop: dict[str, Any] | None = None,
    app_stops: tuple[dict[str, Any], ...] = (),
) -> bool:
    """Require byte identity, full reverification and no repeated Office app."""
    details = answer.get("verification", {}).get("details", {})
    published = details.get("files", {})
    count = 3 + int(slides) + int(review)
    saved = count if before_publish else 1
    if (
        len(hashes) != saved
        or len(published) != count
        or any(published.get(name) != digest for name, digest in hashes.items())
    ):
        return False
    writer = ["start_writer", "export_pdf"]
    presentation = ["start_slides", "save_slides"]
    apps = writer
    if slides:
        order = details.get("delivery", {}).get("apps")
        if order == ["sheet", "writer", "slides"]:
            apps = writer + presentation
        elif order == ["sheet", "slides", "writer"]:
            apps = presentation + writer
        else:
            return False
    if review:
        apps = apps + _EDITOR_EVENTS
    active = set(
        writer
        + presentation
        + _EDITOR_EVENTS
        + ["start_spreadsheet", "read_back_rows", "restore_office"]
    )
    initial = ["start_spreadsheet", "read_back_rows"] + (apps if before_publish else [])
    if [s["action"] for s in first if s["action"] in active] != initial:
        return False
    final = _milestone(slides, review)
    actions = active | {
        "checkpoint_rechecked",
        "collect",
        "plan_delivery",
        "verify_three_files",
        "verify_four_files",
        "verify_five_files",
    }
    if app_stops:
        if not slides or not review or before_publish or not second_stop or len(app_stops) != 2:
            return False
        actions.add("office_stage_verified")
    plan = answer.get("plan") or {}
    paired = plan.get("table_mode") == "comparison"
    searched = plan.get("table_mode") == "search"
    checks = len(plan["topics"]) if searched else 2 if paired else 1
    if searched and not 1 <= checks <= 3:
        return False
    profiles: list[int] = []
    if plan.get("profiles"):
        n = plan.get("per_topic")
        if not paired or type(n) is not int or not 1 <= n <= 8:
            return False
        profiles = list(range(1, n + 1))
        if [s.get("checked") for s in first if s["action"] == "verify_profile"] != profiles:
            return False

    detail_checks: list[int] = []
    if plan.get("detail_fields"):
        n = plan.get("per_topic")
        if (
            type(n) is not int
            or not 1 <= n <= 6
            or plan.get("table_mode") not in ("column", "catalog")
        ):
            return False
        detail_checks = list(range(1, n + 1))
        if [s.get("checked") for s in first if s["action"] == "verify_detail"] != detail_checks:
            return False

    if plan.get("table_mode") == "catalog":
        pages = plan.get("pages")
        if (
            not detail_checks
            or type(pages) is not int
            or not 1 <= pages <= 3
            or answer.get("revalidated_pages") != pages + len(detail_checks)
            or [s.get("page") for s in first if s["action"] == "follow_next_page"]
            != list(range(2, pages + 1))
            or [(s.get("pages"), s.get("records")) for s in first if s["action"] == "collect"]
            != [(pages, len(detail_checks))]
        ):
            return False

    number_pages = [s.get("page") for s in first if s["action"] == "check_number_page"]
    if plan.get("guide_numbers") and (
        not 1 <= len(number_pages) <= 8
        or number_pages != list(range(1, len(number_pages) + 1))
        or answer.get("revalidated_pages") != len(number_pages)
    ):
        return False

    def checked_sources(trace: list[dict[str, Any]]) -> bool:
        if plan.get("guide_numbers"):
            return [
                s.get("page") for s in trace if s["action"] == "check_number_page"
            ] == number_pages and [
                s.get("pages") for s in trace if s["action"] == "verify_numbers"
            ] == [len(number_pages)]
        return not searched or [
            s.get("page") for s in trace if s["action"] == "read_search"
        ] == list(range(1, checks + 1))

    def restored(turn: dict[str, Any], files: int, *, leg: int = 0, target: int = 0) -> bool:
        trace = turn["milestones"]
        if not checked_sources(trace):
            return False
        if (
            profiles
            and [s.get("checked") for s in trace if s["action"] == "recheck_profile"] != profiles
        ):
            return False
        if (
            detail_checks
            and [s.get("checked") for s in trace if s["action"] == "recheck_detail"]
            != detail_checks
        ):
            return False
        if plan.get("table_mode") == "catalog":
            ordered = [
                s["action"]
                for s in trace
                if s["action"] in ("checkpoint_rechecked", "recheck_detail", "restore_office")
            ]
            if (
                ordered
                != [
                    "checkpoint_rechecked",
                    *(["recheck_detail"] * len(detail_checks)),
                    "restore_office",
                ]
                or [s.get("pages") for s in trace if s["action"] == "checkpoint_rechecked"]
                != [plan["pages"]]
                or any(
                    s.get("records") != len(detail_checks)
                    for s in trace
                    if s["action"] == "recheck_detail"
                )
            ):
                return False
        work = apps if files == 1 else []
        if leg:
            # Each COM app and the editor must start and finish in its
            # own turn. Repeating an earlier app also invalidates the run.
            work = apps[(leg - 1) * 2 : leg * 2]
        finish = "office_stage_verified" if target else final
        steps = ["checkpoint_rechecked"] * checks + ["restore_office", *work, finish]
        observed = [s for s in trace if s["action"] in actions]
        if [s["action"] for s in observed] != steps:
            return False
        if plan.get("guide_numbers") and observed[0].get("pages") != len(number_pages):
            return False
        if paired and any(s.get("pages") != 1 for s in observed[:checks]):
            return False
        if searched and any(s.get("pages") != plan["pages"] for s in observed[:checks]):
            return False
        return (
            observed[checks].get("files") == files
            and observed[checks].get("rows")
            == sum(s["records"] for s in first if s["action"] == "collect")
            and observed[-1].get("files") == (target or count)
        )

    if not checked_sources(first):
        return False
    if app_stops:
        from runtime.execution.suckers.research_delivery import DECK, SHEET, STANDARD

        first_set = {SHEET, DECK} if apps[0] == "start_slides" else set(STANDARD)
        if set(hashes) != {SHEET} or set(published) != {*STANDARD, DECK, "review.md"}:
            return False
        for leg, (pause, names) in enumerate(
            zip(app_stops, (first_set, {*STANDARD, DECK}), strict=True), 1
        ):
            turn = pause["first_turn"]
            proof = pause["staged_sha256"]
            if (
                pause["stage"] != "office_stage_verified"
                or not pause["no_partial_publish"]
                or not turn.get("requested_last")
                or pause["revalidated_pages"] != answer.get("revalidated_pages")
                or set(proof) != names
                or any(published.get(k) != v for k, v in proof.items())
                or not restored(turn, saved, leg=leg, target=len(names))
            ):
                return False
            saved = len(names)
    if second_stop is not None:
        # Check the final working turn and require a publication-only
        # resume. Every saved byte must survive, including the workbook.
        mid = second_stop["first_turn"]
        if (
            before_publish
            or second_stop["staged_sha256"] != published
            or not second_stop["no_partial_publish"]
            or not mid.get("requested_last")
            or not restored(mid, saved, leg=3 if app_stops else 0)
            or second_stop["revalidated_pages"] != answer.get("revalidated_pages")
        ):
            return False
        saved = count
    return restored(audit, saved)


def _cancelled_handoff(
    steps: list[dict[str, Any]], *, before_publish: bool, slides: bool, review: bool = False
) -> bool:
    """Require a real readback, and for late cancellation every application and file."""
    reads = [s for s in steps if s["action"] == "read_back_rows"]
    total = sum(s["records"] for s in steps if s["action"] == "collect")
    if len(reads) != 1 or not total or reads[0].get("rows") != total:
        return False
    if not before_publish:
        return steps[-1] is reads[0]
    writer = ["start_writer", "export_pdf"]
    deck = ["start_slides", "save_slides"] if slides else []
    ending = (_EDITOR_EVENTS if review else []) + [_milestone(slides, review)]
    tail = [
        s["action"]
        for s in steps[steps.index(reads[0]) + 1 :]
        if s["action"] != "office_stage_verified"
    ]
    return steps[-1].get("files") == 3 + int(slides) + int(review) and tail in (
        writer + deck + ending,
        deck + writer + ending,
    )


def unscoped_pair_goal(goal: str, choices: tuple[str, str]) -> str:
    """Remove just the two operator-supplied sections, never the purpose."""
    from dataclasses import replace

    from runtime.execution.misc.paired_shortlist import paired_preference

    from ._research_grade import SITE_MENU_TASKS

    task = paired_preference(goal)
    if (
        task
        and task.preference.site
        and not any(task.sections)
        and any(c.goal == goal and c.pair_sections == choices for c in SITE_MENU_TASKS)
    ):
        return goal
    if not task or not isinstance(choices, tuple) or task.sections != choices or not all(choices):
        raise ValueError("expected two explicit section titles in source order")
    a, b = choices
    for phrase in (
        f'use "{a}" on the first and "{b}" on the second. ',
        f"第一站只看“{a}”，第二站只看“{b}”，",
    ):
        plain = goal.replace(phrase, "", 1)
        if plain != goal and paired_preference(plain) == replace(task, sections=("", "")):
            return plain
    raise ValueError("could not remove the supplied sections without changing the task")


def execute_turn(
    planner: ResearchPlanner,
    *,
    root: Path,
    url: str,
    goal: str,
    compare_url: str = "",
    engine: str = "",
    folder: str = "",
    cancel: CancellationSource | None = None,
    full_catalog: bool = False,
    model_catalog: bool = False,
    chat: bool = False,
    realtime: bool = False,
    websocket: bool = False,
    interrupt_after_sheet: bool = False,
    interrupt_before_publish: bool = False,
    interrupt_each_app: bool = False,
    slides: bool = False,
    review: bool = False,
    confirm_data: bool = False,
    confirmation_width: int = 0,
    restart: str = "",
    reviewed_task: str | None = None,
    clarify_entry: str = "",
    clarify_section: str = "",
    clarify_pair: tuple[str, str] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Run a real provider through bundled plugins in a temporary test workspace."""
    chat = chat or realtime or websocket
    if sum((model_catalog, full_catalog, chat)) > 1:
        raise ValueError("choose one catalog")
    if slides and engine != "wps":
        raise ValueError("slides require a WPS report")
    if review and not slides:
        raise ValueError("editor preview requires slides")
    if clarify_pair is not None:
        if (
            not websocket
            or not compare_url
            or clarify_entry
            or clarify_section
            or reviewed_task
            or (cancel is not None and not (interrupt_after_sheet or interrupt_before_publish))
        ):
            raise ValueError("expected an operator reply on each of two WebSocket sources")
        goal = unscoped_pair_goal(goal, clarify_pair)
    if clarify_section:
        from ._research_grade import unscoped_section

        question = unscoped_section(goal, clarify_section)
        if (
            not websocket
            or (cancel is not None and not (interrupt_after_sheet or interrupt_before_publish))
            or clarify_entry
            or not question
            or compare_url
            or reviewed_task
        ):
            raise ValueError("expected a single unambiguous section challenge")
        goal = question
    if clarify_entry and (
        not websocket or cancel is not None or not selection_title(clarify_entry)
    ):
        raise ValueError("clarification needs an explicit short title and WebSocket client")
    if interrupt_each_app:
        if not (websocket and engine == "wps" and review and slides):
            raise ValueError("per-app recovery needs the WPS and editor WebSocket workflow")
        interrupt_after_sheet = interrupt_before_publish = True
    intermediate = restart in {"office", "component", "pair"}
    twice = interrupt_after_sheet and interrupt_before_publish
    if twice and not websocket:
        raise ValueError("two handoff interruptions require a WebSocket client")
    late = interrupt_before_publish and not interrupt_after_sheet
    handoff = interrupt_after_sheet or interrupt_before_publish
    if handoff and (cancel is None or not engine):
        raise ValueError("handoff interruption needs an office task and cancellation source")
    prompt = f"{url} {compare_url} {goal}" if compare_url else f"{url} {goal}"
    if engine:
        suite = "WPS" if engine == "wps" else "Microsoft Office"
        delivery = "表格、简报、PDF 和 PPTX 演示文稿" if slides else "表格、简报和 PDF"
        prompt += f" 用 {suite} 生成{delivery}，放进新建的 {folder} 文件夹。"
        if review:
            prompt += "生成 Markdown 核对清单，并用 VS Code 预览核对。"
    if confirmation_width and (
        not confirm_data or restart or not 360 <= confirmation_width <= 1920
    ):
        raise ValueError("use a dedicated data review for the confirmation button")
    if confirm_data:
        from runtime.execution.misc.report_review_intent import REVIEW_ZH

        if not (websocket and engine and review and not clarify_entry):
            raise ValueError("data review needs a five-file WebSocket report")
        prompt += REVIEW_ZH
    if restart:
        from runtime.execution.misc.report_review_intent import RECOVERY_ZH

        if (
            not confirm_data
            or restart not in {"pause", "office", "component", "pair", "editor", "reopen"}
            or (restart in {"office", "component", "pair", "editor"}) != interrupt_before_publish
            or interrupt_each_app
            or (restart == "pause") != interrupt_after_sheet
            or (restart == "reopen" and cancel is not None)
        ):
            raise ValueError("choose one authenticated recovery phase")
        prompt += RECOVERY_ZH
    if reviewed_task is not None:
        # Only an exact transcription of the fixed trial is eligible. The
        # workspace UI wraps the requested destination in corner brackets.
        expected_review = (
            prompt.replace(f"放进新建的 {folder} 文件夹。", f"放进新建的「{folder}」文件夹。")
            if engine
            else prompt
        )
        if not websocket or not reviewed_task or reviewed_task not in (prompt, expected_review):
            raise ValueError("the reviewed task differs from the chosen challenge")
        prompt = reviewed_task
    audit: dict[str, Any] = {"prompt": prompt, "in_scope": False, "verified_gateway_receipt": False}
    with tempfile.TemporaryDirectory(prefix="echo-host-") as directory:
        tmp = Path(directory)
        try:
            with _automation_registry(
                tmp, planner.router, planner.model, planner.system_provider
            ) as registry:
                history: list[dict[str, str]] = []
                if realtime or websocket:
                    from ._computer_chat import register_builtins

                    register_builtins(registry, tmp)

                publication_root = root
                if websocket and engine:
                    from ._computer_socket import final_directory

                    publication_root = final_directory(root, folder)
                staged: dict[str, str] = {}
                messages: list[str] = []
                collect_review = not (clarify_section or clarify_pair)
                choice_turns: list[dict[str, Any]] = []

                def issue(
                    text: str, *, previous: str = "", stop: CancellationSource | None = None
                ) -> dict[str, Any]:
                    stop_on = _milestone(slides, review) if late else "read_back_rows"
                    if intermediate:
                        stop_on = "office_stage_verified"
                    milestones: list[dict[str, Any]] = []
                    audit["milestones"] = milestones

                    def record(action: str, at_ms: int, counters: dict[str, int]) -> None:
                        milestones.append({"action": action, "at_ms": at_ms, **counters})
                        if (
                            handoff
                            and stop is not None
                            and action == stop_on
                            and (restart not in {"office", "pair"} or counters.get("files") == 4)
                            and (restart != "component" or counters.get("files") in (2, 3))
                        ):
                            try:
                                staged.update(
                                    _staged_hashes(
                                        publication_root,
                                        final=late,
                                        slides=slides,
                                        review=review,
                                        prefix=counters.get("files", 0) if intermediate else 0,
                                    )
                                )
                            except OSError:
                                staged.clear()
                            # The same token and next gate used by real user stops.
                            # No mock Office files, application calls or model replies.
                            stop.cancel(reason="trial handoff interruption")

                    if websocket:
                        from ._computer_chat import chat_turn

                        # The server builds the task and resolves identity and
                        # workspace. The client sends only the new user text.
                        with research_progress_scope(record):
                            return chat_turn(
                                planner,
                                registry,
                                tmp,
                                text,
                                url,
                                engine,
                                folder,
                                audit,
                                realtime=False,
                                websocket=True,
                                compare_url=compare_url,
                                cancel=stop,
                                history=[],
                                choice_turns=choice_turns,
                                review_text=messages
                                if confirm_data and collect_review and len(messages) < 2
                                else None,
                                previous=previous,
                                expect_cancel=stop is not None,
                                root=root.resolve(),
                                slides=slides,
                                review=review,
                            )
                    boundary = create_host_execution_boundary(
                        task_id=f"public-listing-{uuid4().hex}",
                        thread_id="native",
                        goal=text,
                        timeout_s=300,
                        actor_id="research-trial",
                        tenant_id="local-evaluation",
                        metadata={"_artifact_output_root": str(root.resolve())},
                    )
                    with (
                        execution_request_scope(boundary.request),
                        session_scope(boundary.session),
                        research_progress_scope(record),
                    ):
                        if chat:
                            from ._computer_chat import chat_turn

                            return chat_turn(
                                planner,
                                registry,
                                tmp,
                                text,
                                url,
                                engine,
                                folder,
                                audit,
                                realtime=realtime,
                                websocket=False,
                                compare_url=compare_url,
                                cancel=None,
                                history=history,
                                previous=previous,
                                expect_cancel=cancel is not None and not previous,
                                root=root,
                                slides=slides,
                                review=review,
                            )
                        return _turn(
                            planner,
                            registry,
                            tmp,
                            text,
                            url,
                            engine,
                            folder,
                            audit,
                            previous=previous,
                            expect_cancel=cancel is not None and not previous,
                            full_catalog=full_catalog,
                            model_catalog=model_catalog,
                            compare_url=compare_url,
                            slides=slides,
                            review=review,
                        )

                with (
                    scoped_cancellation(cancel.token)
                    if cancel is not None and not websocket
                    else nullcontext()
                ):
                    answer = issue(
                        prompt,
                        stop=None if confirm_data or clarify_section or clarify_pair else cancel,
                    )
                # An expanded column name is not an executable reply. Verify
                # the offline input box without submitting or scoring a retry.
                if (
                    websocket
                    and not engine
                    and not compare_url
                    and answer.get("heading_edit_sha256")
                    and audit.get("stop_verified")
                    and audit.get("verified_user_item")
                    and audit.get("calls") == 1
                    and audit.get("in_scope")
                ):
                    from ._computer_browser_client import active_browser

                    if client := active_browser():
                        from runtime.execution.misc.heading_hint import checked_hint
                        from runtime.execution.suckers.research_rows import QUOTED

                        from ._computer_composer import review_heading_draft

                        hint = checked_hint(answer)
                        spans = list(QUOTED.finditer(goal))
                        if (
                            not hint
                            or [m[1] for m in spans] != hint[0]
                            or prompt != f"{url} {goal}"
                            or len(choice_turns) != 1
                        ):
                            raise ValueError("heading_edit_unavailable")
                        corrected = goal
                        for span, label in reversed(list(zip(spans, hint[1], strict=True))):
                            corrected = (
                                corrected[: span.start(1)] + label + corrected[span.end(1) :]
                            )
                        audit["heading_edit"] = review_heading_draft(
                            client, choice_turns.pop(), f"{url} {corrected}", root / "menus"
                        )
                clarification: dict[str, Any] = {}
                responses = (
                    list(zip("AB", clarify_pair, strict=True))
                    if clarify_pair
                    else [("", clarify_section or clarify_entry)]
                    if clarify_entry or clarify_section
                    else []
                )
                prior_turns: list[dict[str, Any]] = []
                for step, (source, choice) in enumerate(responses, 1):
                    # A fixed operator reply, supplied before execution, must
                    # match the choices shown in this turn on this source.
                    section = bool(source or clarify_section)
                    final_reply = step == len(responses)
                    labels = answer.get("table_choices" if section else "reading_choices", [])
                    clean = not engine or (
                        not (publication_root / folder).exists()
                        and not any(publication_root.glob(".echo-office-*"))
                    )
                    if not (
                        clean
                        and audit.get("stop_verified")
                        and audit.get("verified_user_item")
                        and audit.get("calls") == 1
                        and audit.get("in_scope")
                        and answer.get("ok") is False
                        and (
                            answer.get("reason")
                            in (
                                "ambiguous_table_target",
                                "shortlist_criterion_unclear",
                                "table_rows_incomplete",
                            )
                            if section
                            else answer.get("reason") == "reading_topic_ambiguous"
                        )
                        and answer.get(
                            "table_reply_available" if section else "reading_reply_available"
                        )
                        is True
                        and answer.get("table_source", "") == source
                        and audit.get("table_source", "") == source
                        and isinstance(labels, list)
                        and labels.count(choice) == 1
                        and (
                            step == 1
                            or (
                                audit.get("requested_last")
                                and sum(
                                    e.get("action") == "confirm_table_section"
                                    for e in answer.get("events", ())
                                )
                                == step - 1
                            )
                        )
                    ):
                        raise ValueError("expected_choice_not_available")
                    from ._computer_browser_client import active_browser

                    prior_turns.append(audit)
                    previous_selections = audit["selection_calls"]
                    reply = (
                        f"继续调研，选表 {source}「{choice}」"
                        if source
                        else f"继续调研，选表「{choice}」"
                        if section
                        else f"继续调研，选 {choice}"
                    )
                    if client := active_browser():
                        from ._computer_composer import click_research_choice

                        if len(choice_turns) != 1:
                            raise ValueError("expected_choice_not_available")
                        reply, click = click_research_choice(
                            client,
                            choice_turns.pop(),
                            choice,
                            source,
                            section,
                            root / "menus" if not restart or restart == "reopen" else None,
                        )
                        audit["choice_click"] = click
                        if click["count"] != len(labels):
                            raise ValueError("expected_choice_not_available")
                    audit = {"prompt": reply, "in_scope": False, "verified_gateway_receipt": False}
                    collect_review = final_reply
                    try:
                        answer = issue(
                            reply,
                            previous=prompt,
                            stop=None if confirm_data or not final_reply else cancel,
                        )
                    finally:
                        audit["selection_calls"] = (
                            audit.get("selection_calls", 0) + previous_selections
                        )
                    if not final_reply:
                        continue
                    prior_tools = sum(t.get("tool_model_calls", 0) for t in prior_turns)
                    original = prior_turns[0]
                    clarification = {
                        "first_turn": original,
                        "no_partial_publish": True,
                        "first_turn_model_calls": original.get("tool_model_calls", 0)
                        + original["selection_calls"],
                        "prior_tool_calls": prior_tools,
                        **({"second_turn": prior_turns[1]} if step == 2 else {}),
                    }
                    expected_event = "confirm_table_section" if section else "confirm_reading_entry"
                    # A selected table may still require a user-confirmed
                    # preview and two verified stops before any publication.
                    clarification["choice_verified"] = bool(
                        audit.get("in_scope")
                        and audit.get("verified_user_item")
                        and audit.get("requested_last")
                        and audit.get("calls") == 1
                        and sum(e.get("action") == expected_event for e in answer.get("events", ()))
                        == step
                        and (
                            (confirm_data and answer.get("reason") == "report_review_pause")
                            or (
                                cancel is not None
                                and not confirm_data
                                and answer.get("status") == "cancelled"
                            )
                            or (
                                audit.get("verified_gateway_receipt") and audit.get("final_checked")
                            )
                        )
                    )
                preview: dict[str, Any] = {}
                if confirm_data:
                    from runtime.execution.misc.computer_evidence import stop_message

                    def clean_workspace() -> bool:
                        return not (publication_root / folder).exists() and not any(
                            publication_root.glob(".echo-office-*")
                        )

                    original = audit
                    events = answer.get("events", [])
                    binds = [
                        i for i, e in enumerate(events) if e.get("action") == "bind_preference"
                    ]
                    preview = {
                        "preference": (
                            {
                                "records": events[binds[0]].get("records"),
                                "first": binds[0] == 0,
                                "before_visit": not any(
                                    e.get("action")
                                    in ("visit", "choose_shortlist_measure", "collect")
                                    for e in events[: binds[0]]
                                ),
                            }
                            if len(binds) == 1
                            else {}
                        ),
                        "preview": original,
                        "passed": False,
                        "no_staged_files": clean_workspace(),
                    }
                    if not (
                        original.get("message_checked")
                        and original.get("verified_user_item")
                        and original["in_scope"]
                        and original["calls"] == 1
                        and answer.get("reason") == "report_review_pause"
                        and answer.get("resume")
                        and answer.get("status") == "needs_user_takeover"
                        and not answer.get("ok")
                        and preview["no_staged_files"]
                        and len(messages) == 1
                        and all(
                            s in html.unescape(messages[0])
                            for s in ("尚未生成文件", "确认生成文件", folder, "VS Code")
                        )
                        and not any(
                            s in html.unescape(messages[0])
                            for s in ("brief.pdf", "data.xlsx", "review.md")
                        )
                        and not any(
                            s["action"] == "start_spreadsheet" for s in original["milestones"]
                        )
                    ):
                        raise ValueError("missing_data_review")
                    if restart and clarify_section:
                        # Compare the exact reviewed grid across workers. The approval
                        # code and the checkpoint handle belong to this turn only.
                        import hashlib

                        from runtime.execution.misc.report_review_intent import preview_code

                        body, marker, tag = messages[0].rpartition(" 核对码 ")
                        code = preview_code(answer["resume"], body)
                        grid = [
                            line
                            for line in body.splitlines()
                            if line.startswith("|") and line.endswith("|")
                        ]
                        if (
                            not marker
                            or not code
                            or tag != f"`{code}`"
                            or len(grid) < 3
                            or f"「{clarify_section}」" not in body
                        ):
                            raise ValueError("missing_data_review")
                        preview["grid_sha256"] = hashlib.sha256(
                            "\n".join(grid).encode()
                        ).hexdigest()
                    approval = "确认生成文件"
                    if confirmation_width:
                        from runtime.execution.misc.report_review_intent import preview_code

                        from ._computer_browser_client import active_browser
                        from ._computer_composer import click_research_choice

                        if len(choice_turns) != 1 or not active_browser():
                            raise ValueError("missing_confirmation_button")
                        approval, click = click_research_choice(
                            active_browser(),
                            choice_turns.pop(),
                            approval,
                            "review",
                            False,
                            root / "menus",
                            width=confirmation_width,
                        )
                        body, marker, tag = messages[0].rpartition(" 核对码 ")
                        code = preview_code(answer["resume"], body)
                        if not (
                            marker
                            and code
                            and tag == f"`{code}`"
                            and approval == "确认生成文件 #" + code
                            and click["count"] == 1
                            and click["synthetic_ignored"]
                            and clean_workspace()
                        ):
                            raise ValueError("missing_confirmation_button")
                        preview["button"] = click
                    else:
                        audit = {
                            "prompt": "继续",
                            "in_scope": False,
                            "verified_gateway_receipt": False,
                        }
                        denied = issue("继续", previous=prompt)
                        preview["without_confirmation"] = audit
                        if not (
                            denied.get("reason") == "report_confirmation_required"
                            and denied.get("status") == "needs_user_takeover"
                            and audit.get("requested_last")
                            and audit["in_scope"]
                            and audit["calls"] == 1
                            and audit.get("message_checked")
                            and audit.get("verified_user_item")
                            and not audit["milestones"]
                            and clean_workspace()
                            and not denied["model_calls"]
                            and len(messages) == 2
                            and messages[1]
                            == stop_message(
                                "needs_user_takeover", "report_confirmation_required", chinese=True
                            )
                        ):
                            raise ValueError("missing_data_confirmation_stop")
                    audit = {
                        "prompt": approval,
                        "in_scope": False,
                        "verified_gateway_receipt": False,
                    }
                    from_review = answer["model_calls"]
                    answer = issue(approval, previous=prompt, stop=cancel)
                    preview["confirmation_rechecks"] = sum(
                        e["action"] in ("revalidate_checkpoint", "recheck_detail")
                        for e in answer.get("events", [])
                    )
                    # Count all turns even if source revalidation prevents the
                    # first write. The preview may not be reported as a pass.
                    audit["selection_calls"] = sum(
                        t.get("selection_calls", 0)
                        for t in (original, preview.get("without_confirmation", {}), audit)
                    )
                    answer["model_calls"] = (
                        answer.get("model_calls", audit.get("tool_model_calls", 0)) + from_review
                    )
                    audit["tool_model_calls"] = answer["model_calls"]
                    if not (
                        audit.get("requested_last")
                        and audit["in_scope"]
                        and audit["calls"] == 1
                        and preview["confirmation_rechecks"]
                        and any(
                            s["action"]
                            == (
                                "restore_office"
                                if restart in {"component", "pair", "editor", "reopen"}
                                else "start_spreadsheet"
                            )
                            for s in audit["milestones"]
                        )
                    ):
                        audit["data_review"] = preview
                        # Keep the position of a refused recheck. Counts and
                        # known stage names only, never URLs or candidate text.
                        audit["recheck_trace"] = [
                            {
                                k: v
                                for k, v in e.items()
                                if k
                                in {
                                    "action",
                                    "at_ms",
                                    "page",
                                    "depth",
                                    "links",
                                    "blocked",
                                    "rows",
                                    "files",
                                    "status",
                                    "pending",
                                    "attempts",
                                }
                                and (k == "action" or type(v) is int)
                            }
                            for e in answer.get("events", [])
                            if e.get("action")
                            in {
                                "compare_source",
                                "visit",
                                "inspect_offline_menu",
                                "asset_unavailable",
                                "asset_wait_expired",
                                "retry_gateway",
                                "document_transport_lost",
                                "expand_directory",
                                "wait_directory_link",
                                "recheck_directory_changed",
                                "recheck_directory_link",
                                "revalidate_checkpoint",
                                "checkpoint_rechecked",
                                "verify_site_route",
                                "compare_rankings",
                                "load_local_recovery",
                                "restore_office",
                                "start_spreadsheet",
                                "publish_report",
                            }
                        ][-80:]
                        raise ValueError("missing_data_confirmation")
                if cancel is not None:

                    def record_pause(
                        response: dict[str, Any], trigger: CancellationSource
                    ) -> dict[str, Any]:
                        trace = audit["milestones"]
                        clean = not engine or (
                            not (publication_root / folder).exists()
                            and not any(publication_root.glob(".echo-office-*"))
                        )
                        turn = {k: v for k, v in audit.items() if k != "interruption"}
                        stage = {
                            "stage": "office_stage_verified"
                            if intermediate
                            else "verified_staging"
                            if late
                            else "spreadsheet"
                            if handoff
                            else "navigation",
                            "status": response.get("status"),
                            "sections": response.get("verified_sections"),
                            "no_partial_publish": clean,
                            "passed": False,
                            "first_turn": turn,
                            "model_calls": response.get("model_calls", 0),
                            "duration_ms": response.get("duration_ms"),
                        }
                        if handoff:
                            stage["staged_sha256"] = dict(staged)
                        if twice and late:
                            parent = audit["interruption"]
                            if intermediate:
                                parent.setdefault("app_interruptions", []).append(stage)
                            elif interrupt_each_app:
                                parent["before_publication"] = stage
                            else:
                                parent["second_interruption"] = stage
                            stage["revalidated_pages"] = sum(
                                s["action"] in ("revalidate_checkpoint", "recheck_detail")
                                for s in response.get("events", [])
                            )
                        else:
                            audit["interruption"] = stage
                        if not (
                            clean
                            and (
                                not websocket
                                or (
                                    audit.get("turn_observed")
                                    and audit.get("interrupt_sent")
                                    and audit.get("interrupt_ack")
                                    and audit.get("interrupt_observed")
                                    and audit.get("turn_status") in ("interrupted", "cancelled")
                                )
                            )
                            and trigger.token.is_cancelled
                            and response.get("status") == "cancelled"
                            and expected > 0
                            and response.get("verified_sections") == expected
                            and response.get("resume")
                        ):
                            raise ValueError("missing_interruption_receipt")
                        if handoff:
                            if restart in {"office", "pair", "component", "editor"}:
                                if restart == "editor":
                                    valid_boundary = (
                                        len(staged) == 5
                                        and trace[-1]["action"] == "verify_five_files"
                                        and [
                                            s["action"]
                                            for s in trace
                                            if s["action"] in _EDITOR_EVENTS
                                        ]
                                        == _EDITOR_EVENTS
                                    )
                                else:
                                    valid_boundary = (
                                        len(staged) in ((2, 3) if restart == "component" else (4,))
                                        and trace[-1]["action"] == "office_stage_verified"
                                        and trace[-1].get("files") == len(staged)
                                        and not any(s["action"] in _EDITOR_EVENTS for s in trace)
                                    )
                                if not (audit.get("requested_last") and valid_boundary):
                                    raise ValueError("missing_interruption_receipt")
                            elif twice and late:
                                if (
                                    not audit.get("requested_last")
                                    or not stage["revalidated_pages"]
                                    or trace[-1]["action"]
                                    != (
                                        "office_stage_verified"
                                        if intermediate
                                        else _milestone(slides, review)
                                    )
                                    or len(staged)
                                    != (
                                        trace[-1].get("files")
                                        if intermediate
                                        else 3 + int(slides) + int(review)
                                    )
                                    or (intermediate and len(staged) not in (2, 3, 4))
                                ):
                                    raise ValueError("missing_interruption_receipt")
                            elif not _cancelled_handoff(
                                steps, before_publish=late, slides=slides, review=review
                            ):
                                raise ValueError("missing_interruption_receipt")
                        return stage

                    steps = audit["milestones"]
                    if confirm_data:
                        # Initial collection and immutable model plan belong to
                        # the preview. The actual Office leg starts after recheck.
                        steps = preview["preview"]["milestones"] + [
                            s
                            for s in steps
                            if s["action"] not in {"check_number_page", "read_search"}
                        ]
                    expected = sum(s["action"] == "collect" for s in steps) if handoff else 1
                    pause = record_pause(answer, cancel)
                    if restart and restart != "reopen":
                        # End the worker without passing its service, preview or handle
                        # to the second process. Only verified encrypted bytes survive.
                        audit["data_review"] = preview
                        if clarification:
                            # Scope selected but publication has not occurred.
                            audit["clarification"] = {**clarification, "passed": False}
                        return answer, audit
                    previous_calls = pause["model_calls"]
                    previous_selections = pause["first_turn"]["selection_calls"]
                    middle = None
                    boundaries = ["staging", "publish"] if twice else ["publish"]
                    if interrupt_each_app:
                        boundaries = ["application", "application", *boundaries]
                    for point in boundaries:
                        intermediate = point == "application"
                        audit = {
                            "prompt": "继续",
                            "in_scope": False,
                            "verified_gateway_receipt": False,
                            "interruption": pause,
                        }
                        stop = CancellationSource() if point != "publish" else None
                        staged.clear()
                        late = interrupt_before_publish
                        try:
                            answer = issue("继续", previous=prompt, stop=stop)
                            if stop is not None:
                                middle = record_pause(answer, stop)
                        finally:
                            # Count earlier turns even if the next selection fails.
                            audit["selection_calls"] = (
                                audit.get("selection_calls", 0) + previous_selections
                            )
                            audit["tool_model_calls"] = (
                                audit.get("tool_model_calls", 0) + previous_calls
                            )
                        if stop is not None:
                            previous_calls += answer["model_calls"]
                            previous_selections = audit["selection_calls"]
                    answer["model_calls"] += previous_calls
                    audit["tool_model_calls"] = answer["model_calls"]
                    pause["revalidated_pages"] = answer.get("revalidated_pages")
                    pause["passed"] = bool(
                        audit.get("requested_last")
                        and answer.get("revalidated_pages")
                        and answer["revalidated_pages"]
                        == (
                            sum(s["action"] == "check_number_page" for s in steps)
                            if answer["plan"].get("guide_numbers")
                            else expected * answer["plan"]["pages"]
                        )
                        + (
                            answer["plan"]["per_topic"]
                            if handoff and answer["plan"].get("detail_fields")
                            else 0
                        )
                        and (
                            not handoff
                            or (
                                expected == len(answer["plan"]["topics"])
                                and (
                                    not interrupt_each_app
                                    or len(pause.get("app_interruptions", [])) == 2
                                )
                                and _verified_handoff(
                                    answer,
                                    audit,
                                    slides,
                                    first=steps,
                                    before_publish=interrupt_before_publish and not twice,
                                    hashes=pause["staged_sha256"],
                                    second_stop=middle,
                                    app_stops=tuple(pause.get("app_interruptions", [])),
                                    review=review,
                                )
                                and (
                                    not slides
                                    or sum(s["action"] == "plan_delivery" for s in steps) == 1
                                )
                            )
                        )
                    )
                    if middle is not None:
                        middle["passed"] = pause["passed"]
                    for app_pause in pause.get("app_interruptions", []):
                        app_pause["passed"] = pause["passed"]
                if confirm_data:
                    from ._computer_chat import _records_covered

                    preview["passed"] = bool(
                        answer.get("ok")
                        and _records_covered(
                            messages[0], answer["records"], plan=answer["plan"], review=True
                        )
                        and preview["confirmation_rechecks"] == answer.get("revalidated_pages")
                    )
                    audit["data_review"] = preview
                if clarification:
                    clarification["passed"] = bool(
                        clarification["choice_verified"]
                        and audit.get("verified_gateway_receipt")
                        and audit.get("verified_user_item")
                        and audit.get("final_checked")
                        and audit.get("calls") == 1
                    )
                    audit["clarification"] = clarification
        except Exception as exc:
            # Never write prompts from the web, provider error text, or arguments to disk.
            reason = (
                str(exc)
                if isinstance(exc, (ValueError, RuntimeError))
                and str(exc)
                in {
                    "single_native_call_required",
                    "unknown_tool",
                    "no_automation_choice",
                    "changed_model_selection",
                    "selection_or_scope_mismatch",
                    "native_execution_unverified",
                    "native_loop_unavailable",
                    "gateway_event_limit",
                    "duplicate_terminal_item",
                    "gateway_turn_unverified",
                    "realtime_requires_isolated_home",
                    "missing_interruption_receipt",
                    "expected_choice_not_available",
                    "missing_data_review",
                    "missing_data_confirmation_stop",
                    "missing_data_confirmation",
                    "missing_confirmation_button",
                    "composer_overflow",
                    "unverified_choice_button",
                    "untrusted_confirmation",
                    "repeat_confirmation_enabled",
                    "unexpected_confirmation_label",
                    "unverified_choice_event",
                    "unexpected_confirmation",
                    "unexpected_choice_reply",
                    "unexpected_composer_build",
                }
                else type(exc).__name__
            )
            answer = {"ok": False, "status": "unverified", "reason": reason}
    return answer, audit
