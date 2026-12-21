"""A live, presented set of findings is required to cross the Office handoff."""

from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import (
    automation_stop,
    has_verified_outcome,
    model_receipt,
    research_menu_key,
)
from runtime.execution.misc.desktop_intent import previous_research_goal
from runtime.execution.misc.report_review_intent import (
    REVIEW_EN,
    REVIEW_ZH,
    preview_code,
    report_confirmation,
    review_key,
    split_hold,
)
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers import windows_report as writer
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.suckers.research_intent import (
    collection_body,
    requests_review,
    requests_slides,
)
from runtime.execution.tool_spec_builder import build_anthropic_tool_specs
from runtime.platform.process.session import session_scope
from runtime.sensing.gateway._research_answer import review_before_writing
from tests.test_computer_research import _GOAL, _PLAN, _URL, Answers, service
from tests.test_computer_research import pages as pages

_OFFICE = " 用 WPS 生成表格、简报和 PDF，放进新建的「monthly」文件夹。"
_REPORT = _URL + " " + _GOAL + "。" + _OFFICE
_REQUEST = _REPORT + REVIEW_ZH
_TOOL = "browser_office_report"


@pytest.mark.parametrize(
    "text",
    [
        "禁止确认生成文件",
        "取消",
        "继续",
        "确认生成文件，再上传",
        "确认生成文件 #000000000000000",
        "确认生成文件 #ABCDEF1234567890 修改目标",
        "Create the files #1234567890abcdef0",
        "Create the files #1234567890abcdef #1234567890abcdef",
        "可以了",
        "do not create the files",
        "Create the files in another folder",
        "<confirm>确认生成文件</confirm>",
    ],
)
def test_whole_reply_required(text):
    assert not report_confirmation(text)


@pytest.mark.parametrize(
    "reply",
    [
        "确认生成文件",
        "确认生成文件。",
        "Create the files!",
        "确认生成文件 #0123456789abcdef",
        "Create the files #abcdef9988776655",
    ],
)
def test_reply_is_only_routed_to_an_explicit_hold(reply):
    assert report_confirmation(reply)

    def past(*turns):
        return {"conversation_messages": [{"role": "user", "content": s} for s in (*turns, reply)]}

    assert previous_research_goal(reply, past(_REQUEST, "继续")) == _REQUEST
    assert not previous_research_goal(reply, past(_REPORT))
    assert not previous_research_goal(reply, past(_REQUEST, "先不要生成文件"))
    assert not previous_research_goal(reply, past(_REQUEST, "另一个目标"))


def test_hold_is_not_a_handoff_or_an_extra_format():
    slides = _REPORT.replace("简报和 PDF", "简报、PDF 和 PPTX 演示文稿")
    review = "生成 Markdown 核对清单，并用 VS Code 预览核对。"
    assert not requests_review(_REQUEST)
    assert not requests_slides(_REQUEST)
    assert requests_slides(slides + REVIEW_ZH)
    assert requests_review(slides + review + REVIEW_ZH)
    assert collection_body((slides + review + REVIEW_ZH).removeprefix(_URL).strip()) == _GOAL + "。"
    assert split_hold("Extract the list. " + REVIEW_EN) == ("Extract the list.", REVIEW_EN)
    assert not split_hold("名称是「" + REVIEW_ZH + "」。")[1]


@contextmanager
def _session(root, goal, actor="reader"):
    boundary = create_host_execution_boundary(
        task_id="review-" + str(len(goal)),
        tenant_id="local",
        actor_id=actor,
        thread_id="demo",
        goal=goal,
        timeout_s=90,
        metadata={"_artifact_output_root": str(root)},
    )
    with execution_request_scope(boundary.request), session_scope(boundary.session):
        yield


def _args(svc):
    registry = SkillRegistry()
    registry.register(svc.skill(), verify_tests=False)
    (spec,) = build_anthropic_tool_specs(
        registry, goal=_REQUEST, user_context={}, prefix_stable=False
    )
    args = {k: v["enum"][0] for k, v in spec.input_schema["properties"].items()}
    assert args == {
        "url": _URL,
        "folder": "monthly",
        "engine": "wps",
        "goal": _GOAL + "。 " + REVIEW_ZH,
    }
    return registry, spec, args


