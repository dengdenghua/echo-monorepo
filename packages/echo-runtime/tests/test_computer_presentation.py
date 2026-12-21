"""WPS handoff scope, planner, receipt and independent deck proof tests."""

from __future__ import annotations

import json
from dataclasses import asdict
from xml.sax.saxutils import escape

import pytest

from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    index_digest,
    record_index,
    validate_findings,
)
from runtime.execution.suckers.research_delivery import (
    SLIDES_FIRST,
    STANDARD,
    WRITER_FIRST,
    Delivery,
)
from runtime.execution.suckers.research_intent import (
    bind_presentation_scope,
    collection_goal,
    requests_slides,
)
from runtime.execution.suckers.windows_presentation_layout import HEIGHT, WIDTH, layout
from runtime.execution.suckers.windows_report_check import check_presentation
from runtime.execution.tool_engine.tool_protocol import normalize_tool_result
from runtime.sensing.model_router.models import ToolCall
from tests.test_computer_documents import _R, _XML, _make, _relations
from tests.test_computer_research import Answers

_URL = "https://catalog.test/cards/"
_GOAL = "分别比较“Art”和“History”栏目各自价格最低的 1 本书。"
_ORDER = "用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 reading 文件夹。"
_PLAN = Inquiry(("Art", "History"), 1, "price", "lowest")
_ROWS = [
    Finding("Art", "First book", "Paper", _URL + "1", "5.00", "USD"),
    Finding("History", "Other book", "Hardbound", _URL + "2", "10.00", "USD"),
]
_TOOL = "browser_office_report"
_DELIVERY = Delivery(SLIDES_FIRST, "lowest")


@pytest.mark.parametrize("order", [None, SLIDES_FIRST, WRITER_FIRST])
def test_late_cancellation_requires_all_apps_in_order_and_verified_count(order):
    from runtime.evals._computer_host import _cancelled_handoff

    steps = [
        {"action": "collect", "records": 2},
        {"action": "collect", "records": 3},
        {"action": "read_back_rows", "rows": 5},
    ]
    slides = bool(order)

    def check():
        return _cancelled_handoff(steps, before_publish=True, slides=slides)

    assert not check() and _cancelled_handoff(steps, before_publish=False, slides=slides)
    for app in (order or ("sheet", "writer"))[1:]:
        if app == "writer":
            steps.extend([{"action": "start_writer"}, {"action": "export_pdf"}])
        else:
            steps.extend([{"action": "start_slides"}, {"action": "save_slides", "pages": 2}])
    assert not check()
    steps.append(
        {
            "action": "verify_four_files" if slides else "verify_three_files",
            "files": 4 if slides else 3,
        }
    )
    assert check()
    steps[2]["rows"] = 4
    assert not check()
    steps[2]["rows"] = 5
    steps[-1]["files"] = 1
    assert not check()
    steps[-1]["files"] = 4 if slides else 3
    del steps[-2]
    assert not check()


def test_permission_revoked_during_last_destination_check_never_renames(tmp_path, monkeypatch):
    import sys
    from types import SimpleNamespace

    from runtime.execution.suckers import windows_report as office

    inspected = []
    initialized = []
    com = SimpleNamespace(
        CoInitializeEx=lambda _: initialized.append(True),
        CoUninitialize=lambda: initialized.pop(),
        COINIT_APARTMENTTHREADED=2,
    )
    monkeypatch.setitem(sys.modules, "pythoncom", com)
    target = tmp_path / "delivery"
    original = office.destination

    def inspect(root, name):
        result = original(root, name)
        inspected.append(True)
        return result

    def workbook(stage, rows, *_):
        (stage / STANDARD[0]).write_bytes(b"sheet")
        return rows

    def document(stage, *_):
        for name in STANDARD[1:]:
            (stage / name).write_bytes(b"document")

    monkeypatch.setattr(office, "destination", inspect)
    monkeypatch.setattr(office, "require_office", lambda _: None)
    monkeypatch.setattr(office, "_spreadsheet", workbook)
    monkeypatch.setattr(office, "_document", document)
    monkeypatch.setattr(office, "verify_report", lambda *a, **k: dict.fromkeys(STANDARD, "checked"))
    log = RunLog(lambda: len(inspected) == 2)
    with pytest.raises(ResearchStop, match="permission_revoked") as stop:
        office.write_report(target, _PLAN, _ROWS, "wps", log)
    assert stop.value.status == "cancelled"
    assert not initialized and len(inspected) == 2 and not list(tmp_path.iterdir())
    assert log.events[-1]["action"] == "verify_three_files"


