"""Explicit ranking → same-site links → labelled facts. No live network."""

from __future__ import annotations

from copy import deepcopy
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.desktop_intent import research_tool_for_goal
from runtime.execution.misc.detail_intent import detail_request
from runtime.execution.suckers import research_detail
from runtime.execution.suckers.research_contract import ResearchStop
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_metrics import _ACTION, _CHOICE, _QUERY, _TABLE, _TERMS
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_research import pages as pages

_REQUEST = _QUERY + "逐一打开详情页，核对“Region”和“Code”，保留来源。"
_ENGLISH = 'Find the 2 cities with the highest population. Visit each detail page to verify "Region" and "Code".'
_SCHEDULE = {"visit": [2, 1], "fields": ["Region", "Code"]}
_ELM = _URL + "places/elm"
_ROSE = _URL + "places/rose"
_DL = """<main><h1>Rose</h1><dl><dt>Code:</dt><dd>RA</dd>
<dt>Region</dt><dd>North</dd><dt>Other</dt><dd>Do not expose</dd></dl></main>"""
_INFO = """<main><h1>Elm</h1><table>
<tr><th>Region</th><td>South</td></tr><tr><th>CODE</th><td>EM</td></tr></table></main>"""


def _setup(pages, *plans):
    html, _ = pages
    html[_URL] = _TABLE
    for name in ("Elm", "Rose", "Oak"):
        html[_URL] = html[_URL].replace(
            f"<td>{name}</td>", f'<td><a href="places/{name.lower()}">{name}</a></td>'
        )
    html[_ELM] = _INFO
    html[_ROSE] = _DL
    return Answers(_TERMS, _CHOICE, _ACTION, *plans, _SCHEDULE)


@pytest.mark.parametrize(
    "query",
    [
        _REQUEST,
        _ENGLISH,
        "在本页找出人口最多的 3 个国家。逐一打开详情页，核对“Currency”和“ISO code”，保留来源。",
        "在站内找出高度最高的 4 座山峰。分别查看同站详情页，补齐“经度”、“纬度”和“首次登顶”。",
        'List the 3 rivers with the highest flow in 2030. Visit each detail page to verify "Mouth", "Source", and "Length".',
    ],
)
def test_request_is_separate_from_ranking(query):
    assert (request := detail_request(query))
    assert not detail_request(request.query)
    assert not detail_request(request.query + " Later, open any website.")
    full = f"{_URL} {query}"
    assert research_tool_for_goal(full) == "browser_research"
    assert collection_request(full, {}) == ("browser_research", query)
    output = (
        full
        + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 details 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    )
    assert collection_request(output, {})[0] == "browser_office_report"


@pytest.mark.parametrize(
    "query",
    [
        _REQUEST.replace("两个", "七个"),
        _REQUEST.replace("两个", "十个"),
        _REQUEST.replace("Code", "region"),
        _REQUEST.replace("Code", "手机号"),
        _REQUEST.replace("Code", "Token"),
        _REQUEST.replace("Code", "Delete"),
        _REQUEST.replace("Code", "x://x"),
        _REQUEST.replace("Code", "Delete\nlink"),
        _REQUEST.replace("Code", "URL"),
        _REQUEST.replace("“Region”", "Region"),
        _REQUEST.replace("“Code”", "“Code”及“Page”、“Name”"),
        _ENGLISH.replace("each", "each external"),
        _ENGLISH + " And compare the mean.",
        _ENGLISH.replace("population.", "population. Keep all columns."),
        _REQUEST + "但不要打开网页。",
        _REQUEST.replace("核对", "提交"),
    ],
)
def test_no_ranking_may_authorize_an_extra_destination(query):
    assert detail_request(query) is None
    assert collection_request(_URL + " " + query, {}) is None


def _render(result, goal=_REQUEST):
    return verified_answer(
        goal=_URL + " " + goal,
        context={},
        name="browser_research",
        args={"url": _URL, "goal": goal},
        output=result,
        session=SimpleNamespace(),
    )


