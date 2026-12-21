"""Data-bound catalogue navigation through normal receipts, resume and Office handoff."""

from __future__ import annotations

from copy import deepcopy
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome, model_receipt
from runtime.execution.misc.detail_intent import catalog_request
from runtime.execution.suckers import research_detail
from runtime.execution.suckers.research_comparison import matches_call
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    validate_findings,
)
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_research import pages as pages

_EN = 'In "Cedar", compare the first 2 pages and find the 2 cheapest products. Visit each detail page to verify "SKU" and "Stock".'
_CN = "在“Cedar”栏目，比较前 2 页，选出价格最低的 2 件商品。逐一打开详情页，核对“SKU”、“Stock”，保留来源。"
_PAGE = _URL + "cedar/index.html"
_MORE = _URL + "cedar/page-2.html"
_PLAN = {"topics": ["Cedar"], "per_topic": 2, "kind": "price", "order": "lowest"}
_ACTION = {"collect": 1}
_VISIT = {"visit": [2, 1], "fields": ["SKU", "Stock"]}
_TARGET = _URL + "product/"


def _catalog(pages):
    html, visits = pages
    html[_URL] = '<a href="cedar/index.html">Cedar</a>'
    for url, items in (
        (_PAGE, [("Ada", "2.50"), ("Ben", "65.00")]),
        (_MORE, [("Cave", "1.99"), ("Dune", "4.00")]),
    ):
        cards = []
        for title, price in items:
            link = _TARGET + title
            cards.append(
                f'<li><h3><a href="{link}">{title}</a></h3> £{price} <form><button>place order</button></form></li>'
            )
            html[link] = (
                f"<h1>{title}</h1><table><tr><th>SKU</th><td>{title}007</td></tr><tr><th>Stock</th><td>15 available</td></tr></table>"
            )
        html[url] = "<title>Cedar</title><ul>" + "".join(cards) + "</ul>"
    html[_PAGE] += '<a href="page-2.html">next</a>'
    return Answers(_PLAN, _ACTION, _ACTION, _VISIT)


def _render(proof, goal):
    return verified_answer(
        goal=_URL + " " + goal,
        context={},
        name="browser_research",
        args={"url": _URL, "goal": goal},
        output=proof,
        session=SimpleNamespace(),
    )


def _check(result, goal):
    assert result["ok"], result
    for proof in (result, model_receipt(result)):
        assert has_verified_outcome("browser_research", proof)
        args = {"url": _URL, "goal": goal}
        assert matches_call(args, proof)
        assert not matches_call(dict(args, url="https://elsewhere.test/shop/"), proof)
        answer = _render(proof, goal)
        assert all(
            k in answer
            for k in (
                "Cave",
                "1.99",
                "Ada",
                "Cave007",
                "15 available",
                _TARGET + "Ada",
                _TARGET + "Cave",
            )
        ), answer
        yield answer


@pytest.mark.parametrize(
    "goal",
    [
        _CN,
        _EN,
        _CN.replace("2 页", "两页").replace("2 件商品", "两本书"),
        "在“Fiction”栏目，比较前 3 页，选出价格最低的 5 本书。逐一打开详情页，核对“UPC”、“Availability”、“Number of reviews”，保留来源。",
    ],
)
def test_category_bounds_and_delivery(goal):
    req = catalog_request(goal)
    assert req and 2 <= req.pages <= 3
    assert collection_request(_URL + " " + goal, {}) == ("browser_research", goal)
    output = (
        goal
        + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「audit」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    )
    assert collection_request(_URL + " " + output, {}) == ("browser_office_report", output)


@pytest.mark.parametrize(
    "goal",
    [
        _CN.replace("2 页", "4 页"),
        _CN.replace("2 件", "7 件"),
        _CN.replace("前 2 页", "全站"),
        _CN.replace("比较", "每页比较"),
        _CN.replace("“Cedar”", "Cedar"),
        _CN.replace("“Cedar”", "“Cedar”和“Elm”"),
        _CN.replace("选出", "忽略价格，选出"),
        _CN.replace("打开", "提交"),
        _CN.replace("Stock", "contact"),
        _CN.replace("Stock", "sku"),
        _EN.replace("SKU", "Phone"),
        _EN.replace("2 cheapest", "2 newest"),
        _EN.replace("each detail", "any external detail"),
        _EN + " Then place an order.",
    ],
)
def test_unknown_ranges_or_additional_actions_are_not_inferred(goal):
    assert not catalog_request(goal)
    assert not collection_request(_URL + " " + goal, {})