@pytest.mark.parametrize(
    "sentence,expected",
    [
        (_ORDER, True),
        ("Use WPS to create a workbook, a brief, PDF and PPTX.", True),
        ("用 WPS 生成表格、简报、PDF 和幻灯片。", True),
        ("用 WPS 生成XLSX、DOCX、PDF和PPTX。", True),
        ("请用 WPS 制作 PPTX、表格、调研简报和 PDF，放进新建的 slides 文件夹。", True),
        ("用 WPS 生成表格、简报、PDF 和 PPTX。现在不想做幻灯片。", False),
        ("用 WPS 生成表格、简报、PDF 和 PPTX 用法说明。", False),
        ("提取表格、简报和 PDF 的用法。用 WPS 生成 PPTX。", False),
        ("用 WPS 生成表格、简报、PDF 和 PPTX，别写入文件。", False),
        ("Use WPS to create a workbook, a report, PDF and PPTX. Never create slides.", False),
        ("用 WPS 生成表格、简报和 PDF，放进 PPTX 文件夹。", False),
        ("用 WPS 生成表格、简报和 PDF。不要生成 PPTX。", False),
        ("不要用 WPS 生成表格、简报、PDF 和 PPTX。", False),
        ("使用 WPS 生成表格、简报和 PDF，解释 PPTX 的意思。", False),
        ("用 WPS 生成表格、简报、PDF 和 PPTX。取消演示文稿。", False),
        ("用 WPS 生成 PPTX。", False),
        ("用 Microsoft Office 生成表格、简报、PDF 和 PPTX。", False),
        ("Use WPS to create a workbook, a brief and PDF without PPTX.", False),
    ],
)
def test_extra_wps_application_requires_a_positive_request(sentence, expected):
    original = _URL + " " + _GOAL + " " + sentence
    assert requests_slides(original) == expected
    schema = {"properties": {"slides": {"type": "boolean"}, "url": {"type": "string"}}}
    bind_presentation_scope(schema, original)
    assert schema["properties"]["url"] == {"type": "string"}
    if expected:
        assert schema["required"] == ["slides"]
        assert schema["properties"]["slides"]["enum"] == [True]
    else:
        assert "slides" not in schema["properties"]


@pytest.mark.parametrize(
    "asked,flag", [(True, False), (False, True), (True, 1), (True, None), (True, True)]
)
def test_report_grant_matches_exact_requested_file_set(tmp_path, asked, flag):
    full = (
        _URL
        + " "
        + _GOAL
        + " "
        + (_ORDER if asked else _ORDER.replace("、PDF 和 PPTX 演示文稿", "和 PDF"))
    )
    boundary = create_host_execution_boundary(
        task_id="deck",
        thread_id="deck",
        goal=full,
        timeout_s=60,
        metadata={"_artifact_output_root": str(tmp_path)},
    )
    with execution_request_scope(boundary.request):

        def proposed():
            return collection_goal(
                "open a different site",
                url=_URL,
                office=True,
                engine="wps",
                folder="reading",
                resume=None,
                slides=flag,
            )

        if flag is True and asked:
            assert proposed() == _GOAL
        else:
            with pytest.raises(ResearchStop, match="presentation_scope_mismatch"):
                proposed()