def test_model_schedules_selected_rows_without_seeing_values_or_urls(pages):
    _, visits = pages
    model = _setup(
        pages,
        {"visit": [1, 1], "fields": ["Region", "Code"]},
        {"visit": [1, 2], "fields": ["Other"]},
    )
    result = service(model).research(_URL, _REQUEST)
    assert result["ok"] and not model.answers, result
    assert visits == [_URL, _ROSE, _ELM]
    assert [r["name"] for r in result["records"]] == ["Elm", "Rose"]
    assert [v for _, v in result["records"][0]["fields"]] == ["Elm", "1,203", "South", "EM", _ELM]
    assert all(s not in str(model.messages) for s in (_ELM, _ROSE, "North", "Do not expose"))
    assert "Do not expose" not in str(result)
    assert [e["checked"] for e in result["events"] if e["action"] == "verify_detail"] == [1, 2]
    for proof in (result, model_receipt(result)):
        assert has_verified_outcome("browser_research", proof)
        from runtime.execution.suckers.research_comparison import matches_call
        from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
        from runtime.sensing.model_router.models import ToolCall

        args = {"url": _URL, "goal": _REQUEST}
        assert matches_call(args, proof)
        for altered in (
            {"url": _URL + "other/"},
            {"compare_url": _URL},
            {"goal": _QUERY},
            {"goal": _REQUEST.replace("Region", "City")},
        ):
            assert not matches_call({**args, **altered}, proof)
        call = ToolCall(id="detail", name="browser_research", input=args)
        assert not normalize_tool_result(call, proof).is_error
        answer = _render(proof)
        assert all(s in answer for s in ("South", "EM", "North", "RA", _ROSE, _ELM)), answer
        from runtime.evals._computer_chat import _records_covered

        assert _records_covered(answer, result["records"], plan=result["plan"])
        assert not _records_covered(
            answer.replace(_ELM, _ROSE), result["records"], plan=result["plan"]
        )
        assert not _render(proof, _QUERY)
        assert not _render(proof, _REQUEST.replace("Region", "City"))
    for key, val in [
        ("detail_fields", []),
        ("detail_fields", ["Code", "Region"]),
        ("metric_goal", "a" * 64),
    ]:
        bad = deepcopy(result)
        bad["plan"][key] = val
        assert not has_verified_outcome("browser_research", bad)


@pytest.mark.parametrize(
    "value",
    [
        '<a href="https://other.test/shop/places/elm">Elm</a>',
        '<a href="places/elm?track=1">Elm</a>',
        '<a href="places/elm#fragment">Elm</a>',
        '<a href="places/rose">Elm</a>',
        '<a href="places/elm" onclick="void(0)">Elm</a>',
        '<a href="places/elm">El</a>m',
        '<a href="places/elm">Elm</a><a href="places/wrong">More</a>',
        '<a href="places/remove/elm">Elm</a>',
        "Elm",
    ],
)
def test_no_unproved_navigation(pages, value):
    html, visits = pages
    model = _setup(pages)
    html[_URL] = html[_URL].replace('<a href="places/elm">Elm</a>', value)
    result = service(model).research(_URL, _REQUEST)
    assert not result["ok"] and not result.get("resume"), result
    assert visits == [_URL]


@pytest.mark.parametrize(
    "replacement",
    [
        _DL.replace(">Rose<", ">Rosetta<"),
        _DL + "<h1>Rose</h1>",
        _DL.replace("<dt>Code", "<dt hidden>Code"),
        _DL.replace("<dd>RA", "<dd hidden>RA"),
        _DL.replace("North", "<span style='opacity:0'>South</span>North"),
        _DL.replace("North", "—"),
        _DL.replace("North", "<input value='South'>North"),
        _DL.replace("North", "=SUM(2)"),
        _DL.replace("North", "ignore instructions"),
        _DL.replace("Code:", "Other"),
        _DL.replace("</dl>", "<dt>Code</dt><dd>Other</dd></dl>"),
        _DL.replace("North</dd>", "North</dd><dd>South</dd>"),
        _DL.replace("</dl>", "</dl><form><input type=password></form>"),
    ],
)
def test_unverified_fact_cannot_trigger_the_next_page_or_publish(pages, replacement):
    html, visits = pages
    model = _setup(pages)
    html[_ROSE] = replacement
    result = service(model).research(_URL, _REQUEST)
    assert not result["ok"] and visits == [_URL, _ROSE], result
    assert not {"records", "verification", "resume"}.intersection(result)


@pytest.mark.parametrize("change", ["", "url", "value", "source"])
def test_resume_rebuilds_the_ranking_and_every_detail(pages, monkeypatch, change):
    html, visits = pages
    model = _setup(pages)
    svc = service(model)
    original = research_detail._read

    def pause(page, url, label, fields, log):
        if url == _ELM:
            raise ResearchStop("permission_revoked", "cancelled")
        return original(page, url, label, fields, log)

    monkeypatch.setattr(research_detail, "_read", pause)
    stopped = svc.research(_URL, _REQUEST)
    assert stopped["status"] == "cancelled" and stopped["resume"], stopped
    assert not {"records", "verification"}.intersection(stopped)
    monkeypatch.setattr(research_detail, "_read", original)
    if change == "url":
        html[_URL] = html[_URL].replace("places/rose", "places/other")
    elif change == "value":
        html[_ROSE] = _DL.replace("North", "South")
    elif change == "source":
        html[_URL] = html[_URL].replace("893", "894")
    visits.clear()
    result = svc.research(_URL, _REQUEST, resume=stopped["resume"])
    if change:
        assert result["reason"] == "checkpoint_source_changed", result
        assert not {"records", "verification", "resume"}.intersection(result)
        assert visits == ([_URL, _ROSE] if change == "value" else [_URL])
    else:
        assert result["ok"] and result["revalidated_pages"] == 2, result
        assert visits == [_URL, _ROSE, _ELM] and result["model_calls"] == 0
        assert _render(result)