@pytest.mark.parametrize(
    "change",
    ["none", "source", "binding", "approval", "unseen", "fresh", "identity", "digest", "button"],
)
def test_host_declares_displays_and_confirms_the_same_rows(pages, tmp_path, monkeypatch, change):
    html, visits = pages
    writes = []

    def write(target, plan, rows, *a, **kw):
        writes.append((target, rows))
        return []

    monkeypatch.setattr(writer, "require_office", lambda _: None)
    monkeypatch.setattr(writer, "write_report", write)
    svc = service(Answers(_PLAN, {"collect": 1}, {"collect": 1}), office=True)
    with _session(tmp_path, _REQUEST):
        registry, spec, args = _args(svc)
        out = svc.report(**{**args, "goal": _GOAL}, sandbox_dir=str(tmp_path))
        assert automation_stop(_TOOL, out) == ("needs_user_takeover", "report_review_pause"), out
        assert out.get("resume") and not has_verified_outcome(_TOOL, out)
        compact = model_receipt(out)
        key = review_key(out["resume"])
        assert key and compact.get("research_menu") == key and out["resume"] not in key
        assert not research_menu_key(out)
        assert model_receipt(compact)["research_menu"] == key
        for change_receipt in (
            {"reason": "report_confirmation_required"},
            {"status": "success"},
            {"ok": True},
            {"events": []},
            {"events": [{"action": "report_review", "records": True}]},
            {"resume": "last"},
            {"records": []},
            {"verification": True},
        ):
            assert "research_menu" not in model_receipt({**out, **change_receipt})
        assert "research_menu" not in model_receipt({**compact, "resume": "0" * 32})
        assert "records" not in out and "verification" not in out
        assert not writes and not (tmp_path / "monthly").exists()

        def display(data=out, **changes):
            call = SimpleNamespace(name=_TOOL, input={**args, **changes})
            return review_before_writing(_REQUEST, {}, call, data, [spec], registry)

        assert not display(folder="new")
        assert not display({**out, "resume": "untrusted"})
        if change != "unseen":
            if change == "button":
                from runtime.sensing.gateway._tool_bridge_loop_results import stop_automation

                ctx = SimpleNamespace(
                    intent=SimpleNamespace(normalized_goal=_REQUEST),
                    round_tool_calls=[SimpleNamespace(name=_TOOL, input=args)],
                    tool_result_blocks=[{"content": compact}],
                    tool_specs=[spec],
                    stack=SimpleNamespace(executor=SimpleNamespace(registry=registry)),
                    _external_cancellation_seen=False,
                    _automation_steered=False,
                    _automation_sections=out["verified_sections"],
                    _intent_user_context={},
                    _started_at=0,
                    _total_in_tokens=1,
                    _total_out_tokens=1,
                    round_i=0,
                    _capture_steering=lambda **kw: False,
                    _finalize_native_trajectory=lambda **kw: None,
                )
                wire = list(stop_automation(ctx, out["status"], out["reason"]))
                text = wire[0][1]
                assert text == wire[-1][2] == ctx.accumulated_text
                assert wire[1][1]["verified_sections"] == out["verified_sections"] > 0
                assert "30 分钟" in text and "续跑" not in text
            else:
                text = display({**out, "records": [{"name": "WRONG"}]})
            assert all(
                s in text
                for s in ["Cedar", "Fern", "monthly", "确认生成文件", "尚未生成文件", _URL]
            ), text
            assert "WRONG" not in text and "brief.pdf" not in text
            assert text.count("已核对 ") == 1
            body, marker, suffix = text.rpartition(" 核对码 ")
            assert marker and suffix == f"`{preview_code(out['resume'], body)}`"
            assert preview_code(out["resume"], body + "改") != suffix.strip("`")
            assert not display()
    visits.clear()
    saved = svc.saved._saved[out["resume"]]
    if change == "source":
        html[_URL + "a"] = html[_URL + "a"].replace("£", "£1")
    if change == "digest":
        from dataclasses import replace

        state = saved[2]
        state.report_preview = replace(state.report_preview, digest="wrong")
    if change == "binding":
        args["folder"] = "elsewhere"
    if change == "fresh":
        args["goal"] = _GOAL + "。"

    def resume(goal="确认生成文件", actor="reader"):
        with _session(tmp_path, goal, actor):
            return svc.report(**args, sandbox_dir=str(tmp_path), resume="last")

    if change == "approval":
        assert resume("继续")["reason"] == "report_confirmation_required"
        assert resume("先不确认生成文件")["reason"] == "resume_not_requested"
        assert svc.saved._saved[out["resume"]][0] == saved[0]
        assert not writes and not visits
    goal = "确认生成文件"
    if change == "button":
        code = suffix.strip("`")
        for wrong in (preview_code(out["resume"], body + "x"), preview_code("1" * 32, body)):
            assert resume(goal + " #" + wrong)["reason"] == "report_preview_missing"
        assert (
            resume(goal + " #" + code, actor="other")["reason"] == "checkpoint_missing_or_mismatch"
        )
        assert not visits and not writes
        assert svc.saved._saved[out["resume"]][0] == saved[0]
        goal += " #" + code
    result = resume(goal, actor="other" if change == "identity" else "reader")
    if change in {"none", "approval", "button"}:
        assert result["ok"] and len(writes) == 1, result
        assert writes[0][0] == tmp_path / "monthly"
        assert len(writes[0][1]) == 4
        assert _URL + "a" in visits and _URL + "b" in visits
        assert not resume(goal)["ok"] and len(writes) == 1
    else:
        assert not result["ok"] and not writes, result
        if change in {"identity", "binding", "unseen", "fresh"}:
            assert not visits