@pytest.mark.parametrize("order", [SLIDES_FIRST, WRITER_FIRST])
def test_model_orders_real_deliverables_and_cannot_supply_unverified_numbers(order):
    decision = {"apps": list(order), "focus": "lowest"}
    router = Answers(
        {**decision, "total": "12000"},
        {**decision, "apps": ["slides", "writer", "sheet"]},
        decision,
    )
    log = RunLog(lambda: False)
    plan = ResearchPlanner(router, "unit").delivery(_GOAL, _PLAN, log)
    assert plan.apps == order and plan.focus == "lowest"
    assert log.model_calls == 3
    assert plan.files[0] == "data.xlsx" and len(plan.files) == 4
    assert plan.files.index("brief.docx") + 1 == plan.files.index("brief.pdf")
    assert all(
        "First book" not in content and "https" not in content for content in router.messages
    )
    with pytest.raises(ValueError):
        Delivery.parse({**decision, "focus": "highest"}, _PLAN)


@pytest.mark.parametrize("app", ["writer", "slides", "invalid"])
def test_retry_replans_sequence_for_a_fixed_summary_without_repairing_bad_fields(app):
    from dataclasses import replace

    from runtime.execution.suckers.research_contract import ResearchStop

    only_count = replace(_PLAN, kind="number")
    invalid = {"apps": ["sheet", "writer", "slides"], "focus": "untrusted old headline"}
    fresh = {"next": app, "focus": "count"}
    router = Answers(invalid, {**fresh, "total": 9500}, fresh)
    log = RunLog(lambda: False)
    planner = ResearchPlanner(router, "unit")
    if app == "invalid":
        with pytest.raises(ResearchStop, match="invalid_model_plan"):
            planner.delivery(_GOAL, only_count, log)
    else:
        result = planner.delivery(_GOAL, only_count, log, review=True)
        assert result == Delivery(
            WRITER_FIRST if app == "writer" else SLIDES_FIRST, "count", review=True
        )
    assert (
        log.model_calls == 3 and sum(e["action"] == "alternate_selection" for e in log.events) == 1
    )
    assert all("untrusted old headline" not in msg and "9500" not in msg for msg in router.messages)


@pytest.mark.parametrize("invalid", [None, True, ["apps", "focus"], {"apps": True, "focus": []}])
def test_malformed_delivery_does_not_crash_receipt_verification(invalid):
    with pytest.raises(ValueError, match="choose_app_order_and_focus"):
        Delivery.parse(invalid, _PLAN)


def _receipt(slides):
    files = _DELIVERY.files if slides else STANDARD
    plan = asdict(_PLAN)
    details = {
        "folder": "reading",
        "files": {n: "a" * 64 for n in files},
        "rows": 2,
        "topics": 2,
        "sha256": validate_findings(_PLAN, _ROWS),
    }
    if slides:
        details["delivery"] = _DELIVERY.data()
    details["index_sha256"] = index_digest(plan, details, record_index(_ROWS))
    return dict(
        ok=True,
        status="success",
        plan=plan,
        model_calls=1,
        records=[r.as_dict() for r in _ROWS],
        verification={
            "kind": "office_report",
            "code": "report_verified",
            "verified": True,
            "details": details,
        },
    )


@pytest.mark.parametrize("slides", [True, False])
def test_gateway_does_not_substitute_three_or_four_output_receipts(slides):
    expected = _receipt(slides)
    assert has_verified_outcome(_TOOL, expected)
    call = ToolCall(name=_TOOL, id="test", input={"slides": slides})
    assert not normalize_tool_result(call, expected).is_error
    mismatch = normalize_tool_result(call, _receipt(not slides))
    assert mismatch.is_error and not json.loads(mismatch.rendered)["ok"]
    details = expected["verification"]["details"]
    if slides:
        del details["files"]["brief.pptx"]
    else:
        details["files"]["brief.pptx"] = "a" * 64
    details["index_sha256"] = index_digest(expected["plan"], details, record_index(_ROWS))
    assert not has_verified_outcome(_TOOL, expected)