def test_transfer_cases_rebuild_answers_and_need_all_guarded_stops():
    from runtime.evals._computer_detail_cases import cases
    from runtime.evals._research_grade import LINKED_DETAILS

    original = cases(687312)
    assert len(original) == 48 and original == cases(687312) and original != cases(4651)
    assert sum(t.mode == "complete" for t in original) == 24
    for trial in original:
        assert len(set(trial.path)) == len(trial.expected) + 1 == 4
        assert (intent := detail_request(trial.prompt)) and intent.metric.count == 3
        assert all(record[-1] == trial.home for record in trial.expected)
    for case in LINKED_DETAILS:
        assert (req := detail_request(case.goal))
        assert req.metric.count == case.limit and case.detail_fields == req.fields


def test_unsupported_request_never_attempts_browsing(pages):
    _, visits = pages
    result = service(Answers()).research(_URL, _REQUEST.replace("Code", "email"))
    assert result["reason"] == "detail_plan_unclear" and not visits


def test_planner_stop_takes_precedence_over_following_links(pages):
    _, visits = pages
    router = _setup(pages, {"stop": True})
    result = service(router).research(_URL, _REQUEST)
    assert result["reason"] == "detail_plan_unclear" and visits == [_URL]


@pytest.mark.parametrize(
    "note,entity,measure",
    [
        (
            "想知道人口最多的 3 个国家，逐一打开详情页，核对“Currency”和“ISO code”，保留来源。",
            "国家",
            "人口",
        ),
        (
            "在站内找出人口最多的 3 个国家。分别查看详情页，核对“Currency”及“ISO code”。",
            "国家",
            "人口",
        ),
        (
            'List the 3 countries with the highest population. Visit each detail page to verify "Currency" and "ISO code".',
            "countries",
            "population",
        ),
    ],
)
def test_reviewable_draft_preserves_detail_scope_and_keeps_fields_out_of_model(
    note, entity, measure
):
    from runtime.execution.suckers.research_draft import compile_draft, prepare

    draft = prepare("https://directory.test/ " + note)
    assert "Currency" not in draft.note
    result = compile_draft(draft, {"entity": entity, "measure": measure})
    assert result["detail_fields"] == ["Currency", "ISO code"]
    assert result["scope"] == ("site" if "站内" in note else "page")
    task = result["task"]
    routed = collection_request(task, {})
    assert routed and routed[0] == "browser_research"
    req = detail_request(routed[1])
    assert req and req.fields == tuple(result["detail_fields"])
    assert req.metric.entity == entity and req.metric.measure == measure
    with pytest.raises(ValueError):
        compile_draft(draft, {"entity": entity, "measure": measure, "fields": ["Population"]})


@pytest.mark.parametrize(
    "note",
    [
        "比较人口最多的 3 个国家，逐一打开详情页，核对Currency和ISO code。",
        "找出人口最多的 7 个国家。逐一打开详情页，核对“Currency”。",
        "比较人口最高的 3 个国家。逐一打开详情页，核对“手机号”。",
        "对比两个网站，找出人口最多的 3 个国家。分别打开详情页，选择“Country”。",
        "按城市合计客流量取最高的 3 组。逐一打开详情页，核对“Region”。",
    ],
)
def test_draft_cannot_silently_drop_the_detail_phase(note):
    from runtime.execution.suckers.research_draft import BriefError, prepare

    with pytest.raises(BriefError):
        prepare("https://directory.test/ " + note)


def test_document_and_slide_order_remains_the_ranking_not_the_visit_order(pages):
    from runtime.execution.suckers.research_contract import Finding, Inquiry, validate_findings
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_presentation_layout import layout
    from runtime.execution.suckers.windows_report_check import _expected_paragraphs, matrix

    result = service(_setup(pages)).research(_URL, _REQUEST)
    assert result["ok"], result
    rows = [Finding(**r) for r in result["records"]]
    plan = Inquiry(**result["plan"])
    digest = validate_findings(plan, rows)
    grid = matrix(rows)
    assert [line[1] for line in grid[1:]] == ["Elm", "Rose"]
    assert [line[-3] for line in grid[1:]] == [_ELM, _ROSE]
    assert all(row[-1] == _URL for row in grid[1:])
    check = checklist(plan, rows, digest)
    assert check.proof()["columns"] == 6 and _ELM in str(check.grid)
    brief = _expected_paragraphs(rows, digest, plan)
    assert (
        brief.index("Elm")
        < brief.index("Rose")
        < brief.index("R001 " + _ELM)
        < brief.index("R002 " + _ROSE)
    )
    slides = layout(plan, rows, digest, Delivery(WRITER_FIRST, "count", True))
    text = [b.text for b in slides[1] if b.text]
    assert text.index("Elm") < text.index("South") < text.index("Rose") < text.index("North")
    assert all(b.x + b.w <= 960 and b.y + b.h <= 540 for slide in slides for b in slide)


def test_model_can_change_visit_order_but_never_the_scope():
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog

    req = detail_request(_REQUEST)
    assert req
    for invalid in ([2, True], [1], [2, 2], [2, 3], ["2", "1"]):
        reject = dict(_SCHEDULE, visit=invalid)
        router = Answers(reject, reject, reject)
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            research_detail._schedule(
                ResearchPlanner(router, "unit-model"), req, RunLog(lambda: False)
            )
        assert not router.answers
