"""Local component diagnostics and opt-in host or isolated browser checks."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from runtime.evals.computer_use_eval import run_computer_use_benchmark
from runtime.execution.automation_planning import choose_automation_tool
from runtime.execution.misc.desktop_intent import recommend_execution_tier
from runtime.execution.misc.desktop_request import DesktopRequest, desktop_request
from runtime.execution.suckers.computer_feedback import publish_intent_overlay
from runtime.execution.suckers.computer_privacy_mask import (
    DEFAULT_ALWAYS_SENSITIVE_PATTERNS,
    DEFAULT_CONTEXT_SENSITIVE_PATTERNS,
)
from runtime.execution.suckers.computer_steering import get_steering_hub
from runtime.platform.models.llm import ToolSpec
from runtime.platform.plugins.automation import (
    automation_cancellation_check,
    require_automation_plugin,
)
from runtime.platform.plugins.bundled._automation import AutomationPlugin
from runtime.safety.privacy import PrivacyViolation

from .computer_router_state import ComputerRouterState

_V2_CAPABILITIES = [
    {
        "id": "tier_routing",
        "label": "四类执行方式",
        "detail": "按任务和可用工具选择命令行、浏览器、桌面控件或视觉定位",
    },
    {
        "id": "zoom_click",
        "label": "局部放大",
        "detail": "放大控件并核对原图坐标，无法定位则停止点击",
    },
    {"id": "batch_chunking", "label": "批量操作", "detail": "执行前检查整组动作，每组最多 6 步"},
    {
        "id": "roi_visual_diff",
        "label": "画面变化",
        "detail": "静止画面触发重新观察，拦截未经确认的重复操作",
    },
    {"id": "outcome", "label": "独立核验", "detail": "回读下载、文件、控件或前台窗口状态"},
    {
        "id": "dual_helix",
        "label": "操作记录",
        "detail": "只有通过回读且没有动作错误的步骤才能进入学习审核",
    },
    {
        "id": "uia_fast_path",
        "label": "UIA 零图快路径",
        "detail": "原生控件可访问时直接走纯文本控件树推理，0 图片 token",
    },
    {
        "id": "privacy_blackout",
        "label": "本地隐私遮罩",
        "detail": "图像外发前按窗口与密码框在本地直接涂黑脱敏",
    },
    {
        "id": "human_takeover",
        "label": "动鼠标/Esc×2 硬接管",
        "detail": "检测到物理鼠标干预或双击 Esc 立即清空动作队列并交还控制权",
    },
    {
        "id": "intent_overlay_barge_in",
        "label": "意图叠层与实时插话",
        "detail": "支持桌面意图高亮框与运行中文本/语音纠偏，不断流调整方向",
    },
]


def _model_preview(
    request: Request,
    goal: str,
    *,
    desktop: DesktopRequest | None = None,
    draft: bool = False,
    research: bool = False,
    infer_purpose: bool = False,
) -> dict[str, Any]:
    """Text-only choice and read-scope check. No grounding or executable token."""
    hub = getattr(request.app.state, "plugin_hub", None)
    unavailable = "No configured automation planner"
    if hub is None:
        raise HTTPException(503, detail=unavailable)
    owners: list[AutomationPlugin] = []
    desktop_only = desktop is not None or draft
    for name in ("computer_control",) if desktop_only else ("browser_control", "computer_control"):
        plugin = hub.get_plugin(name)
        if isinstance(plugin, AutomationPlugin) and plugin.active and plugin.permitted_groups():
            require_automation_plugin(request, name)
            owners.append(plugin)
    if not owners:
        raise HTTPException(503, detail=unavailable)
    registry = owners[0].host_registry
    runtime = getattr(registry, "automation_runtime", None)
    if runtime is None:
        raise HTTPException(503, detail=unavailable)
    planner = runtime.vision_planner
    router = getattr(planner, "router", None)
    model = getattr(planner, "model", None)
    if (
        not router
        or not model
        or runtime.hub is not hub
        or any(p.host_registry is not registry for p in owners)
    ):
        raise HTTPException(503, detail=unavailable)
    revoked = [p.cancellation_check() for p in owners]

    def snapshot() -> dict[str, Any]:
        skills = {s.name: s for owner in owners for s in owner.preview_skills()}
        if "browser_research" not in skills:
            skills.pop("browser_office_report", None)
        return skills

    offered = snapshot()
    if (
        not offered
        or (desktop_only and "computer_use_loop" not in offered)
        or (research and "browser_research" not in offered)
    ):
        raise HTTPException(503, detail=unavailable)

    def cancelled() -> bool:
        if (
            any(check() for check in revoked)
            or runtime.vision_planner is not planner
            or planner.router is not router
            or planner.model != model
            or getattr(request.app.state, "plugin_hub", None) is not hub
        ):
            return True
        current = snapshot()
        return any(current.get(name) is not skill for name, skill in offered.items())

    specs = [ToolSpec(name=s.name, description=s.description) for s in offered.values()]
    start = time.perf_counter()
    try:
        if research:
            from runtime.execution.misc.skill_policy import (
                goal_forbids_local_workspace_access,
                goal_is_read_only,
            )
            from runtime.execution.suckers.research_draft import BriefError, draft_research, prepare

            try:
                inputs = prepare(goal, infer_purpose=infer_purpose)
                proposal = draft_research(inputs, planner, cancelled)
            except BriefError as exc:
                return {"ok": False, "executed": False, "reason": str(exc)}
            if cancelled():
                raise RuntimeError("Automation planner changed")
            return {
                "ok": True,
                "executed": False,
                "duration_ms": round((time.perf_counter() - start) * 1000),
                "can_report": "browser_office_report" in offered
                and not goal_forbids_local_workspace_access(goal)
                and not goal_is_read_only(goal),
                **proposal,
            }
        if desktop_only:
            if draft:
                from runtime.execution.suckers.computer_plan_draft import (
                    MaterialQuestion,
                    draft_file_plan,
                )

                try:
                    plan = draft_file_plan(goal, planner, cancelled)
                except MaterialQuestion as question:
                    if cancelled():
                        raise RuntimeError("Automation planner changed") from None
                    return {
                        **question.question,
                        "ok": False,
                        "executed": False,
                        "reason": "source_selection_required",
                        "duration_ms": round((time.perf_counter() - start) * 1000),
                    }
            else:
                from runtime.execution.suckers.computer_workflow import FileWorkflow

                assert desktop is not None
                plan = FileWorkflow.preview(
                    desktop.paths,
                    desktop.instructions,
                    planner,
                    cancelled,
                    row_matches=desktop.row_matches,
                )
                if desktop.inspection_windows:
                    plan["desktop_inspection_windows"] = list(desktop.inspection_windows)
                if desktop.pause_after:
                    plan["desktop_pause_after"] = list(desktop.pause_after)
                if desktop.import_after:
                    plan["desktop_import_after"] = desktop.import_after
                if desktop.encrypted_review:
                    plan["desktop_encrypted_review"] = True
                if desktop.row_matches:
                    plan["desktop_row_checks"] = desktop.comparisons()
                    if desktop.table_dialogs:
                        plan["desktop_table_dialogs"] = True
            return {
                "ok": True,
                "executed": False,
                "duration_ms": round((time.perf_counter() - start) * 1000),
                **plan,
            }
        choice = choose_automation_tool(
            router,
            model,
            specs,
            goal,
            system_provider=getattr(planner, "system_provider", "openai"),
            cancelled=cancelled,
            review_read=True,
        )
    except PrivacyViolation:
        raise HTTPException(
            403, detail="Model unavailable under current privacy settings"
        ) from None
    except Exception:
        if cancelled():
            raise HTTPException(409, detail="Automation planner changed") from None
        raise HTTPException(503, detail=unavailable) from None
    return {
        "ok": True,
        "executed": False,
        "tool": choice.name,
        "initial_tool": choice.reviewed_step or choice.name,
        "model_calls": choice.model_calls,
        "candidates": len(specs),
        "duration_ms": round((time.perf_counter() - start) * 1000),
    }


def _copilot_target(body: dict[str, Any]) -> str | None:
    if "run_id" not in body:
        return None
    value = body["run_id"]
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(422, detail="Expected a non-empty run ID")
    return value.strip()


def _register_v2_routes(router: APIRouter, _state: ComputerRouterState) -> None:
    # Per-host cache. Opening diagnostics may not launch a browser or observe
    # the user's desktop. Expensive runs are explicit and never queue up.
    cache_lock = threading.Lock()
    run_lock = threading.Lock()
    cached: dict[str, Any] | None = None

    @router.get("/v2/benchmark")
    def get_computer_use_v2_benchmark() -> dict[str, Any]:
        nonlocal cached
        with cache_lock:
            if cached is None:
                cached = run_computer_use_benchmark(probe_desktop=False)
            return dict(cached)

    @router.post("/v2/benchmark/run")
    def run_computer_use_v2_benchmark(
        request: Request, body: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        nonlocal cached
        mode = (body or {}).get("mode", "component")
        if mode not in ("component", "desktop", "browser"):
            raise HTTPException(422, detail="Invalid diagnostic mode")
        cancelled: Callable[[], bool] | None = None
        if mode in ("desktop", "browser"):
            owner = "computer_control" if mode == "desktop" else "browser_control"
            require_automation_plugin(request, owner)
            revoked = automation_cancellation_check(request, owner)
            hub = getattr(request.app.state, "plugin_hub", None)
            plugin = hub.get_plugin(owner) if hub is not None else None
            group = "browser" if mode == "browser" else "computer"

            def check_revoked() -> bool:
                return revoked() or bool(plugin and group not in plugin.permitted_groups())

            cancelled = check_revoked
            if cancelled():
                raise HTTPException(503, detail="Diagnostic unavailable for this plugin")
        if not run_lock.acquire(blocking=False):
            raise HTTPException(409, detail="Computer Use diagnostics already running")
        try:
            report = run_computer_use_benchmark(
                probe_desktop=mode == "desktop",
                include_browser=mode == "browser",
                cancellation_check=cancelled,
            )
            if cancelled is not None and cancelled():
                raise HTTPException(409, detail="Computer Use diagnostics cancelled")
            with cache_lock:
                cached = report
            return dict(report)
        finally:
            run_lock.release()

    def explicit_preview(
        request: Request,
        body: dict[str, Any],
        *,
        planning: bool = False,
        draft: bool = False,
        research: bool = False,
    ) -> dict[str, Any]:
        from runtime.execution.suckers.computer_plan_draft import MAX_DRAFT_GOAL

        goal = body.get("goal")
        infer = research and body.get("infer_purpose") is True
        fields = {"goal", "allow_model"}
        if infer:
            fields.add("infer_purpose")
        if (
            set(body) != fields
            or body.get("allow_model") is not True
            or not isinstance(goal, str)
            or not goal.strip()
            # Desktop previews share the manifest parser's full length
            # limit. Short tool-selection prompts keep their own bound.
            or (not planning and len(goal) > 1500)
            or (draft and len(goal) > MAX_DRAFT_GOAL)
        ):
            raise HTTPException(422, detail="Explicit model preview and a short goal required")
        desktop = desktop_request(goal) if planning else None
        if planning and not desktop:
            raise HTTPException(422, detail="Expected a new Windows desktop file task")
        if not run_lock.acquire(blocking=False):
            raise HTTPException(409, detail="Computer Use diagnostics already running")
        try:
            return _model_preview(
                request,
                goal.strip(),
                desktop=desktop,
                draft=draft,
                research=research,
                infer_purpose=infer,
            )
        finally:
            run_lock.release()

    @router.post("/v2/model-preview")
    def preview_model_choice(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        return explicit_preview(request, body)

    @router.post("/v2/desktop-plan-preview")
    def preview_desktop_plan(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        return explicit_preview(request, body, planning=True)

    @router.post("/v2/desktop-draft-preview")
    def preview_desktop_draft(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        return explicit_preview(request, body, draft=True)

    @router.post("/v2/research-draft-preview")
    def preview_research_draft(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        return explicit_preview(request, body, research=True)

    @router.post("/v2/route-preview")
    def preview_computer_use_v2_route(body: dict[str, Any] | None = None) -> dict[str, Any]:
        goal = str((body or {}).get("goal") or "").strip()
        decision = recommend_execution_tier(goal)
        if desktop := desktop_request(goal):
            decision["desktop_outputs"] = len(desktop.paths)
            if desktop.inspection_windows:
                decision["desktop_inspection_windows"] = list(desktop.inspection_windows)
            if desktop.pause_after:
                decision["desktop_pause_after"] = list(desktop.pause_after)
            if desktop.import_after:
                decision["desktop_import_after"] = desktop.import_after
            if desktop.encrypted_review:
                decision["desktop_encrypted_review"] = True
            if desktop.row_matches:
                decision["desktop_row_checks"] = desktop.comparisons()
                if desktop.table_dialogs:
                    decision["desktop_table_dialogs"] = True
        if decision["preferred_tools"] and decision["preferred_tools"][0] in (
            "browser_research",
            "browser_office_report",
        ):
            # Expose only the literal scope, never guess columns or contact
            # a site/model during a route preview.
            from urllib.parse import urlsplit

            from runtime.execution.misc.metric_intent import metric_request
            from runtime.execution.misc.paired_shortlist import PairPreference, comparison_request
            from runtime.execution.suckers.research_intent import (
                collection_body,
                comparison_entries,
            )
            from runtime.sensing.gateway._research_answer import collection_request

            task = collection_request(goal, {})
            query = collection_body(task[1]) if task else ""
            from runtime.execution.misc.detail_intent import catalog_request, detail_request
            from runtime.execution.misc.guide_intent import reading_list
            from runtime.execution.misc.search_intent import site_search
            from runtime.execution.misc.shortlist_intent import shortlist_request
            from runtime.execution.misc.spoken_recommendation import direct_question
            from runtime.execution.suckers.research_predicates import display

            search = site_search(query)
            pair = comparison_request(query)
            details = detail_request(query)
            entries = comparison_entries(goal) if pair else None
            if reading := reading_list(query):
                decision["reading_list"] = {
                    "topics": list(reading.topics),
                    "sections": reading.count,
                    **({"steps": reading.steps} if reading.steps is not None else {}),
                    **({"numbers": True} if reading.numbers else {}),
                    **({"discover": reading.discover} if reading.discover else {}),
                }
            elif isinstance(pair, PairPreference) and entries:
                decision["shortlist"] = {
                    "entity": pair.preference.entity,
                    "purpose": pair.preference.purpose,
                    "area": "pair",
                    "count": pair.preference.count,
                    "hosts": [urlsplit(url).hostname for url in entries],
                    "sections": list(pair.sections),
                    **({"explore_sites": True} if pair.preference.site else {}),
                    **({"peer_lookup": True} if pair.peer_lookup else {}),
                    "rank_gap": pair.rank_gap,
                }
            elif shortlist := shortlist_request(query):
                decision["shortlist"] = {
                    "entity": shortlist.entity,
                    "purpose": shortlist.purpose,
                    "area": shortlist.scope,
                    "count": shortlist.count,
                    **({"pages": shortlist.pages} if shortlist.pages > 1 else {}),
                    **({"section": shortlist.section} if shortlist.section else {}),
                    **(
                        {"criteria": display(shortlist.bounds, quote=True)}
                        if shortlist.bounds
                        else {}
                    ),
                }
            elif not pair and (question := direct_question(query)):
                # There are no verified noun or purpose spans until the
                # planner is invoked. Preview only the user's actual text.
                decision["recommendation_question"] = {
                    "text": question.text,
                    "count": question.count,
                    **({"pages": question.pages} if question.pages > 1 else {}),
                    "area": "model_tables"
                    if question.model_tables
                    else "cards"
                    if question.cards
                    else "site"
                    if question.site
                    else "page",
                    **({"section": question.section} if question.section else {}),
                    **(
                        {"criteria": display(question.bounds, quote=True)}
                        if question.bounds
                        else {}
                    ),
                }
            elif search:
                from runtime.execution.suckers.research_contract import (
                    page_count,
                    quoted_sort_heading,
                    requirements,
                    split_table_filter,
                )

                metric = metric_request(search.task)
                clean, rules = split_table_filter(search.task)
                need = {} if metric else requirements(search.task)
                decision["metric_request"] = {
                    "scope": "search",
                    "terms": list(search.terms),
                    "pages": page_count(search.task),
                    "entity": metric.entity if metric else "第一张数据表",
                    "measure": metric.qualified_measure
                    if metric
                    else quoted_sort_heading(clean, None),
                    "count": metric.count if metric else need["per_topic"],
                    "order": metric.order if metric else need["order"],
                    **({"criteria": display(rules)} if rules else {}),
                }
            elif catalog := catalog_request(query):
                decision["metric_request"] = {
                    "scope": "catalog",
                    "entity": catalog.topic,
                    "measure": "Price",
                    "count": catalog.count,
                    "order": catalog.order,
                    "pages": catalog.pages,
                    "detail_fields": list(catalog.fields),
                }
            elif rank := (
                pair.metric
                if pair and entries
                else details.metric
                if details
                else metric_request(query)
            ):
                decision["metric_request"] = {
                    "scope": "pair" if entries else "site" if rank.site else "page",
                    **({"hosts": [urlsplit(url).hostname for url in entries]} if entries else {}),
                    **({"section": rank.section} if rank.section else {}),
                    "entity": rank.entity,
                    "measure": rank.qualified_measure,
                    "count": rank.count,
                    "order": rank.order,
                    **({"criteria": display(rank.bounds, quote=True)} if rank.bounds else {}),
                    **({"rank_gap": True} if pair and pair.rank_gap else {}),
                    **({"profiles": True} if pair and pair.profiles else {}),
                    **({"detail_fields": list(details.fields)} if details else {}),
                    **({"reduction": rank.reduction} if rank.reduction else {}),
                }
        if decision["preferred_tools"][:1] == ["browser_office_report"]:
            from runtime.execution.suckers.research_intent import requests_review, requests_slides

            if requests_review(goal):
                decision["rationale"] = (
                    "先核对网页，再用 WPS 生成四份文件。"
                    "在隔离桌面用已安装的 VS Code 预览 Markdown 清单，逐格核对后一起交付五份文件。"
                )
            elif requests_slides(goal):
                decision["rationale"] = (
                    "先核对网页来源，再用 WPS 表格读回明细。"
                    "模型可安排文字和演示的先后顺序，四份文件全部核验后交付 XLSX、DOCX、PDF 和 PPTX。"
                )
        return {
            "ok": True,
            "goal": goal,
            **decision,
            "capabilities": list(_V2_CAPABILITIES),
        }

    @router.get("/v2/copilot/status")
    def get_computer_copilot_status() -> dict[str, Any]:
        hub = get_steering_hub()
        return {
            "ok": True,
            **hub.snapshot(),
            "privacy_mask": {
                "enabled": True,
                "always_sensitive_count": len(DEFAULT_ALWAYS_SENSITIVE_PATTERNS),
                "context_sensitive_count": len(DEFAULT_CONTEXT_SENSITIVE_PATTERNS),
            },
            "features": {
                "uia_fast_path": True,
                "privacy_blackout": True,
                "human_takeover": True,
                "guide_mode": True,
                "live_barge_in": True,
            },
        }

    @router.post("/v2/copilot/steer")
    def push_computer_copilot_steer(body: dict[str, Any]) -> dict[str, Any]:
        text = body.get("instruction")
        instruction = text.strip() if isinstance(text, str) else ""
        if not instruction or len(instruction) > 500:
            raise HTTPException(422, detail="Instruction must be 1 to 500 characters")
        run_id = _copilot_target(body)
        source = str(body.get("source") or "text").strip() or "text"
        if source not in ("text", "voice"):
            source = "text"
        return get_steering_hub().push_steering(instruction, run_id=run_id, source=source)

    @router.post("/v2/copilot/takeover")
    def trigger_computer_copilot_takeover(body: dict[str, Any] | None = None) -> dict[str, Any]:
        payload = body or {}
        reason = str(payload.get("reason") or "user_requested").strip() or "user_requested"
        run_id = _copilot_target(payload)
        return get_steering_hub().request_takeover(reason=reason, run_id=run_id)

    @router.post("/v2/copilot/guide")
    def trigger_computer_copilot_guide(body: dict[str, Any]) -> dict[str, Any]:
        x = body.get("x")
        y = body.get("y")
        if type(x) is not int or type(y) is not int or x < 0 or y < 0:
            raise HTTPException(422, detail="Integer screen coordinates x and y are required")
        width = body.get("width")
        height = body.get("height")
        rect = None
        if (
            type(width) is int
            and type(height) is int
            and 16 <= width <= 4096
            and 16 <= height <= 4096
        ):
            rect = {"x": x - width // 2, "y": y - height // 2, "width": width, "height": height}
        intent = str(body.get("intent") or "").strip()
        displayed = publish_intent_overlay(
            "guide",
            "active",
            x=x,
            y=y,
            rect=rect,
            intent=intent,
            mode="guide",
        )
        return {"ok": True, "displayed": displayed, "intent": intent[:48]}

    @router.get("/v2/copilot/annotations")
    def list_computer_copilot_annotations() -> dict[str, Any]:
        from runtime.execution.suckers.computer_native_overlay import get_annotation_registry

        items = get_annotation_registry().list_active()
        return {"ok": True, "annotations": items, "active_count": len(items)}

    @router.post("/v2/copilot/annotate")
    def create_computer_copilot_annotation(body: dict[str, Any]) -> dict[str, Any]:
        from runtime.execution.suckers.computer_feedback import publish_intent_overlay as _pub
        from runtime.execution.suckers.computer_native_overlay import get_annotation_registry

        kind = str(body.get("kind") or "pointer").strip().lower()
        if kind not in ("pointer", "box", "arrow", "note"):
            raise HTTPException(422, detail="kind must be pointer, box, arrow, or note")
        x = body.get("x")
        y = body.get("y")
        if type(x) is not int or type(y) is not int or x < 0 or y < 0:
            raise HTTPException(422, detail="Integer screen coordinates x and y are required")

        width = body.get("width")
        height = body.get("height")
        rect = None
        if (
            type(width) is int
            and type(height) is int
            and 16 <= width <= 4096
            and 16 <= height <= 4096
        ):
            rect = {"x": x - width // 2, "y": y - height // 2, "width": width, "height": height}
        elif kind == "box":
            rect = {"x": max(0, x - 60), "y": max(0, y - 24), "width": 120, "height": 48}

        from_x = body.get("from_x") if type(body.get("from_x")) is int else None
        from_y = body.get("from_y") if type(body.get("from_y")) is int else None
        text = str(body.get("text") or body.get("intent") or "").strip()
        raw_ttl = body.get("ttl_ms")
        default_ttl = 8000 if kind == "note" else (5000 if kind == "arrow" else 4000)
        ttl_ms = int(raw_ttl) if type(raw_ttl) is int and 1000 <= raw_ttl <= 60000 else default_ttl

        overlay_kind = "note" if kind == "note" else ("arrow" if kind == "arrow" else "guide")
        reg = get_annotation_registry()
        entry = reg.add(
            kind=kind,
            x=x,
            y=y,
            text=text,
            rect=rect,
            from_x=from_x,
            from_y=from_y,
            ttl_ms=ttl_ms,
        )
        active_items = reg.list_active()
        if len(active_items) > 1:
            from runtime.execution.suckers.computer_feedback import (
                publish_composite_annotations,
            )

            displayed = publish_composite_annotations(active_items)
            if not displayed:
                displayed = _pub(
                    overlay_kind,
                    "active",
                    x=x,
                    y=y,
                    from_x=from_x,
                    from_y=from_y,
                    rect=rect,
                    intent="" if kind == "note" else text,
                    note=text if kind == "note" else "",
                    ttl_ms=ttl_ms,
                    annotation_id=entry["id"],
                    mode="guide",
                )
        else:
            displayed = _pub(
                overlay_kind,
                "active",
                x=x,
                y=y,
                from_x=from_x,
                from_y=from_y,
                rect=rect,
                intent="" if kind == "note" else text,
                note=text if kind == "note" else "",
                ttl_ms=ttl_ms,
                annotation_id=entry["id"],
                mode="guide",
            )
        return {
            "ok": True,
            "annotation": entry,
            "displayed": displayed,
            "active_count": len(active_items),
        }

    @router.post("/v2/copilot/annotations/clear")
    def clear_computer_copilot_annotations(body: dict[str, Any] | None = None) -> dict[str, Any]:
        from runtime.execution.suckers.computer_feedback import (
            clear_intent_overlay,
            publish_composite_annotations,
        )
        from runtime.execution.suckers.computer_native_overlay import get_annotation_registry

        payload = body or {}
        ann_id = str(payload.get("annotation_id") or "").strip() or None
        reg = get_annotation_registry()
        cleared = reg.clear(ann_id)
        remaining = reg.list_active()
        if remaining:
            overlay_hidden = not publish_composite_annotations(remaining)
        else:
            overlay_hidden = clear_intent_overlay(ann_id)
        return {
            "ok": True,
            "cleared": cleared,
            "overlay_hidden": overlay_hidden,
            "active_count": len(remaining),
        }