@pytest.mark.parametrize("seen", [True, False])
def test_repeated_request_replaces_only_its_waiting_preview(pages, tmp_path, monkeypatch, seen):
    from runtime.execution.suckers.research_skills import pin_checkpoint

    _, visits = pages
    writes = []
    monkeypatch.setattr(writer, "require_office", lambda _: None)
    monkeypatch.setattr(
        writer, "write_report", lambda target, plan, rows, *a, **kw: writes.append(rows) or []
    )
    svc = service(Answers(*[_PLAN, {"collect": 1}, {"collect": 1}] * 2), office=True)

    def present(show=True):
        with _session(tmp_path, _REQUEST):
            reg, spec, args = _args(svc)
            out = svc.report(**args, sandbox_dir=str(tmp_path))
            assert out["reason"] == "report_review_pause"
            call = SimpleNamespace(name=_TOOL, input=args)
            message = review_before_writing(_REQUEST, {}, call, out, [spec], reg) if show else ""
            assert bool(message) == show and not writes
            return out["resume"], args, message

    key, args, first = present(seen)
    saved = svc.saved
    _, scope, old_state = saved._saved[key]
    pinned = saved.stamp(scope)
    assert pinned
    second, second_args, body = present()
    assert args == second_args
    assert key != second and list(saved._saved) == [second]
    assert body and body != first and "上一版核对码已失效" in body
    assert "来源表已更新" not in body and " #核对码" in body
    assert saved.stamp(scope) != pinned
    fresh = saved._saved[second][2]
    assert fresh.preview_code and fresh.preview_code != old_state.preview_code
    assert not fresh.preview_approved and fresh.preview_shown and fresh.office.empty

    def resume(goal):
        with _session(tmp_path, goal):
            return svc.report(**args, sandbox_dir=str(tmp_path), resume="last")

    visits.clear()
    for wrong in ("继续", "确认生成文件", "确认生成文件 #" + (old_state.preview_code or "0" * 16)):
        assert resume(wrong)["reason"] in ("report_confirmation_required", "report_preview_missing")
    right = "确认生成文件 #" + fresh.preview_code
    with pin_checkpoint(pinned):
        assert resume(right)["reason"] == "checkpoint_missing_or_mismatch"
    assert not visits and not writes
    assert resume(right)["ok"] and len(writes) == 1 and not saved._saved
    assert not saved._resuming
    assert visits and not resume(right)["ok"] and len(writes) == 1


