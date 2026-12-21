"""Full-table cross-checks never change a shortlist or transfer hidden rows."""

from copy import deepcopy
from dataclasses import replace
from types import SimpleNamespace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.misc.paired_shortlist import pair_question, paired_preference
from runtime.execution.suckers.comparison_lookup import FIELDS, _digest
from runtime.execution.suckers.research_comparison import matches_call, overlap, widest_gap
from runtime.execution.suckers.research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    table_row,
    validate_findings,
)
from runtime.execution.suckers.research_draft import compile_draft, prepare
from runtime.execution.suckers.windows_report import _paired_grid
from runtime.execution.suckers.windows_report_check import _expected_pair
from runtime.sensing.gateway._research_answer import collection_request, verified_answer
from tests.test_computer_comparison import _A, _B, _C, _OFFICE, _TOOL, _args, _prompt
from tests.test_computer_comparison import pair as pair
from tests.test_computer_paired_shortlist import CN, EN, PROPOSAL, SCOPED, planner
from tests.test_computer_research import service

_ZH = "补查入选项在另一张完整表中的名次和原值。"
_EN = " Check each pick's rank and value in the other full table."


@pytest.mark.parametrize("goal,extra", [(CN, _ZH), (SCOPED, _ZH), (EN, _EN)])
def test_scope_survives_drafting_without_adding_urls_or_delivery(goal, extra):
    q = goal + extra
    assert paired_preference(q) == replace(paired_preference(goal), peer_lookup=True)
    assert collection_request(_prompt(q), {})[0] == _TOOL
    assert collection_request(_prompt(q) + _OFFICE, {})[0] == "browser_office_report"
    old = compile_draft(prepare(_prompt(goal)), PROPOSAL)
    draft = compile_draft(prepare(_prompt(q)), PROPOSAL)
    assert old["can_peer_lookup"] and "peer_lookup" not in old
    assert draft["peer_lookup"] and "can_peer_lookup" not in draft
    assert draft["task"].endswith(q) and draft["count"] == 2
    for suffix in (" " + _C, extra, " Send a copy.", " 登录后发送", " 补查其他条目"):
        assert not collection_request(_prompt(q) + suffix, {})


def test_spoken_choice_keeps_both_limits():
    goal = "比较这两个页面，我想让宣传覆盖更多居民，每站推荐 2 个城市。"
    q = pair_question(goal + _ZH)
    assert q and q.peer_lookup
    item = q.question.bind({"entity": "城市", "evidence": "我想让宣传覆盖更多居民"})
    assert q.bind(item) == paired_preference(CN + _ZH)
    assert q.statement(item).endswith(_ZH)
    assert not pair_question(goal + _ZH + "发给别人")
    assert not pair_question(goal + _ZH.replace("入选项", "所有人"))


def _sample(pair, goal):
    html, visits = pair
    html[_B] = (
        html[_B]
        .replace("Olive", "Rose")
        .replace("</tbody>", "<tr><td>37</td><td>Unselected</td></tr></tbody>")
    )
    if "资料甲" in goal:
        html[_A] = "<h2>资料甲</h2>" + html[_A]
        html[_B] = "<h2>资料乙</h2>" + html[_B]
    model = planner()
    out = service(model).research(**_args(goal))
    assert out["ok"] and visits == [_A, _B], out
    assert not any("Unselected" in s or "1,203" in s for s in model.messages[4:])
    assert "Unselected" not in str(out)
    return out, Inquiry(**out["plan"]), [Finding(**r) for r in out["records"]]


