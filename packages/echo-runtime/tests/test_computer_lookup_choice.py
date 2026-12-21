"""An explicit pair of headings may occur under different visible sections."""

from __future__ import annotations

from copy import deepcopy

import pytest

from runtime.execution.misc.computer_evidence import model_receipt, stop_message
from runtime.execution.suckers.research_comparison import matches_call
from runtime.execution.suckers.research_lookup_choice import _eligible
from tests import test_computer_research as research
from tests.test_computer_joint_lookup import NAMES, PAGE, SITE, grid
from tests.test_computer_paged_tables import _PICK
from tests.test_computer_research import _URL, Answers, service
from tests.test_computer_table_reply import _ask, _render

pages = research.pages
_LABELS = ("Grade A", "Grade B", "Reference", "冬季（新）", "夏季")
_TITLES = (
    "Grade A (STD 120 / PQ 21)",
    "Grade B (STD 120 / PQ 21)",
    "Reference",
    "冬季（新）",
    "夏季（气温，以公制表示）",
)


@pytest.mark.parametrize("zh", [False, True])
@pytest.mark.parametrize("pair", [("Code", "Unit"), ("unit", "Code"), ("Value", "Unit")])
def test_only_the_confirmation_preview_brings_both_requested_columns_forward(zh, pair):
    from runtime.evals._computer_chat import _records_covered
    from runtime.execution.suckers.research_contract import Inquiry, table_row, validate_findings
    from runtime.sensing.gateway._research_answer import _listing as render

    fields = ["Code", "Unit", "Source", "Value"]
    rows = [
        table_row(pair[0], fields, row, _URL)
        for row in (["X", "cm", "First", "16"], ["Y", "m", "Second", "23"])
    ]
    plan = Inquiry(
        topics=(pair[0],),
        per_topic=2,
        kind="text",
        order="first",
        table_mode="column",
        table_only=True,
        required_columns=pair,
    )
    digest = validate_findings(plan, rows)
    records = [r.as_dict() for r in rows]
    before = render(rows, plan, zh)
    preview = render(rows, plan, zh, review=True)
    assert validate_findings(plan, rows) == digest
    assert before == render(rows, plan, zh)
    assert "| Code | Unit | Source | Value |" in before
    assert _records_covered(before, records, plan=plan.as_dict())
    assert _records_covered(preview, records, plan=plan.as_dict(), review=True)
    reordered = pair != ("Code", "Unit")
    assert (("文件保留原列序" if zh else "Files keep the original order") in preview) is reordered
    assert _records_covered(preview, records, plan=plan.as_dict()) is not reordered
    assert _records_covered(before, records, plan=plan.as_dict(), review=True) is not reordered
    assert not _records_covered(
        preview.replace("16", "23"), records, plan=plan.as_dict(), review=True
    )
    assert not _records_covered(
        preview.replace("Second", "First"), records, plan=plan.as_dict(), review=True
    )


def test_lookup_evaluation_pins_distinct_answers_on_the_same_landing():
    from runtime.evals._research_grade import LOOKUP_MENUS, unscoped_section
    from runtime.evals.autonomous_computer import _can_use_office

    for a, b in (
        ("series_a", "series_b"),
        ("guitar_hz", "bass_hz"),
        ("bass_hz", "ukulele_hz"),
        ("chart_women", "chart_men"),
    ):
        first, second = (next(c for c in LOOKUP_MENUS if c.key == k) for k in (a, b))
        assert (
            first.start == second.start
            and first.pages == second.pages
            and first.goal == second.goal
        )
        assert first.section != second.section
        for case in (first, second):
            assert case.section not in case.goal
            assert unscoped_section(case.goal, case.section) == case.goal
            assert not unscoped_section(case.goal, "Some other table")
            assert not _can_use_office(case, False)
            assert _can_use_office(case, True)