def test_new_preview_cannot_evict_office_work_or_an_approval_in_flight(monkeypatch):
    from runtime.execution.suckers import research_skills as rs

    monkeypatch.setattr(rs, "_MAX_SAVED", 3)
    saved = rs.ResearchCheckpoints()
    waiting = rs.ResearchState(report_preview=object())
    approved = rs.ResearchState(preview_approved=True)
    written = rs.ResearchState()
    written.office._saved = object()
    a = saved.put("active", approved)
    w = saved.put("files", written)
    c = saved.put("read", rs.ResearchState())
    assert a and w and c
    b = saved.put("preview", waiting, base=saved.begin_review("preview"))
    assert b and list(saved._saved) == [a, w, b]
    original = saved._saved.copy()
    assert saved.put("fourth", rs.ResearchState()) is None
    assert saved._saved == original

    owner = object()
    assert saved.take("active", a, reservation=owner) is approved
    saved.release(object())
    assert saved.put("fourth", rs.ResearchState()) is None
    with pytest.raises(rs.ResearchStop, match="checkpoint_slots_full"):
        saved.begin_review("fourth")
    with pytest.raises(rs.ResearchStop, match="checkpoint_missing_or_mismatch"):
        saved.begin_review("active")
    assert not saved.put("active", rs.ResearchState())
    assert not saved.put("other", rs.ResearchState(), reservation=owner)
    assert not saved.put("active", rs.ResearchState(), reservation=object())
    # Reissuing a preview in place uses no extra slots.
    fresh = saved.put(
        "preview", rs.ResearchState(report_preview=object()), base=saved.begin_review("preview")
    )
    assert fresh and fresh != b and w in saved._saved
    key = saved.put("active", approved, reservation=owner)
    assert key and key != a and not saved._resuming
    second = object()
    assert saved.take("active", key, reservation=second) is approved
    saved.release(owner)
    assert saved.put("fourth", rs.ResearchState()) is None
    saved.release(second)
    assert saved.put("fourth", rs.ResearchState())
    assert len(saved._saved) == 3 and saved._saved[w] == original[w]


def test_no_slots_stops_before_reading_or_writing_and_expiry_releases_space(
    pages, tmp_path, monkeypatch
):
    from runtime.execution.misc.computer_evidence import stop_message
    from runtime.execution.suckers import research_skills as rs

    _, visits = pages
    monkeypatch.setattr(rs, "_MAX_SAVED", 1)
    monkeypatch.setattr(writer, "require_office", lambda _: None)
    svc = service(Answers(_PLAN, {"collect": 1}, {"collect": 1}), office=True)
    waiting = rs.ResearchState(preview_approved=True)
    key = svc.saved.put("prior", waiting)
    with _session(tmp_path, _REQUEST):
        _, _, args = _args(svc)
        out = svc.report(**args, sandbox_dir=str(tmp_path))
        assert automation_stop(_TOOL, out) == ("needs_user_takeover", "checkpoint_slots_full")
        assert "未保存新进度" in stop_message(out["status"], out["reason"], chinese=True)
        assert "no new checkpoint" in stop_message(out["status"], out["reason"], chinese=False)
        assert "resume" not in out and not visits
        assert len(svc.saved._saved) == 1 and key in svc.saved._saved
        svc.saved._saved[key] = (0, "prior", waiting)
        out = svc.report(**args, sandbox_dir=str(tmp_path))
        assert out["reason"] == "report_review_pause" and visits
        assert list(svc.saved._saved) == [out["resume"]]
        assert not svc.saved._resuming and not (tmp_path / "monthly").exists()


def test_two_refreshes_cannot_overwrite_a_newer_or_consumed_preview():
    from runtime.execution.suckers.research_skills import (
        ResearchCheckpoints,
        ResearchState,
        ResearchStop,
    )

    saved = ResearchCheckpoints()
    scope = "review"

    def fresh():
        return ResearchState(report_preview=object())

    start = saved.begin_review(scope)
    assert not start
    original = saved.put(scope, fresh(), base=start)
    assert original
    assert not saved.put(scope, fresh(), base=start)
    stamp = saved.begin_review(scope)
    state = saved._saved[original][2]
    state.preview_shown = True
    state.preview_code = "f" * 16
    assert stamp and not saved.put(scope, fresh(), base=stamp)
    a = saved.begin_review(scope)
    b = saved.begin_review(scope)
    # A failed re-read preserves the currently displayed, unexpired one.
    assert not saved.put(scope, ResearchState(), base=a)
    assert list(saved._saved) == [original]
    new = saved.put(scope, fresh(), base=b)
    assert new and not saved.put(scope, fresh(), base=a)
    assert list(saved._saved) == [new]
    stamp = saved.begin_review(scope)
    saved._saved[new][2].preview_approved = True
    with pytest.raises(ResearchStop, match="checkpoint_missing_or_mismatch"):
        saved.begin_review(scope)
    assert not saved.put(scope, fresh(), base=stamp)
    del saved._saved[new]
    assert not saved.put(scope, fresh(), base=stamp)
    assert not saved._saved