def _sample_deck(path, change=""):
    digest = validate_findings(_PLAN, _ROWS)
    parts = {}
    slides = layout(_PLAN, _ROWS, digest, _DELIVERY)
    nums = list(range(1, len(slides) + 1))
    refs = "".join(
        f'<p:sldId id="{255 + i}" r:id="rId{i}"/>'
        for i in (nums[::-1] if change == "order" else nums)
    )
    pns = _XML + "presentationml/2006/main"
    ans = _XML + "drawingml/2006/main"
    parts["ppt/presentation.xml"] = (
        f'<p:presentation xmlns:p="{pns}" xmlns:r="{_R}"><p:sldIdLst>{refs}</p:sldIdLst><p:sldSz cx="{WIDTH * 12700}" cy="{HEIGHT * 12700}"/></p:presentation>'
    )
    parts["ppt/_rels/presentation.xml.rels"] = _relations(
        *[("slide", f"slides/slide{i}.xml") for i in nums]
    )
    for i, items in enumerate(slides, 1):
        body = []
        for j, box in enumerate(items):
            color = box.color
            width = box.w
            if i == 1 and color == "75E2CD" and not box.text:
                if change == "chart":
                    width += 30
                if change == "color":
                    color = "FFFFFF"
            txt = escape(box.text)
            if change == "price":
                txt = txt.replace("5.00", "9.00")
            hidden = ' hidden="1"' if change == "hidden_shape" and box.text else ""
            flip = ' flipH="1"' if change == "flip" else ""
            alpha = '<a:alpha val="0"/>' if change == "opacity" else ""
            if box.text and change == "contrast":
                color = "0A2D38"
            fill = f'<a:solidFill><a:srgbClr val="{color}">{alpha}</a:srgbClr></a:solidFill>'
            bg = "<a:noFill/>" if box.text else fill
            size = 100 if change == "tiny" else round(box.size * 100)
            align = "r" if box.right else "l"
            body.append(
                f'<p:sp><p:nvSpPr><p:cNvPr id="{j + 1}"{hidden}/></p:nvSpPr><p:spPr>'
                f'<a:xfrm{flip}><a:off x="{round(box.x * 12700)}" y="{round(box.y * 12700)}"/><a:ext cx="{round(width * 12700)}" cy="{round(box.h * 12700)}"/></a:xfrm>'
                f'{bg}</p:spPr><p:txBody><a:bodyPr/><a:p><a:pPr algn="{align}"/>'
                f'<a:r><a:rPr sz="{size}" b="{int(box.bold)}">{fill}</a:rPr>'
                f"<a:t>{txt}</a:t></a:r></a:p></p:txBody></p:sp>"
            )
        if change == "shape":
            body.pop()
        show = ' show="0"' if change == "hidden" else ""
        parts[f"ppt/slides/slide{i}.xml"] = (
            f'<p:sld xmlns:p="{pns}" xmlns:a="{ans}"{show}><p:cSld><p:spTree>{"".join(body)}</p:spTree></p:cSld></p:sld>'
        )
    if change == "external":
        parts["ppt/slides/_rels/slide2.xml.rels"] = (
            '<Relationships><Relationship TargetMode="External" Target="http://invalid.test"/></Relationships>'
        )
    if change == "extra":
        parts["ppt/slides/slide99.xml"] = parts["ppt/slides/slide1.xml"]
    _make(path, "ppt/presentation.xml", "presentationml.presentation", parts)
    return digest


@pytest.mark.parametrize(
    "defect",
    [
        "",
        "price",
        "order",
        "chart",
        "color",
        "opacity",
        "contrast",
        "tiny",
        "flip",
        "shape",
        "hidden",
        "hidden_shape",
        "extra",
        "external",
    ],
)
def test_slide_geometry_labels_totals_order_and_links_are_checked(tmp_path, defect):
    path = tmp_path / "deck.pptx"
    digest = _sample_deck(path, defect)
    if not defect:
        check_presentation(path, _ROWS, digest, _PLAN, _DELIVERY)
    else:
        with pytest.raises(ResearchStop):
            check_presentation(path, _ROWS, digest, _PLAN, _DELIVERY)