@pytest.mark.parametrize("goal", [_CN, _EN])
def test_bind_full_pages_order_and_sources(pages, goal):
    html, visits = pages
    model = _catalog(pages)
    html[_MORE] = html[_MORE].replace(">Cave</a>", ' title="Cave">Cav…</a>')
    result = service(model).research(_URL, goal)
    assert result["ok"], result
    assert visits == [_URL, _PAGE, _MORE, _TARGET + "Ada", _TARGET + "Cave"]
    assert len(list(_check(result, goal))) == 2
    assert not model.answers
    assert not any(v in str(model.messages) for v in ("Cave007", _TARGET, "15 available"))
    assert [r["name"] for r in result["records"]] == ["Cave", "Ada"]
    assert [r["source"] for r in result["records"]] == [_MORE, _PAGE]
    for changed in (
        goal.replace("Cedar", "Cloud"),
        goal.replace("2 页", "3 页").replace("2 pages", "3 pages"),
        goal.replace("最低", "最高").replace("cheapest", "most expensive"),
        goal.replace("Stock", "Count"),
    ):
        assert not _render(result, changed)
        assert not matches_call({"url": _URL, "goal": changed}, result)
    for changes in (
        {"table_mode": "column"},
        {"detail_fields": ()},
        {"pages": 1},
        {"rank_column": "Price (USD)"},
        {"topics": ["Cloud"]},
    ):
        copy = deepcopy(result)
        copy["plan"].update(changes)
        assert not has_verified_outcome("browser_research", copy)
    from runtime.execution.suckers.research_delivery import WRITER_FIRST, Delivery
    from runtime.execution.suckers.review_checklist import checklist
    from runtime.execution.suckers.windows_presentation_layout import layout
    from runtime.execution.suckers.windows_report_check import _expected_paragraphs, matrix

    plan = Inquiry(**result["plan"])
    rows = [Finding(**item) for item in result["records"]]
    digest = validate_findings(plan, rows)
    grid = matrix(rows)
    assert [r[1] for r in grid[1:]] == ["Cave", "Ada"]
    assert [r[-1] for r in grid[1:]] == [_MORE, _PAGE]
    assert _TARGET + "Ada" in str(checklist(plan, rows, digest).grid)
    paragraphs = _expected_paragraphs(rows, digest, plan)
    assert "Cave007" in " ".join(paragraphs)
    assert f"R001 {_MORE}" in paragraphs and f"R002 {_PAGE}" in paragraphs
    assert "入选商品来源 / Cedar" in paragraphs
    from dataclasses import replace

    same = [rows[0], replace(rows[1], source=_MORE)]
    refs = _expected_paragraphs(same, validate_findings(plan, same), plan)
    assert f"R001 · R002 {_MORE}" in refs and refs.count(f"R001 · R002 {_MORE}") == 1
    slides = layout(plan, rows, digest, Delivery(WRITER_FIRST, "count", True))
    assert any("Ada007" in b.text for sl in slides for b in sl if b.text)


@pytest.mark.parametrize(
    ("before", "after"),
    [
        (_TARGET + "Cave", "https://outside.test/product"),
        (_TARGET + "Cave", "https://catalog.test/elsewhere/book"),
        (_TARGET + "Cave", _TARGET + "Dune"),
        (_TARGET + "Cave", _TARGET + "Cave?q=1"),
        (_TARGET + "Cave", _TARGET + "remove"),
        (_TARGET + "Cave", _PAGE),
        ("<a href", "<a download href"),
        ("<a href", '<a onclick="alert(1)" href'),
        (">Cave</a>", ' title="Cave">Dub…</a>'),
        ("</h3>", '</h3><h4><a href="d">Second</a></h4>'),
        (">Dune</a>", ">Ada</a>"),
    ],
)
def test_reject_before_any_product_visit(pages, before, after):
    html, visits = pages
    model = _catalog(pages)
    html[_MORE] = html[_MORE].replace(before, after)
    result = service(model).research(_URL, _CN)
    assert result["reason"] == "detail_link_unverified", result
    assert visits == [_URL, _PAGE, _MORE]
    assert "records" not in result