def test_repeat_compares_only_equal_plans_with_the_same_verified_source():
    from dataclasses import replace

    from runtime.execution.suckers.research_contract import validate_findings
    from runtime.execution.suckers.research_delivery import PreviewRevision, ReportPreview
    from runtime.execution.suckers.shortlist_evidence import annotate, ranking
    from tests.test_computer_shortlist_evidence import _count_plan

    def preview(values):
        plan, make = _count_plan(limit=3)
        pool = make(values)
        plan = annotate(plan, pool, "")
        rows = ranking(plan, pool)[0][:3]
        return ReportPreview.capture(plan, rows, None, validate_findings(plan, rows))

    old = preview(["7", "6", "5", "4"])
    new = preview(["7", "6", "5", "8"])
    repeat = PreviewRevision.repeat
    assert repeat(old, new) == PreviewRevision(3, (0, 1, 2), (), reissued=True, compared=True)
    assert repeat(new, new) == PreviewRevision(0, reissued=True, compared=True)
    for earlier in (
        None,
        replace(old, digest="wrong"),
        replace(old, plan=replace(old.plan, order="lowest")),
        replace(old, rows=tuple(replace(row, source="https://other.invalid/") for row in old.rows)),
    ):
        assert repeat(earlier, new) == PreviewRevision(0, reissued=True)


def test_revision_uses_the_verified_entity_and_never_echoes_retired_or_unsafe_labels():
    from dataclasses import replace

    from runtime.execution.suckers.research_contract import Finding, Inquiry
    from runtime.execution.suckers.research_delivery import PreviewRevision, ReportPreview
    from runtime.sensing.gateway._research_answer import _revision_details

    plan = Inquiry(("Model",), 3, "table", "highest")

    def item(name, value="3"):
        return Finding(
            "Model", "X", "data", _URL, fields=(("Flag", "X"), ("MODEL", name), ("Metric", value))
        )

    old = ReportPreview(plan, (item("Pine"), item("Red"), item("Old")), None, "")
    for label in ("[open](https://example.org)", "x\u202eevil", "!" * 80, "Alpha|Beta", "**标题**"):
        rows = [item("Red", "5"), item("Pine"), item(label)]
        now = ReportPreview(plan, tuple(rows), None, "")
        delta = PreviewRevision.between(old, plan, rows)
        assert delta == PreviewRevision(3, (2, 1, 0), (1,))
        english = _revision_details(now, delta, False)
        assert "Red 2 → 1" in english and "Pine 1 → 2" in english
        assert "**Updated data**　Red (#1)" in english and "previously #3" in english
        assert "**New**　#3" in english
        assert not any(value in english for value in (label, "Old", "X", "example.org", "标题"))
    for name in ("pine", "Pine"):
        rows = [item("Pine"), item(name), item("Old")]
        assert PreviewRevision.between(old, plan, rows) == PreviewRevision(1)
    linked = replace(plan, shortlist_notes=("linked",))
    assert PreviewRevision.between(old, linked, rows) == PreviewRevision(1)
    assert not _revision_details(old, PreviewRevision(1), True)
    assert PreviewRevision.between(old, plan, list(old.rows)) == PreviewRevision(0)