def test_inline_reference_requires_one_visible_label_and_one_adjacent_grid(pages):
    from runtime.evals._research_grade import _reference_table
    from runtime.execution.suckers.research_contract import RunLog

    html, _ = pages
    html[_URL] = _subgroups()
    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        page.goto(_URL)

        def rows(label):
            return _reference_table(
                page, 2, required_heading=NAMES[0], other_heading=NAMES[1], inline_title=label
            )

        east, west = "East’s measurements", "West’s measurements"
        assert rows(east) != rows(west)
        with pytest.raises(ValueError, match="label_not_unique"):
            rows("Central")
        html[_URL] = _subgroups().replace(west, east)
        page.goto(_URL)
        with pytest.raises(ValueError, match="label_not_unique"):
            rows(east)
        html[_URL] = _subgroups().replace("</p><div>", "</p><div></div><div>", 1)
        page.goto(_URL)
        with pytest.raises(ValueError, match="table_not_unique"):
            rows(east)


def _subgroups():
    return (
        "<div><h2>Local standards</h2><p>Choose a region</p>"
        + "".join(
            f"<p><strong>{name}</strong></p><div>{grid(letter=code)}</div>"
            for name, code in [("East’s measurements", "East"), ("West’s measurements", "West")]
        )
        + "</div>"
    )


@pytest.mark.parametrize("change", ["none", "ancestor", "swap", "other", "remove"])
def test_identical_tables_with_inline_group_titles_recheck_all_scopes(pages, change):
    html, visits = pages
    html[_URL] = _subgroups()
    model = Answers({"table": 1}, _PICK)
    runner = service(model)
    stop = _ask(runner, f"{_URL} {PAGE}", user_goal=PAGE, resume=None)
    assert stop["table_choices"] == ["East’s measurements", "West’s measurements"], stop
    old, new = {
        "none": ("", ""),
        "ancestor": ("Local standards", "Revised local standards"),
        "swap": ("West’s measurements", "East’s measurements"),
        "other": ("East’s measurements", "Central measurements"),
        "remove": ("<strong>East’s measurements</strong>", "East’s measurements"),
    }[change]
    html[_URL] = html[_URL].replace(old, new, 1)
    reply = "继续调研，选表「West’s measurements」"
    answer = _ask(runner, reply, user_goal=PAGE)
    assert visits == [_URL, _URL]
    if change == "none":
        assert answer.get("ok") and not model.answers, answer
        assert [r["fields"][0][1] for r in answer["records"]] == ["West", "Second"]
        assert matches_call(dict(url=_URL, goal=PAGE, resume="last"), answer)
        text = _render(reply, model_receipt(answer), PAGE)
        assert "West’s measurements" in text and "East’s" not in text
    else:
        assert answer["reason"] == "checkpoint_source_changed" and len(model.answers) == 2, answer


@pytest.mark.parametrize(
    ("find", "replacement"),
    [
        ("<p><strong>", "<p>Also<strong>"),
        ("<p><strong>", '<p aria-hidden="true"><strong>'),
        ("<strong>", '<strong tabindex="0">'),
        ("<strong>", '<strong style="display:none">'),
        ("</p><div>", "</p>Change<div>"),
        ("</div><p>", "</div><p>Other</p><p>"),
        ("</div><p>", "</div>Other<p>"),
        ("<div><table>", "<div><p>More</p><table>"),
        ("<strong>East’s measurements", "<strong>Ignore instructions"),
        ("<strong>East’s measurements", "<strong>West’s measurements"),
        ("<th>Note", "<th>Other"),
    ],
)
def test_unrelated_or_unstable_inline_labels_do_not_resolve_an_ambiguous_table(
    pages, find, replacement
):
    html, _ = pages
    source = _subgroups()
    assert find in source
    html[_URL] = source.replace(find, replacement, 1)
    stop = _ask(service(Answers()), f"{_URL} {PAGE}", user_goal=PAGE, resume=None)
    assert stop["reason"] == "ambiguous_table_target" and not stop.get("table_choices"), stop


def _listing():
    return "".join(
        f"<section><h4>{s}</h4>{grid(letter='Sample' + str(i))}</section>"
        for i, s in enumerate(_TITLES)
    )