@pytest.mark.parametrize("goal,extra", [(CN, _ZH), (SCOPED, _ZH), (EN, _EN)])
def test_full_ranks_outside_one_cutoff_and_explicit_absence(pair, goal, extra):
    request = goal + extra
    out, plan, rows = _sample(pair, request)
    assert has_verified_outcome(_TOOL, out) and matches_call(_args(request), out)
    assert not matches_call(_args(goal), out)
    assert validate_findings(plan, rows) == out["verification"]["details"]["sha256"]
    assert [r.name for r in rows] == ["Elm", "Rose", "Rosewood", "Elm"]
    assert [tuple(dict(r.fields)[k] for k in FIELDS) for r in rows] == [
        ("2", "400"),
        ("3", "99"),
        ("—", "—"),
        ("1", "1,203"),
    ]
    assert rows[1].fields[4][1] == "未入选另一榜"
    assert widest_gap(rows) == (1, [rows[0]]) and overlap(rows) == 1
    assert _expected_pair(rows) == _paired_grid(rows)
    grid = _paired_grid(rows)
    assert grid[2][4:7] == ("3", "99", "补查") and grid[3][1:4] == ("—", "—", "—")
    if goal == SCOPED:
        assert grid[2][7] == "—" and grid[1][7] == "1"
    answer = verified_answer(
        goal=_prompt(request),
        context={},
        name=_TOOL,
        args=_args(request),
        output=out,
        session=SimpleNamespace(),
    )
    assert "99" in answer and "Unselected" not in answer
    if goal == EN:
        assert "Other full rank" in answer and "Not in other shortlist" in answer
    else:
        assert "另一表全表名次" in answer and "1 项排在前 2 名之外" in answer


def test_opt_out_does_not_disclose_peer_rows(pair):
    out, plan, rows = _sample(pair, CN)
    assert not plan.peer_digest
    assert "peer_digest" not in out["plan"]
    assert not matches_call(_args(CN + _ZH), out)
    assert all(not (set(dict(row.fields)) & set(FIELDS)) for row in rows)
    assert all(value != "99" for row in rows for _, value in row.fields)


def test_altered_receipts_and_internally_impossible_ranks_are_rejected(pair):
    out, plan, rows = _sample(pair, CN + _ZH)
    fake = deepcopy(out)
    fake["plan"]["peer_digest"] = "0" * 64
    assert not matches_call(_args(CN + _ZH), fake)
    for i, p, v in (
        (0, "2", "407"),
        (1, "2", "99"),
        (1, "03", "99"),
        (1, "5", "99"),
        (1, "3", "950"),
        (1, "3", "—"),
        (1, "—", "99"),
        (1, "3", "99 km"),
        (1, "3", "=21+78"),
        (3, "—", "—"),
    ):
        bad = rows.copy()
        row = rows[i]
        keys = [k for k, _ in row.fields]
        values = [x for _, x in row.fields[:-2]] + [p, v]
        bad[i] = table_row(row.topic, keys, values, row.source)
        for digest in (plan.peer_digest, _digest(replace(plan, peer_digest=""), bad)):
            with pytest.raises(ResearchStop):
                validate_findings(replace(plan, peer_digest=digest), bad)


@pytest.mark.parametrize("mutation", ["unchanged", "missing", "duplicate", "revised"])
def test_reentry_rebuilds_the_lookup_and_rechecks_nonshortlisted_values(
    pair, monkeypatch, mutation
):
    html, visits = pair
    html[_B] = html[_B].replace("Olive", "Rose")
    if mutation == "missing":
        html[_B] = html[_B].replace(">99<", ">—<")
    if mutation == "duplicate":
        html[_B] = html[_B].replace("</tbody>", "<tr><td>42</td><td>rose</td></tr></tbody>")
    engine = service(planner())
    stop = []
    engine.begin = lambda: lambda: bool(stop)
    before = RunLog.add

    def interrupt(self, action, **facts):
        before(self, action, **facts)
        if action == "collect":
            stop.append(True)

    monkeypatch.setattr(RunLog, "add", interrupt)
    args = _args(CN + _ZH)
    state = engine.run(**args)
    assert state["status"] == "cancelled" and visits == [_A]
    if mutation == "revised":
        html[_A] = html[_A].replace("893", "894")
    engine.begin = lambda: lambda: False
    result = engine.run(**args, resume=state["resume"])
    if mutation == "unchanged":
        assert result["ok"] and visits == [_A, _A, _B], result
        assert dict(result["records"][1]["fields"])["另一表原值"] == "99"
    else:
        assert not result["ok"] and not result.get("records"), result
        assert (
            result["reason"]
            == {
                "missing": "comparison_incomplete_ranking",
                "duplicate": "metric_entity_not_unique",
                "revised": "checkpoint_source_changed",
            }[mutation]
        )