@pytest.mark.parametrize(
    "change",
    [
        "winner",
        "outside",
        "same-rank",
        "twice",
        "header",
        "invalid",
        "cancel",
        "routed",
        "site-root",
        "changed-path",
        "changed-after-refresh",
    ],
)
def test_changed_shortlist_needs_its_own_visible_code(pages, tmp_path, monkeypatch, change):
    html, visits = pages
    writes = []
    goal = "I want a shorter typical journey time. Shortlist 2 routes. You choose the metric."
    routed = change in ("routed", "changed-path", "changed-after-refresh")
    landing = _URL + "times" if routed else _URL
    if routed or change == "site-root":
        goal = "Explore this site. " + goal
    if routed:
        html[_URL] = '<title>Transit</title><main><a href="times">routes</a></main>'
    path = [_URL, landing] if routed else [_URL]
    request = _URL + " " + goal + _OFFICE + REVIEW_ZH
    html[landing] = """<title>Rail</title><main>
    <table><thead><tr><th>Route</th><th>Typical</th><th>Fastest</th></tr></thead><tbody>
    <tr><td>Green</td><td>1h 20m</td><td>1h</td></tr>
    <tr><td>Blue</td><td>1h 25m</td><td>1h 15m</td></tr>
    <tr><td>Red</td><td>2h</td><td>1h</td></tr></tbody></table></main>"""
    monkeypatch.setattr(writer, "require_office", lambda _: None)
    monkeypatch.setattr(
        writer, "write_report", lambda target, plan, rows, *a, **kw: writes.append(rows) or []
    )
    router = Answers(
        {"measure": "Journey time", "order": "lowest"},
        {"entity": ["route"], "measure": ["journey time"]},
        *([{"link": 1}] if routed else []),
        {"column": "Typical", "sort": "min"},
        {"collect": 1},
        {"stop": True} if change == "cancel" else {"collect": 1},
    )
    svc = service(router, office=True)
    registry = SkillRegistry()
    registry.register(svc.skill(), verify_tests=False)
    history = []

    def turn(text, render=False):
        history.append({"role": "user", "content": text})
        context = {"conversation_messages": list(history)}
        with _session(tmp_path, text):
            (spec,) = build_anthropic_tool_specs(
                registry, goal=text, user_context=context, prefix_stable=False
            )
            args = {k: v["enum"][0] for k, v in spec.input_schema["properties"].items()}
            out = svc.report(**args, sandbox_dir=str(tmp_path))
            if not render:
                return out
            assert not writes and not (tmp_path / "monthly").exists()
            assert out["reason"] == "report_review_pause", out
            call = SimpleNamespace(name=_TOOL, input=args)
            message = review_before_writing(text, context, call, out, [spec], registry)
            assert message and "尚未生成文件" in message
            body, _, suffix = message.rpartition(" 核对码 ")
            code = preview_code(out["resume"], body)
            assert suffix == f"`{code}`"
            assert model_receipt(out)["research_menu"] == review_key(out["resume"])
            return message, "确认生成文件 #" + code

    first, old = turn(request, render=True)
    assert "Green" in first and "Blue" in first and "Red" not in first
    assert "原确认已失效" not in first
    new_value = {"outside": "3h", "invalid": "10:30"}.get(change, "1h 5m")
    if change == "header":
        html[landing] = html[landing].replace("Fastest", "Slowest")
    elif change == "same-rank":
        html[landing] = html[landing].replace(">1h 20m<", ">1h 18m<")
    else:
        html[landing] = html[landing].replace(">2h<", ">" + new_value + "<")
    if change == "changed-path":
        html[_URL] = html[_URL].replace('href="times"', 'href="other"')
        failed = turn(old)
        assert failed["reason"] == "checkpoint_source_changed" and "resume" not in failed
        assert visits == [*path, _URL] and not writes and not svc.saved._saved
        return
    if change in ("cancel", "invalid", "header"):
        failed = turn(old)
        assert not failed["ok"] and "resume" not in failed and not writes, failed
        assert not svc.saved._saved
        return
    from runtime.execution.suckers.research_progress import public_research_status

    updates = []
    with public_research_status(updates.append):
        second, new = turn(old, render=True)
    assert any("按原指标" in text and "确认新版前" in text for text in updates)
    assert all("已暂停" not in msg and "Green" not in msg and _URL not in msg for msg in updates)
    assert old != new and "原确认已失效" in second and " #核对码" in second
    assert visits == path * 2 and not writes
    if change == "outside":
        assert "记录和顺序未变" in second and "Red" not in second
        assert "名次变化" not in second and "记录更新" not in second
    elif change == "same-rank":
        assert "有 1 行" in second and "记录更新**　Green（第 1 名）" in second
        assert "新入选" not in second and "名次变化" not in second and "1h 20m" not in second
    else:
        assert "有 2 行" in second and "Red" in second and "Blue" not in second
        assert "**新入选**　Red（第 1 名）" in second and "**退出**　原第 2 名" in second
        assert "**名次变化**　Green 1 → 2" in second and "记录更新" not in second
    for stale in (old, "确认生成文件", "继续"):
        denied = turn(stale)
        assert denied["reason"] in {"report_preview_missing", "report_confirmation_required"}
        assert visits == path * 2 and not writes
    if change in ("twice", "changed-after-refresh"):
        if routed:
            html[_URL] = html[_URL].replace(">routes<", ">Schedules<")
        else:
            html[landing] = html[landing].replace(">1h 5m<", ">1h 8m<")
        denied = turn(new)
        assert denied["reason"] == "checkpoint_source_changed" and "resume" not in denied
        assert not writes and not svc.saved._saved
        return
    last = turn(new)
    assert last["ok"] and visits == path * 3 and len(writes) == 1, last
    assert [row.name for row in writes[0]] == (
        ["Green", "Blue"] if change in ("outside", "same-rank") else ["Red", "Green"]
    )
    assert not turn(new)["ok"] and len(writes) == 1