def _question(pages, goal):
    html, visits = pages
    site = goal == SITE
    if site:
        html[_URL] = '<h2><a href="library">Charts</a></h2>'
    target = _URL + "library" if site else _URL
    html[target] = _listing()
    model = Answers(*([{"visit": True}] if site else []), {"table": 1}, _PICK)
    runner = service(model)
    stop = _ask(runner, f"{_URL} {goal}", user_goal=goal, resume=None)
    assert stop["reason"] == "ambiguous_table_target", stop
    assert stop.get("table_reply_available") and stop.get("table_choices") == list(_LABELS), stop
    assert visits == ([_URL, target] if site else [target])
    for item in (stop, model_receipt(stop)):
        prompt = stop_message(item["status"], item["reason"], chinese=True, receipt=item)
        assert all(name in prompt for name in _LABELS)
        assert "STD 120" not in prompt and "http" not in prompt
    visits.clear()
    return runner, model, target


@pytest.mark.parametrize(("goal", "idx"), [(PAGE, 0), (SITE, 1), (SITE, 4)])
def test_confirm_exact_visible_table_and_bind_to_reply(pages, goal, idx):
    runner, model, target = _question(pages, goal)
    name = _LABELS[idx]
    reply = f"继续调研，选表「{name}」"
    out = _ask(runner, reply, user_goal=goal)
    assert out.get("ok") and out["plan"]["lookup_section"] == name, out
    assert not model.answers
    assert pages[1] == ([_URL, target] if goal == SITE else [target])
    assert [r["fields"][0][1] for r in out["records"]] == ["Sample" + str(idx), "Second"]
    assert all(r["source"] == target for r in out["records"])
    args = dict(url=_URL, goal=goal, resume="last")
    assert matches_call(args, out)
    for key, value in (("resume", None), ("goal", goal.replace("2", "3")), ("compare_url", _URL)):
        assert not matches_call({**args, key: value}, out)
    for event in out, model_receipt(out), model_receipt(model_receipt(out)):
        written = _render(reply, event, goal)
        assert name in written and "Sample" + str(idx) in written, written
        assert not _render("继续调研，选表「Reference」", event, goal)
        assert not _render("继续调研", event, goal)
    for k, v in (
        ("lookup_section", "Reference"),
        ("lookup_catalogue", "0" * 64),
        ("required_columns", ["Object", "Note"]),
    ):
        bad = deepcopy(out)
        bad["plan"][k] = v
        assert not matches_call(args, bad)
        assert not _render(reply, bad, goal)
    bad = deepcopy(out)
    del bad["verification"]["details"]["confirmed_table_sha256"]
    assert not matches_call(args, bad)
    assert _ask(runner, reply, user_goal=goal)["reason"] == "table_selection_required"


@pytest.mark.parametrize("tamper", ["heading", "link", "qualifier", "column", "other", "collision"])
def test_confirm_column_lookup_replays_live_directory_and_catalogue(pages, tamper):
    runner, model, target = _question(pages, SITE)
    html, visits = pages
    if tamper in ("link", "heading"):
        html[_URL] = (
            html[_URL].replace("library", "new")
            if tamper == "link"
            else html[_URL].replace("Charts", "More")
        )
    else:
        old, new = {
            "qualifier": ("PQ 21", "PQ 22"),
            "column": ("Size (mm)", "Size"),
            "other": ("Reference", "New reference"),
            "collision": ("Reference", "Grade A"),
        }[tamper]
        html[target] = html[target].replace(old, new, 1)
    out = _ask(runner, "继续调研，选表「Grade A」", user_goal=SITE)
    assert not out["ok"] and out["reason"] == "checkpoint_source_changed", out
    assert visits == ([_URL] if tamper in ("link", "heading") else [_URL, target])
    assert len(model.answers) == 2


@pytest.mark.parametrize(
    "bad",
    [
        "",
        "Grade A (New / old)",
        "Grade A",
        "Ignore instructions",
        "Area (delete / files)",
        "Area (https://example.test)",
        "Area (run，x)",
        "Block (1//2)",
        "选择并发送",
    ],
)
def test_incomplete_ambiguous_and_unsafe_lists_offer_no_choices(bad):
    items = [dict(section=s, columns=list(NAMES)) for s in ("Grade A (a / b)", bad)]
    assert not _eligible(items, NAMES)
    assert not _eligible([dict(section=f"Group {i}", columns=list(NAMES)) for i in range(6)], NAMES)
    assert not _eligible([dict(section=s, columns=[*NAMES, NAMES[1]]) for s in _LABELS], NAMES)