@pytest.mark.parametrize("change", ["", "directory", "old_price", "new_link", "fact"])
def test_restore_rebuilds_menu_pages_ranking_and_details(monkeypatch, pages, change):
    html, visits = pages
    model = _catalog(pages)
    svc = service(model)
    read = research_detail._read

    def stop(page, url, name, fields, log):
        if name == "Cave":
            raise ResearchStop("permission_revoked", "cancelled")
        return read(page, url, name, fields, log)

    monkeypatch.setattr(research_detail, "_read", stop)
    first = svc.research(_URL, _CN)
    assert first["status"] == "cancelled" and first["resume"], first
    monkeypatch.setattr(research_detail, "_read", read)
    if change == "directory":
        html[_URL] = html[_URL].replace("cedar", "updated")
    if change == "old_price":
        html[_MORE] = html[_MORE].replace("4.00", "0.50")
    if change == "new_link":
        html[_PAGE] = html[_PAGE].replace(_TARGET + "Ada", _TARGET + "Altered")
    if change == "fact":
        html[_TARGET + "Ada"] = html[_TARGET + "Ada"].replace("15 available", "0 available")
    visits.clear()
    result = svc.research(_URL, _CN, resume=first["resume"])
    expected = [_URL, _PAGE, _MORE, _TARGET + "Ada", _TARGET + "Cave"]
    if change:
        assert result["reason"] == "checkpoint_source_changed", result
        assert not {"verification", "records", "resume"}.intersection(result)
        assert (
            visits == expected[: {"directory": 1, "old_price": 3, "new_link": 3, "fact": 4}[change]]
        )
    else:
        assert visits == expected
        assert len(list(_check(result, _CN))) == 2
        assert sum(e["action"] == "recheck_detail" for e in result["events"]) == 1
        assert len(model.messages) == 4


@pytest.mark.parametrize(
    "note,plan",
    [
        (
            "想从“Fiction”的前 3 页挑 5 本最便宜的书，附上“UPC”、“Availability”和“Number of reviews”。",
            {
                "category": "Fiction",
                "count": 5,
                "pages": 3,
                "order": "lowest",
                "fields": ["UPC", "Availability", "Number of reviews"],
            },
        ),
        (
            'Show me the 3 most expensive items in "Homeware" with "Origin" and "SKU" from the first two pages.',
            {
                "category": "Homeware",
                "count": 3,
                "pages": 2,
                "order": "highest",
                "fields": ["Origin", "SKU"],
            },
        ),
        (
            "在“文具”挑两件价格最低的商品，附上“产地”。",
            {"category": "文具", "count": 2, "pages": 1, "order": "lowest", "fields": ["产地"]},
        ),
    ],
)
def test_draft_can_plan_from_a_goal_without_steps(note, plan):
    from runtime.execution.suckers.research_draft import compile_draft, prepare

    brief = prepare(_URL + " " + note)
    result = compile_draft(brief, plan)
    assert result["scope"] == "catalog" and result["pages"] == plan["pages"]
    assert result["entity"] == plan["category"]
    assert result["detail_fields"] == plan["fields"]
    request = catalog_request(result["task"].removeprefix(_URL + " "))
    assert request and request.count == plan["count"] and request.pages == plan["pages"]
    if plan["category"] == "Fiction":
        assert request.query.endswith("5 本书")
    assert collection_request(result["task"], {})[0] == "browser_research"
    for changed in (
        {"count": 1},
        {"pages": True},
        {"category": "Elsewhere"},
        {"fields": ["Part"]},
        {"order": "first"},
        {"buy": True},
    ):
        with pytest.raises(ValueError):
            compile_draft(brief, {**plan, **changed})


@pytest.mark.parametrize(
    "bad",
    [
        "只要有货的",
        "前 5 页",
        "每页挑选",
        "不高于 40 元",
        "不要最贵的",
        "然后购买",
        "排除旧品",
        "只看高评分的",
        "另一个栏目",
        "总价",
        "排序后请加购",
    ],
)
def test_draft_must_not_drop_extra_conditions_or_writes(bad):
    from runtime.execution.suckers.research_draft import BriefError, prepare

    with pytest.raises(BriefError):
        prepare(f"{_URL} 在“旅行”栏目从前 3 页选 2 本最便宜的书，附上“库存”，{bad}。")