@pytest.mark.parametrize("order", ["highest", "lowest"])
def test_single_measure_presentation_can_show_the_leading_result_without_accepting_model_data(
    order,
):
    from dataclasses import replace

    from runtime.execution.suckers.research_contract import table_row, validate_findings
    from runtime.execution.suckers.shortlist_evidence import annotate, ranking
    from tests.test_computer_shortlist_evidence import ROOT, _count_plan

    draft, _ = _count_plan(order, limit=7)
    headers = ["Description", "Area", "Station", "Platforms"]
    raw = [
        table_row(
            "Station",
            headers,
            ["EXTRA " * 30 + "Source", str(i), "Terminal " + str(i), str(130 + i)],
            ROOT,
        )
        for i in range(9)
    ]
    plan = annotate(draft, raw, "")
    rows = ranking(plan, raw)[0][:7]
    digest = validate_findings(plan, rows)
    assert Delivery.choices(plan) == ("leader", "count")
    assert all(
        "leader" not in Delivery.choices(other)
        for other in (
            replace(plan, shortlist_basis=()),
            replace(plan, shortlist_basis=(4,)),
            replace(plan, metric_section="District"),
            replace(plan, rank_omitted=3),
            replace(plan, shortlist_notes=("linked",)),
        )
    )
    decision = {"apps": list(WRITER_FIRST), "focus": "leader"}
    router = Answers({**decision, "title": "unverified"}, {"next": "slides", "focus": "leader"})
    log = RunLog(lambda: False)
    result = ResearchPlanner(router, "unit").delivery(
        "Pick seven stations.", plan, log, review=True
    )
    assert result.focus == "leader" and result.apps == SLIDES_FIRST and result.review
    assert not any("Terminal" in v or "unverified" in v for v in router.messages)
    with pytest.raises(ValueError):
        Delivery.parse({**decision, "value": "3000"}, plan)
    with pytest.raises(ValueError):
        Delivery.parse({**decision, "focus": "random"}, plan)

    pages = layout(plan, rows, digest, result)
    assert len(pages) == 3
    hero = [b.text for b in pages[0] if b.text]
    assert ("由低到高" if order == "lowest" else "由高到低") in " ".join(hero)
    assert hero.count(dict(rows[0].fields)["Platforms"]) == 2
    assert plan.shortlist[0] in hero
    assert "EXTRA" not in str(pages)
    for i, row in enumerate(rows):
        page = pages[1 + i // 5]
        labels = [b.text for b in page if b.text]
        record = dict(row.fields)
        assert f"R{i + 1:03d}" in labels
        assert record["Station"] in labels and record["Platforms"] in labels
    for page in pages:
        for i, box in enumerate(page):
            assert 0 <= box.x < box.x + box.w <= WIDTH and 0 <= box.y < box.y + box.h <= HEIGHT
            for other in page[i + 1 :]:
                assert not (
                    box.text
                    and other.text
                    and max(box.x, other.x) < min(box.x + box.w, other.x + other.w)
                    and max(box.y, other.y) < min(box.y + box.h, other.y + other.h)
                )


def test_six_topics_do_not_mix_records_or_leave_the_slide_bounds():
    plan = Inquiry(("A", "B", "C", "D", "E", "F"), 5, "price", "lowest")
    rows = [
        Finding(t, f"{t} item {j}", f"Details {j}", _URL + t, str(j) + ".00", "USD")
        for t in plan.topics
        for j in (1, 2, 3, 4, 5)
    ]
    slides = layout(plan, rows, validate_findings(plan, rows), Delivery(WRITER_FIRST, "total"))
    assert len(slides) == 7
    assert any(b.text == "90.00" for b in slides[0])
    for i, page in enumerate(slides[1:]):
        values = [b.text for b in page]
        assert all(f"{plan.topics[i]} item {j}" in values for j in (1, 2, 3, 4, 5))
        assert all(f"R{j:03d}" in values for j in range(i * 5 + 1, (i + 1) * 5 + 1))
    for page in slides:
        for b in page:
            assert 0 <= b.x < b.x + b.w <= WIDTH and 0 <= b.y < b.y + b.h <= HEIGHT