def test_resume_decision_is_pinned_from_selection_through_consumption(pages, tmp_path, monkeypatch):
    from runtime.execution.suckers.research_skills import pin_checkpoint
    from runtime.platform.models.llm import Message, ModelRequest, ModelResponse, ToolCall
    from runtime.sensing.gateway._collection_choice import prepare_choice, unchanged
    from runtime.sensing.gateway._collection_resume import bind_saved
    from runtime.sensing.gateway._research_answer import first_collection_tools

    _, visits = pages
    writes = []
    monkeypatch.setattr(writer, "require_office", lambda _: None)
    monkeypatch.setattr(
        writer, "write_report", lambda target, *a, **kw: writes.append(target) or []
    )
    svc = service(Answers(_PLAN, {"collect": 1}, {"collect": 1}), office=True)
    with _session(tmp_path, _REQUEST):
        registry, spec, args = _args(svc)
        out = svc.report(**args, sandbox_dir=str(tmp_path))
        call = SimpleNamespace(name=_TOOL, input=args)
        assert review_before_writing(_REQUEST, {}, call, out, [spec], registry)
        handle = out["resume"]
        _, scope, state = svc.saved._saved[handle]
        code = state.preview_code
        assert code
    visits.clear()
    confirm = "确认生成文件 #" + code

    def decision(goal=confirm):
        context = {
            "conversation_messages": [
                {"role": "user", "content": _REQUEST},
                {"role": "user", "content": goal},
            ]
        }
        (tool,) = build_anthropic_tool_specs(
            registry, goal=goal, user_context=context, prefix_stable=False
        )
        # Realtime streaming calls also require a visible progress statement.
        schema = tool.input_schema
        schema["properties"]["public_update"] = {"type": "string"}
        if "public_update" not in schema["required"]:
            schema["required"].append("public_update")
        projected = first_collection_tools(goal, context, [tool], registry=registry)
        request = ModelRequest(
            model="demo",
            system_provider="openai",
            messages=[
                Message(role="system", content="stable agent instructions"),
                Message(role="user", content=_REQUEST),
                Message(role="user", content=goal),
            ],
            tools=projected,
            temperature=0.0,
            max_tokens=1200,
        )
        ctx = SimpleNamespace(
            stack=SimpleNamespace(executor=SimpleNamespace(registry=registry)),
            intent=SimpleNamespace(raw=goal, normalized_goal=goal),
            _intent_user_context=context,
            tool_specs=[tool],
            _active_tool_specs=projected,
            req=request,
            messages=request.messages,
            round_i=0,
            _completed_tool_count=0,
            _collection_choice=None,
            _saved_choice=None,
            _desktop_projection=False,
            _turn_orchestrator=None,
            _selection_only=True,
            _automation_steered=False,
            _selection_lost=False,
            _selection_retry=False,
            _round_convergence_mode=False,
            _todo_protocol_required=False,
            _code_change_task=False,
            _round_redirected=False,
            _round_timed_out=False,
            _round_model_budget_exceeded=False,
            round_tool_calls=[ToolCall(id="one", name=_TOOL, input={"resume": "last"})],
        )
        prepare_choice(ctx)
        assert ctx._saved_choice and unchanged(ctx)
        assert len(ctx.req.messages) == 2 and len(ctx.req.tools) == 1
        assert ctx.req.max_tokens <= 256 and not ctx.req.enable_thinking
        assert list(ctx.req.tools[0].input_schema["properties"]) == ["resume"]
        for secret in (code, handle, _URL, "monthly", "stable agent instructions"):
            assert secret not in ctx.req.model_dump_json()
        assert ctx.messages is request.messages and ctx.messages[-1].content == goal
        return ctx

    def finish(ctx, reason="stop"):
        ctx._saved_choice.finish(ctx.round_tool_calls, ModelResponse(text="", finish_reason=reason))

    def use(ctx):
        data = ctx.round_tool_calls[0].input.copy()
        assert data.pop("public_update") == "我会重新核对已保存的进度。"
        assert data == {**args, "resume": "last"}
        with pin_checkpoint(ctx._saved_choice.stamp):
            return svc.report(**data, sandbox_dir=str(tmp_path))

    with _session(tmp_path, "继续"):
        pending = decision("继续")
        finish(pending)
        assert bind_saved(pending)
        assert use(pending)["reason"] == "report_confirmation_required"
        assert not visits and not writes

    with _session(tmp_path, confirm):
        for flag in (
            "_round_timed_out",
            "_round_redirected",
            "_automation_steered",
            "_selection_lost",
            "_round_model_budget_exceeded",
        ):
            ctx = decision()
            finish(ctx)
            setattr(ctx, flag, True)
            assert not bind_saved(ctx), flag
        for patch in [
            {"input": {}},
            {"input": {"resume": "last", "goal": _GOAL}},
            {"input": {"resume": "last", "public_update": "Done"}},
            {"input": {"resume": handle}},
            {"arguments_error": "malformed"},
            {"name": "browser_research"},
        ]:
            ctx = decision()
            ctx.round_tool_calls[0] = ctx.round_tool_calls[0].model_copy(update=patch)
            finish(ctx)
            assert not bind_saved(ctx)
        for bad in (
            "missing",
            "length",
            "duplicate",
            "extra",
            "message",
            "tool",
            "goal",
            "call",
            "scope",
            "history",
        ):
            ctx = decision()
            if bad != "missing":
                finish(ctx, "length" if bad == "length" else "stop")
            if bad == "duplicate":
                finish(ctx)
            if bad == "extra":
                ctx.round_tool_calls *= 2
            if bad == "message":
                ctx.req.messages.pop()
            if bad == "tool":
                ctx.req.tools[0].input_schema["properties"].clear()
            if bad in ("message", "tool"):
                assert not unchanged(ctx)
            if bad == "goal":
                ctx.intent.raw = "继续"
            if bad == "call":
                ctx.round_tool_calls[0] = ctx.round_tool_calls[0].model_copy(update={"id": "new"})
            if bad == "scope":
                ctx.tool_specs[0].input_schema["properties"]["folder"]["enum"] = ["other"]
            if bad == "history":
                ctx._intent_user_context["conversation_messages"][0]["content"] = "a different task"
            assert not bind_saved(ctx), bad
        one = decision()
        finish(one)
        two = decision()
        finish(two)
        assert bind_saved(one)
        # A new handle for identical scope, progress, and displayed rows is
        # not the checkpoint which the model was offered. Exercise both races.
        svc.saved._saved.pop(handle)
        replacement = svc.saved.put(scope, state)
        assert not bind_saved(two)
        assert use(one)["reason"] == "checkpoint_missing_or_mismatch"
        assert replacement in svc.saved._saved and not visits and not writes
        fresh = decision()
        finish(fresh)
        assert bind_saved(fresh)
        assert use(fresh)["ok"]
        assert writes == [tmp_path / "monthly"]
        assert not use(fresh)["ok"] and len(writes) == 1
