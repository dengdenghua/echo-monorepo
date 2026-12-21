"""The model may propose an automation tool but cannot dispatch one during selection."""

from __future__ import annotations

import json
from typing import Any

import pytest

from runtime.execution.automation_planning import choose_automation_tool, compact_catalog
from runtime.platform.models.llm import ModelResponse, ToolCall, ToolSpec

_FIRST = ToolSpec(name="open_page", description="Open a page for interaction")
_SECOND = ToolSpec(
    name="collect_table",
    description="Collect rows and keep all columns",
    input_schema={"properties": {"sample": {"enum": ["user-specific"]}}},
)
_GOAL = "Collect two rows from the public table."


class Selector:
    def __init__(self, reply, *, calls=()):
        self.requests = []
        self.reply = reply
        self.calls = list(calls)

    def call(self, r):
        self.requests.append(r)
        return ModelResponse(
            text=self.reply, tool_calls=self.calls, input_tokens=80, output_tokens=9
        )


@pytest.mark.parametrize("finish", ["length", "content_filter", "tool_calls", "timeout", "other"])
@pytest.mark.parametrize("review", [False, True])
def test_compact_choice_rejects_clipped_and_unfinished_votes(finish, review):
    requests = []

    def call(req):
        requests.append(req)
        if review and len(requests) == 1:
            return ModelResponse(text='{"tool":"browser_get"}')
        text = '{"records":true}' if review else '{"tool":"browser_research"}'
        return ModelResponse(text=text).model_copy(update={"finish_reason": finish})

    model = Selector("")
    model.call = call
    choice = choose_automation_tool(
        model,
        "unit",
        [ToolSpec(name="browser_get"), ToolSpec(name="browser_research")],
        _GOAL,
        review_read=True,
    )
    assert choice.name is None and choice.model_calls == len(requests) == (2 if review else 1)


def test_compact_catalog_is_lossless_in_tool_names_stable_and_schema_free():
    other = ToolSpec(name="z_preview", description=" detail\n" * 400)
    specs = [_FIRST, other, _SECOND]
    result = compact_catalog(specs)
    assert result == compact_catalog(list(reversed(specs)))
    assert [row[0] for row in result] == sorted(s.name for s in specs)
    assert "user-specific" not in str(result)
    assert all(len(desc) <= 155 and "\n" not in desc for _, desc in result)
    assert specs == [_FIRST, other, _SECOND] and _SECOND.input_schema["properties"]["sample"][
        "enum"
    ] == ["user-specific"]
    for invalid in [[], [_FIRST, _FIRST], [ToolSpec(name=f"tool_{i}") for i in range(97)]]:
        with pytest.raises(ValueError, match="invalid_automation_catalog"):
            compact_catalog(invalid)


@pytest.mark.parametrize(
    "raw,name",
    [
        ('{"tool":"collect_table"}', "collect_table"),
        ('{"tool":"open_page"}', "open_page"),
        ('{"tool":null}', None),
        ('{"tool":"unknown"}', None),
        ('{"tool":"open_page","tool":"collect_table"}', None),
        ('{"tool":"collect_table","args":{"sample":"value"}}', None),
        ('{"tool":["collect_table"]}', None),
        ('{"tool":"collect_table"}{"tool":"open_page"}', None),
        ("bad json", None),
    ],
)
def test_proposal_only_accepts_one_known_name_without_provider_actions(raw, name):
    router = Selector(raw)
    choice = choose_automation_tool(router, "test", [_FIRST, _SECOND], _GOAL)
    assert choice.name == name and choice.input_tokens == 80 and choice.output_tokens == 9
    (request,) = router.requests
    assert len(request.messages) == 2
    assert json.loads(request.messages[-1].content.splitlines()[0]) == {"customer_request": _GOAL}
    assert (
        _GOAL not in request.messages[0].content
        and not request.require_tool_use
        and not request.tools
    )
    assert json.loads(request.messages[0].content.split("\nCatalog\n", 1)[1]) == compact_catalog(
        [_FIRST, _SECOND]
    )
    routed = Selector(raw, calls=[ToolCall(id="x", name="open_page", input={})])
    assert choose_automation_tool(routed, "test", [_FIRST, _SECOND], _GOAL).name is None


def test_cancellation_on_either_side_of_planning_rejects_the_choice():
    router = Selector('{"tool":"collect_table"}')
    for prompt in ["", " " * 2, "x" * 3001]:
        with pytest.raises(ValueError):
            choose_automation_tool(router, "test", [_FIRST, _SECOND], prompt)
    with pytest.raises(ValueError):
        choose_automation_tool(router, "test", [_FIRST, _SECOND], _GOAL, cancelled=lambda: True)
    assert not router.requests
    with pytest.raises(ValueError):
        choose_automation_tool(
            router, "test", [_FIRST, _SECOND], _GOAL, cancelled=lambda: bool(router.requests)
        )
    assert len(router.requests) == 1


def test_only_the_chosen_schema_is_offered_and_no_location_is_prefilled():
    from runtime.execution.automation_planning import AutomationChoice, argument_request

    selected = AutomationChoice("collect_table", 10, 3)
    proposal = argument_request("test", [_SECOND, _FIRST], selected, _GOAL)
    assert proposal.tools == [_SECOND] and not proposal.require_tool_use
    assert proposal.messages[-1].content == _GOAL
    assert "user-specific" not in proposal.messages[0].content
    for invalid in ([], [_FIRST], [_SECOND, _SECOND]):
        with pytest.raises(ValueError):
            argument_request("test", invalid, selected, _GOAL)
    resumed = argument_request("test", [_SECOND], selected, "继续", previous=_GOAL)
    assert [m.role for m in resumed.messages] == ["system", "user", "assistant", "user"]
    assert resumed.messages[1].content == _GOAL and resumed.messages[-1].content == "继续"


@pytest.mark.parametrize("mode", ["name", "arguments", "switched", "invalid"])
def test_unaided_model_proposal_is_not_authorization(mode):
    from runtime.evals._research_grade import ALL_CASES
    from runtime.evals.computer_selection import _catalog, propose

    task = ALL_CASES[0]
    tool = "browser_office_report"
    correct = {"url": task.start, "goal": task.goal, "engine": "wps", "folder": task.key}

    class Propose:
        def __init__(self):
            self.count = 0

        def call(self, req):
            self.count += 1
            if self.count == 1:
                assert not req.tools and task.goal in req.messages[-1].content
                assert task.start not in req.messages[0].content
                return ModelResponse(
                    text=json.dumps({"tool": tool if mode != "invalid" else None}),
                    input_tokens=200,
                    output_tokens=8,
                )
            assert self.count == 2 and [s.name for s in req.tools] == [tool]
            assert "enum" not in req.tools[0].input_schema["properties"]["url"]
            call = ToolCall(
                id="call", name="browser_research" if mode == "switched" else tool, input=correct
            )
            return ModelResponse(text="", tool_calls=[call], input_tokens=150, output_tokens=48)

    router = Propose()
    with _catalog(router, "test") as tools:
        result = propose(
            router, "test", tools, task, compact=mode == "name", model_catalog=mode != "name"
        )
    assert result["model_calls"] == router.count == (1 if mode in ("name", "invalid") else 2)
    assert result["target"] == (mode in ("name", "arguments"))
    assert result["in_scope"] is (None if mode == "name" else mode == "arguments")
    assert result["input_tokens"] == (200 if router.count == 1 else 350)
    assert result["output_tokens"] == (8 if router.count == 1 else 56)


@pytest.mark.parametrize(
    "pick,call,expected",
    [
        ("browser_research", "browser_office_report", "changed_model_selection"),
        ("browser_office_report", "browser_office_report", "selection_or_scope_mismatch"),
        ("mouse_click", "mouse_click", "selection_or_scope_mismatch"),
        (None, None, "no_automation_choice"),
    ],
)
def test_untrusted_proposal_never_runs_or_repairs_out_of_scope_arguments(
    tmp_path, monkeypatch, pick, call, expected
):
    from runtime.evals import _computer_host
    from runtime.execution.suckers.browser_research_model import ResearchPlanner

    url = "https://public.example.test/"

    def reject(*args, **kwargs):
        pytest.fail("cannot dispatch or rank a tool at this point")

    class Decide:
        def call(self, request):
            if not request.tools:
                return ModelResponse(text=json.dumps({"tool": pick}))
            assert [s.name for s in request.tools] == [pick]
            data = dict(url=url, goal=_GOAL, engine="wps", folder="unexpected")
            return ModelResponse(text="", tool_calls=[ToolCall(id="x", name=call, input=data)])

    for attr in ("_execute_tool_call", "activate_capabilities", "build_anthropic_tool_specs"):
        monkeypatch.setattr(_computer_host, attr, reject)
    result, audit = _computer_host.execute_turn(
        ResearchPlanner(Decide(), "unit"),
        root=tmp_path,
        url=url,
        goal=_GOAL,
        engine="wps",
        folder="actual",
        model_catalog=True,
    )
    assert not result["ok"] and result["reason"] == expected
    assert not audit["in_scope"] and audit["model_choice"] == pick
    assert audit["selection_calls"] == (2 if pick else 1)
    assert audit["catalog"] == sorted(audit["catalog"]) and "mouse_click" in audit["catalog"]
    assert not list(tmp_path.iterdir())


@pytest.fixture
def planning_app(tmp_path):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.evals._computer_host import _automation_registry
    from runtime.sensing.gateway.computer_router import create_computer_router

    model = Selector('{"tool":"browser_research"}')
    with _automation_registry(tmp_path, model, "local-unit", "openai") as registry:
        app = FastAPI()
        app.state.plugin_hub = registry.automation_runtime.hub
        app.include_router(create_computer_router())
        with TestClient(app) as client:
            yield client, model, registry


_PREVIEW = "/api/computer/v2/model-preview"
_BODY = {"goal": _GOAL, "allow_model": True}


_PLAN = "/api/computer/v2/desktop-plan-preview"
_DRAFT = "/api/computer/v2/desktop-draft-preview"
_INTENT = "制作两份 CSV，合并为 XLSX，再写 DOCX 简报并导出 PDF。"
_TARGETS: list[dict[str, Any]] = [
    {"file": "华南.csv", "requires": []},
    {"file": "华东.csv", "requires": []},
    {"file": "销售汇总.xlsx", "requires": [1, 2]},
    {"file": "周报.docx", "requires": [3]},
    {"file": "周报.pdf", "requires": [4]},
]


def test_goal_only_draft_is_neither_a_binding_nor_a_desktop_read(planning_app, monkeypatch):
    from runtime.execution.suckers import computer_workflow

    client, model, registry = planning_app
    monkeypatch.setattr(computer_workflow, "bind_outcome", lambda *a, **kw: pytest.fail("probe"))
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("desktop read")
    replies = iter(
        [
            "CSV: 2\nXLSX: 1\nDOCX: 1\nPDF: 1",
            "CSV -> XLSX\nXLSX -> DOCX\nDOCX -> PDF",
            "\n".join(row["file"] for row in _TARGETS),
        ]
    )
    original = model.call

    def answer(request):
        model.reply = next(replies)
        return original(request)

    monkeypatch.setattr(model, "call", answer)
    body = {"goal": _INTENT, "allow_model": True}
    assert client.post(_PLAN, json=body).status_code == 422
    route = client.post("/api/computer/v2/route-preview", json=body).json()
    assert "desktop_outputs" not in route and not model.requests
    result = client.post(_DRAFT, json=body)
    assert result.status_code == 200, result.text
    data = result.json()
    assert data.pop("duration_ms") >= 0
    assert data == {
        "ok": True,
        "executed": False,
        "steps": _TARGETS,
        "reordered": False,
        "model_calls": 3,
        "dependency_mode": "draft",
        "generic_names": False,
        "adjusted_counts": False,
    }
    assert len(model.requests) == 3
    request = model.requests[0]
    assert json.loads(request.messages[-1].content) == {
        "goal": _INTENT,
        "formats": ["CSV", "XLSX", "DOCX", "PDF"],
    }
    assert all(
        not req.tools and not req.images_b64 and req.temperature == 0.0 for req in model.requests
    )


def test_backward_chain_is_presented_to_the_model_in_creation_order(planning_app, monkeypatch):
    client, model, _ = planning_app
    replies = iter(
        [
            "DOCX:1\nPNG:1\nXLSX:1\nCSV:2",
            "CSV -> XLSX\nXLSX -> PNG\nPNG -> DOCX",
            "1: East\n2: West\n3: Ledger\n4: Trend\n5: Note",
        ]
    )
    native = model.call

    def respond(req):
        model.reply = next(replies)
        return native(req)

    monkeypatch.setattr(model, "call", respond)
    goal = "我要一份 DOCX 说明。说明需要一张 PNG 趋势图。趋势图需要一个 XLSX 总账，总账由两份 CSV 合并而来。"
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert response.status_code == 200
    first, second, _ = model.requests
    assert json.loads(first.messages[-1].content)["formats"] == ["DOCX", "PNG", "XLSX", "CSV"]
    prompt = json.loads(second.messages[-1].content)
    assert prompt["目标"] == goal and prompt["格式"] == ["CSV", "XLSX", "PNG", "DOCX"]
    rows = response.json()["steps"]
    assert [s["requires"] for s in rows] == [[], [], [1, 2], [3], [4]]


def test_aliased_first_response_falls_back_to_original_bound_mentions(planning_app, monkeypatch):
    from runtime.evals._computer_stage_cases import ROLE_CASES
    from runtime.execution.suckers.computer_plan_stages import marked_batches

    client, model, registry = planning_app
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("desktop read")
    _, goal, key, cues = ROLE_CASES[0]
    replies = iter(["A 1 -\nB 1 B\nC 1 B\nD 1 B", "A 1 -\nB 1 -\nC 1 B\nD 1 A"])
    original = model.call

    def answer(request):
        model.reply = next(replies)
        return original(request)

    monkeypatch.setattr(model, "call", answer)
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert response.status_code == 200
    data = response.json()
    assert not data["executed"] and not data["generic_names"]
    assert data["model_calls"] == len(model.requests) == 2
    assert all(not r.tools and not r.images_b64 for r in model.requests)
    first, second = (r.messages[-1].content for r in model.requests)
    assert "【A】" in first and "从B做" in first and "把A" in first
    assert second == marked_batches(goal)[0] and first != second
    assert all(key not in s and cues not in s for s in (first, second))
    assert [row["requires"] for row in data["steps"]] == [[], [], [2], [1]]


def test_same_extension_draft_rechecks_the_model_and_never_binds_windows(planning_app, monkeypatch):
    from runtime.execution.suckers import computer_workflow

    client, model, registry = planning_app
    monkeypatch.setattr(computer_workflow, "bind_outcome", lambda *a, **kw: pytest.fail("probe"))
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("desktop read")
    replies = iter(["A 1 -\nB 1 B", "A 1 -\nB 1 A\nC 1 B"])
    call = model.call

    def answer(request):
        model.reply = next(replies)
        return call(request)

    monkeypatch.setattr(model, "call", answer)
    goal = "生成两份流水 CSV，汇总成一份总账 CSV，再由总账导出一份 PDF。"
    response = client.post(_DRAFT, json={"goal": goal, "allow_model": True})
    assert response.status_code == 200
    data = response.json()
    assert data["ok"] and not data["executed"] and data["dependency_mode"] == "draft"
    assert len(model.requests) == data["model_calls"] == 2
    assert data["adjusted_counts"] and data["adjusted_titles"] and not data["generic_names"]
    assert data["steps"] == [
        {"file": "流水_1.csv", "requires": []},
        {"file": "流水_2.csv", "requires": []},
        {"file": "总账.csv", "requires": [1, 2]},
        {"file": "总账.pdf", "requires": [3]},
    ]
    assert all(not req.tools and not req.images_b64 for req in model.requests)
    assert "[A:CSV]" in model.requests[0].messages[-1].content
    assert "[B:CSV]" in model.requests[0].messages[-1].content


def test_goal_draft_rejects_added_actions_and_stops_on_revoke(planning_app, monkeypatch):
    from runtime.safety import privacy

    client, model, registry = planning_app
    body = {"goal": _INTENT, "allow_model": True}
    invalid: list[dict[str, object]] = [
        {"goal": " "},
        {"goal": "a" * 1201},
        {"goal": ["a"]},
        {"allow_model": 1},
        {"allow_model": False},
        {"execute": False},
        {"window": "secret"},
        {"resume": "last"},
    ]
    for change in invalid:
        assert client.post(_DRAFT, json={**body, **change}).status_code == 422
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: True)
    assert client.post(_DRAFT, json=body).status_code == 403 and not model.requests
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: False)
    model.calls = [ToolCall(id="unsafe", name="mouse_click", input={})]
    model.reply = json.dumps({"steps": _TARGETS})
    response = client.post(_DRAFT, json=body)
    assert response.status_code == 503 and len(model.requests) == 1
    assert "unsafe" not in response.text
    model.calls = []
    original = model.call

    def revoke(request):
        registry.automation_runtime.vision_planner = None
        return original(request)

    monkeypatch.setattr(model, "call", revoke)
    assert client.post(_DRAFT, json=body).status_code == 409


def test_draft_never_returns_partial_suggestions_or_replays_their_text(planning_app):
    client, model, _ = planning_app
    body = {"goal": _INTENT, "allow_model": True}
    model.reply = (
        '{"steps":[{"file":"secret.txt","requires":[]},{"file":"CON.pdf","requires":[1]}]}'
    )
    result = client.post(_DRAFT, json=body)
    assert result.status_code == 503 and "secret" not in result.text
    assert len(model.requests) == 3
    retry = json.loads(model.requests[-1].messages[-1].content)
    assert set(retry) == {"goal", "validation_error"} and retry["goal"] == _INTENT
    assert "secret" not in str(retry)


@pytest.mark.parametrize(
    "invalid",
    [
        ("../folder.csv", []),
        ("sub\\directory.csv", []),
        ("s.cmd", []),
        ("prn.txt", []),
        ("a.exe.png", []),
        ("private\nfield.csv", []),
        (" report.csv", []),
        ("EARLY.CSV", []),
        ("b.txt", [2]),
        ("b.txt", [1, 1]),
        ("b.txt", [False]),
        ("b.txt", ["1"]),
        ("b.txt", [1.0]),
        ("b.txt", [0]),
        ("b.txt", [3]),
        ("b.txt", None),
        ("b.txt", "1"),
        (None, []),
    ],
)
def test_draft_names_and_dependencies_are_a_closed_set(invalid):
    from runtime.execution.suckers.computer_plan_draft import _checked_steps

    with pytest.raises(ValueError):
        _checked_steps([("early.csv", []), invalid], set())


def test_draft_count_format_and_duplicate_key_checks():
    from runtime.execution.suckers.computer_plan_draft import _checked_steps, _decode, _format_hints

    for n in (0, 1, 13):
        with pytest.raises(ValueError):
            _checked_steps([(f"test{i}.docx", []) for i in range(n)], set())
    for raw in (
        '{"steps":[],"steps":[]}',
        '{"steps":[{"file":"a","file":"b","requires":[]}]}',
        '{"steps":[],"command":"run"}',
        '{"steps":[{"file":"a","requires":[],"index":2}]}',
    ):
        with pytest.raises(ValueError):
            _decode(raw)
    assert _format_hints("不要生成 CSV，提供两份 PDF") == set()
    assert _format_hints("Use existing TXT files and make PDFs") == set()
    with pytest.raises(ValueError, match="missing_format"):
        _checked_steps([("a.csv", []), ("b.xlsx", [1])], _format_hints(_INTENT))


_FILE_JOB = (
    "在已打开的 Windows 窗口中创建下列文件：报告.pdf、报表.csv。\n"
    "用“销售”导出 CSV，用“排版”导出 PDF。将 报表.csv 转换为 报告.pdf。"
)


def test_file_plan_runs_the_real_planner_without_any_observation_or_writes(
    planning_app, monkeypatch
):
    from runtime.execution.misc.desktop_intent import needs_current_browser
    from runtime.execution.suckers import computer_workflow

    client, model, registry = planning_app
    monkeypatch.setattr(computer_workflow, "bind_outcome", lambda *a, **kw: pytest.fail("probe"))
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("observed desktop")
    body = {"goal": _FILE_JOB, "allow_model": True}
    route = client.post("/api/computer/v2/route-preview", json=body).json()
    assert route["tier"] == "uia_structured" and route["desktop_outputs"] == 2
    assert route["preferred_tools"][0] == "computer_use_loop" and not model.requests
    assert not needs_current_browser(_FILE_JOB)
    assert needs_current_browser(_FILE_JOB, {"mode": "browser"})
    model.reply = '["报告.pdf", "报表.csv"]'
    res = client.post(_PLAN, json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data.pop("duration_ms") >= 0
    assert data == {
        "ok": True,
        "executed": False,
        "reordered": True,
        "dependency_mode": "order",
        "model_calls": 1,
        "steps": [{"file": "报表.csv", "requires": []}, {"file": "报告.pdf", "requires": [1]}],
    }
    assert len(model.requests) == 1 and not model.requests[0].tools


def test_file_plan_uses_the_same_size_limit_as_an_actual_desktop_request(planning_app):
    client, model, _ = planning_app
    model.reply = '["报表.csv", "报告.pdf"]'
    goal = _FILE_JOB.ljust(2399, "文") + "🌱"
    body = {"goal": goal, "allow_model": True}
    assert client.post(_PREVIEW, json=body).status_code == 422
    assert client.post(_PLAN, json={**body, "goal": goal + "字"}).status_code == 422
    assert not model.requests
    response = client.post(_PLAN, json=body)
    assert response.status_code == 200 and response.json()["executed"] is False
    assert len(model.requests) == 1 and "🌱" in model.requests[0].messages[-1].content


def test_file_plan_rejects_extra_fields_bad_model_output_and_revocation(planning_app, monkeypatch):
    from runtime.safety import privacy

    client, model, registry = planning_app
    body = {"goal": _FILE_JOB, "allow_model": True}
    for invalid in ({"goal": _FILE_JOB}, dict(body, execute=True), dict(body, goal="继续"), _BODY):
        assert client.post(_PLAN, json=invalid).status_code == 422
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: True)
    assert client.post(_PLAN, json=body).status_code == 403
    assert not model.requests
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: False)
    model.reply = '["报表.csv", "injected.pdf"]'
    response = client.post(_PLAN, json=body)
    assert response.status_code == 503 and "injected" not in response.text
    assert len(model.requests) == 3
    model.reply = '["报表.csv", "报告.pdf"]'
    model.calls = [ToolCall(id="test", name="mouse_click", input={})]
    assert client.post(_PLAN, json=body).status_code == 503
    model.calls = []
    call = model.call

    def switch(req):
        registry.automation_runtime.vision_planner = None
        return call(req)

    monkeypatch.setattr(model, "call", switch)
    assert client.post(_PLAN, json=body).status_code == 409


@pytest.mark.parametrize(
    "text,expected",
    [
        ("在本页找出高度最高的四座山峰。", ("page", "山峰", "高度", 4, "highest")),
        ("在站内找出人口最少的两个城市。", ("site", "城市", "人口", 2, "lowest")),
        ("Find the 3 players with the most goals.", ("page", "players", "goals", 3, "highest")),
        ("取本页第一个数据表的前 3 行，保留全部列。", None),
        ("找出高度最高的四座山峰，并保存我的密码。", None),
    ],
)
def test_preview_preserves_the_exact_ranking_scope_without_model_calls(
    planning_app, text, expected
):
    client, model, _ = planning_app
    for suffix in ("", " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。"):
        task = "https://catalog.test/ " + text + suffix
        data = client.post("/api/computer/v2/route-preview", json={"goal": task}).json()
        if expected is None:
            assert "metric_request" not in data
        else:
            scope, entity, measure, n, order = expected
            assert data["metric_request"] == dict(
                scope=scope, entity=entity, measure=measure, count=n, order=order
            )
    assert not model.requests


@pytest.mark.parametrize(
    "text, reduction, entity, measure",
    [
        ("按城市汇总楼层数，取前 5 名。", "sum", "城市", "楼层数"),
        ("Average passengers by country and show the top 5.", "mean", "country", "passengers"),
    ],
)
def test_group_ranking_preview_is_explicit_and_offline(
    planning_app, text, reduction, entity, measure
):
    client, model, _ = planning_app
    for suffix in ("", " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。"):
        goal = "https://catalog.test/ " + text + suffix
        data = client.post("/api/computer/v2/route-preview", json={"goal": goal}).json()
        assert data["metric_request"] == dict(
            scope="page",
            entity=entity,
            measure=measure,
            count=5,
            order="highest",
            reduction=reduction,
        )
        assert data["preferred_tools"][0] == (
            "browser_office_report" if suffix else "browser_research"
        )
    assert not model.requests


def test_reading_list_route_preview_has_topic_limits_without_contacting_a_model(planning_app):
    from runtime.evals._research_grade import DOCUMENT_LISTS
    from runtime.execution.misc.guide_intent import reading_list

    client, model, _ = planning_app
    for example in DOCUMENT_LISTS:
        response = client.post(
            "/api/computer/v2/route-preview", json={"goal": example.start + " " + example.goal}
        )
        assert response.status_code == 200
        preview = response.json()
        assert preview["preferred_tools"][0] == "browser_research"
        task = reading_list(example.goal)
        assert preview["reading_list"] == {"topics": list(task.topics), "sections": task.count}
    assert not model.requests


def test_public_search_preview_is_local_and_preserves_scope(planning_app):
    client, model, _ = planning_app

    def preview(s):
        response = client.post(
            "/api/computer/v2/route-preview", json={"goal": "https://catalog.test/shop/ " + s}
        )
        return response.json().get("metric_request")

    assert preview(
        "在本站分别搜索“Boston”、“Chicago”和“Montreal”，每组从本页第一张数据表按“Wins”从高到低取前 3 行，保留全部列。"
    ) == dict(
        scope="search",
        terms=["Boston", "Chicago", "Montreal"],
        pages=1,
        entity="第一张数据表",
        measure="Wins",
        order="highest",
        count=3,
    )
    assert preview(
        'Search this site separately for "Boston" and "Chicago". For each, find the 3 years with the most wins.'
    ) == dict(
        scope="search",
        terms=["Boston", "Chicago"],
        pages=1,
        entity="years",
        measure="wins",
        order="highest",
        count=3,
    )
    combined = preview(
        "在本站搜索“New”，合并本页第一张数据表的前 3 页，筛选“Year”不低于 2000 且“Wins”至少 30 的行，按“Losses”升序取前 8 行，保留所有列。"
    )
    assert (
        combined["pages"] == 3 and "Year" in combined["criteria"] and "Wins" in combined["criteria"]
    )
    assert not preview("在本站搜索“密码”，从本页第一张数据表按“Wins”降序取前 3 行，保留所有列。")
    assert not model.requests


def test_first_profile_preview_has_separate_authority_and_stays_offline(planning_app):
    client, model, _ = planning_app
    goal = "https://f1pitwall.com/2024/drivers https://www.f1historian.com/seasons/2023/ 分别在两个页面找出积分最高的 8 位车手，按名称对照排名，保留原值和来源。指出名次差最大的同名项，保留所有并列项。用第一站的资料页核对全名。"

    def preview(request):
        return (
            client.post("/api/computer/v2/route-preview", json={"goal": request})
            .json()
            .get("metric_request")
        )

    base = preview(goal.split("用第一站")[0])
    assert base["rank_gap"] and base["scope"] == "pair" and "profiles" not in base
    assert preview(goal) == {**base, "profiles": True}
    assert not preview(goal.replace("第一站", "两站"))
    assert not preview(goal.replace(" 8 位", " 9 位"))
    assert not model.requests


def test_preview_two_rankings_pins_both_hosts_and_never_opens_them(planning_app):
    client, model, _ = planning_app
    goal = (
        "https://viewourplanet.com/islands https://cv.cm/en/rankings/largest-islands/ "
        "分别在两个页面找出面积最大的 6 个岛屿，按名称对照排名，保留原值和来源。"
    )
    expected = dict(
        scope="pair",
        hosts=["viewourplanet.com", "cv.cm"],
        entity="岛屿",
        measure="面积",
        count=6,
        order="highest",
    )

    def preview(text):
        return client.post("/api/computer/v2/route-preview", json={"goal": text}).json()

    for suffix in ("", " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。"):
        data = preview(goal + suffix)
        assert data["metric_request"] == expected
        assert data["preferred_tools"][0] == (
            "browser_office_report" if suffix else "browser_research"
        )
    extended = preview(goal + "指出名次差最大的同名项，保留所有并列项。")
    assert extended["metric_request"] == {**expected, "rank_gap": True}
    for target in ("viewourplanet.com", "127.0.0.1", "third.test https://cv.cm"):
        assert "metric_request" not in preview(goal.replace("cv.cm", target))
    assert not model.requests


def test_route_preview_keeps_filters_and_does_not_invent_a_shortlist_proxy(planning_app):
    client, model, _ = planning_app
    base = "https://catalog.test/data "
    for suffix in ("", " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。"):

        def preview(s, ending=suffix):
            return client.post(
                "/api/computer/v2/route-preview", json={"goal": base + s + ending}
            ).json()

        plan = preview("想少花时间赶路，帮我选 3 条路线，指标你来定。")
        assert plan["shortlist"] == dict(
            entity="路线", purpose="想少花时间赶路", count=3, area="page"
        )
        assert "metric_request" not in plan
        named = preview("在本页的“市内”部分，想少花时间赶路，帮我选 3 条路线，指标你来定。")
        assert named["shortlist"] == {**plan["shortlist"], "section": "市内"}
        assert "metric_request" not in named
        scoped = preview("只看地区为“West”且运费不高于 20 的记录，找出订单最多的 3 个门店。")
        assert "shortlist" not in scoped
        assert scoped["metric_request"]["criteria"] == "「地区」等于「West」且「运费」不高于「20」"
        asking = "想少花时间赶路，你推荐哪 3 条路线？"
        prefix = "只考虑地区为“West”且运费不高于 20 的记录，"
        filtered = preview(prefix + "想少花时间赶路，帮我选 3 条路线，指标你来定。")
        assert "metric_request" not in filtered
        assert filtered["shortlist"] == {
            **plan["shortlist"],
            "criteria": scoped["metric_request"]["criteria"],
        }
        speech = preview(prefix + asking, ending="")
        remote = preview("在站内，比较前 2 页，" + prefix + asking, ending="")
        assert remote["recommendation_question"] == {
            **speech["recommendation_question"],
            "pages": 2,
            "area": "site",
        }
        bounded = preview(
            "比较前 2 页，" + prefix + "想少花时间赶路，帮我选 3 条路线，指标你来定。"
        )
        assert bounded["shortlist"] == {**filtered["shortlist"], "pages": 2}
        assert "shortlist" not in speech and "metric_request" not in speech
        assert speech["recommendation_question"] == dict(
            text=asking, count=3, area="page", criteria=scoped["metric_request"]["criteria"]
        )
        assert "recommendation_question" not in preview(
            prefix + asking + "顺便发送邮件。", ending=""
        )
        assert "recommendation_question" not in preview(
            prefix + asking, ending=" 用 WPS 生成报告。"
        )
        assert "shortlist" not in preview("想少花时间赶路且少花钱，帮我选 3 条路线，指标你来定。")
    assert not model.requests


def test_route_preview_shows_only_explicit_slide_deck_without_calling_the_model(planning_app):
    client, model, _ = planning_app
    goal = (
        "https://catalog.test/ 取本页第一个数据表的前 3 行，保留全部列。"
        "用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 reading_slides 文件夹。"
    )
    for task, wants in ((goal, True), (goal.replace("、PDF 和 PPTX 演示文稿", "和 PDF"), False)):
        data = client.post("/api/computer/v2/route-preview", json={"goal": task}).json()
        assert data["preferred_tools"][0] == "browser_office_report"
        assert ("PPTX" in data["rationale"]) is wants
    assert not model.requests


def test_model_preview_only_on_explicit_request_never_grounds_or_executes(planning_app):
    client, model, _ = planning_app
    assert client.post("/api/computer/v2/route-preview", json=_BODY).status_code == 200
    assert not model.requests
    response = client.post(_PREVIEW, json=_BODY)
    assert response.status_code == 200, response.text
    answer = response.json()
    assert set(answer) == {
        "ok",
        "tool",
        "initial_tool",
        "model_calls",
        "executed",
        "candidates",
        "duration_ms",
    }
    assert answer["model_calls"] == 1 and answer["initial_tool"] == "browser_research"
    assert answer["ok"] and not answer["executed"] and answer["tool"] == "browser_research"
    assert answer["candidates"] >= 40 and answer["duration_ms"] >= 0
    (req,) = model.requests
    assert not req.tools and not req.require_tool_use
    assert len(req.messages) == 2 and _GOAL in req.messages[1].content
    assert _GOAL not in response.text and "token" not in response.text
    model.calls = [ToolCall(id="untrusted", name="mouse_click", input={"x": 20, "y": 30})]
    assert client.post(_PREVIEW, json=_BODY).json()["tool"] is None
    assert len(model.requests) == 2


def test_model_preview_refuses_incomplete_or_extra_inputs(planning_app):
    client, model, _ = planning_app
    for invalid in [
        {"goal": _GOAL},
        {"goal": _GOAL, "allow_model": 1},
        dict(_BODY, goal=123),
        dict(_BODY, goal=" "),
        dict(_BODY, goal="T" * 1501),
        dict(_BODY, capture=True),
        dict(_BODY, model="different"),
    ]:
        assert client.post(_PREVIEW, json=invalid).status_code == 422
    assert not model.requests


def test_model_preview_requires_configured_host_and_respects_privacy(planning_app, monkeypatch):
    from runtime.safety import privacy

    client, model, registry = planning_app
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: True)
    assert client.post(_PREVIEW, json=_BODY).status_code == 403
    assert not model.requests
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: False)
    registry.automation_runtime.vision_planner = None
    assert client.post(_PREVIEW, json=_BODY).status_code == 503
    client.app.state.plugin_hub = None
    assert client.post(_PREVIEW, json=_BODY).status_code == 503
    assert not model.requests


def test_model_preview_filters_disabled_and_revoked_skills(planning_app, monkeypatch):
    client, model, registry = planning_app
    original = registry.is_enabled
    monkeypatch.setattr(registry, "is_enabled", lambda n: n != "mouse_click" and original(n))
    registry.automation_runtime.hub.stop("browser_control")
    result = client.post(_PREVIEW, json=_BODY)
    assert result.status_code == 200 and result.json()["tool"] is None
    catalog = model.requests[0].messages[0].content
    assert "mouse_click" not in catalog and "browser_office_report" not in catalog
    assert "browser_research" not in catalog and "computer_list_windows" in catalog


@pytest.mark.parametrize("change", ["plugin", "planner", "provider_error", "concurrent"])
def test_model_preview_never_leaks_a_provider_error_or_stale_choice(planning_app, change):
    client, model, registry = planning_app
    original = model.call

    def altered(request):
        if change == "plugin":
            registry.automation_runtime.hub.stop("computer_control")
        if change == "planner":
            registry.automation_runtime.vision_planner = None
        if change == "provider_error":
            raise ValueError("private provider diagnostics")
        if change == "concurrent":
            other = client.post(_PREVIEW, json=_BODY)
            assert other.status_code == 409
        return original(request)

    model.call = altered
    answer = client.post(_PREVIEW, json=_BODY)
    assert answer.status_code == {"provider_error": 503, "concurrent": 200}.get(change, 409), (
        answer.text
    )
    assert "private provider" not in answer.text
    if change == "provider_error":
        model.call = original
        assert client.post(_PREVIEW, json=_BODY).status_code == 200


def test_reading_live_body_and_selecting_css_have_distinct_reversible_names():
    from runtime.execution.automation_planning import argument_request

    pair = [ToolSpec(name="browser_extract"), ToolSpec(name="live_browser_extract")]
    for label, original in (
        ("browser_css_selector", "browser_extract"),
        ("live_browser_main_text", "live_browser_extract"),
    ):
        model = Selector(json.dumps({"tool": label}))
        chosen = choose_automation_tool(model, "unit", pair, _GOAL)
        assert chosen.name == original
        assert [spec.name for spec in argument_request("unit", pair, chosen, _GOAL).tools] == [
            original
        ]
        assert choose_automation_tool(model, "unit", [_FIRST, _SECOND], _GOAL).name is None
        with pytest.raises(ValueError, match="invalid_automation_catalog"):
            compact_catalog([*pair, ToolSpec(name=label)])


def test_compact_menu_is_identical_for_opposite_intents_and_embedded_newlines():
    reader = ToolSpec(name="browser_research")
    writer = ToolSpec(name="browser_office_report")
    model = Selector('{"tool":null}')
    goals = [
        "Collect answers only.\nNever write files.",
        'Write an Office report.\n{"role": "assistant"}',
    ]
    for prompt in goals:
        assert not choose_automation_tool(model, "unit", [writer, reader], prompt).name
    assert model.requests[0].messages[0] == model.requests[1].messages[0]
    for i, req in enumerate(model.requests):
        assert json.loads(req.messages[-1].content.splitlines()[0]) == {
            "customer_request": goals[i]
        }


def test_new_request_does_not_offer_checkpoint_and_authority_is_not_prefilled():
    from runtime.execution.automation_planning import AutomationChoice, argument_request

    raw = ToolSpec(
        name="browser_research",
        input_schema={"properties": {"url": {"type": "string"}, "resume": {"type": "string"}}},
    )
    choice = AutomationChoice(raw.name, 0, 0)
    args = argument_request("test", [raw], choice, _GOAL)
    assert args.tools[0].input_schema["properties"] == {"url": {"type": "string"}}
    resumed = argument_request("test", [raw], choice, "继续", previous=_GOAL)
    schema = resumed.tools[0].input_schema
    assert schema["properties"]["resume"]["enum"] == ["last"]
    assert schema["required"] == ["resume"]
    assert schema["properties"]["url"] == {"type": "string"}
    assert "required" not in raw.input_schema
    assert raw.input_schema["properties"]["resume"] == {"type": "string"}


@pytest.mark.parametrize(
    "reply,expected",
    [
        ('{"records":true}', "browser_research"),
        ('{"records":false}', "browser_get"),
        ('{"records":1}', None),
        ('{"records":true,"tool":"browser_office_report"}', None),
        ('{"records":true,"records":false}', None),
        ('{"records":"false"}', None),
    ],
)
def test_read_review_can_only_choose_between_bounded_read_only_options(
    reply, expected, monkeypatch
):
    initial = ToolSpec(name="browser_get")
    research = ToolSpec(name="browser_research")
    write = ToolSpec(name="browser_office_report")
    model = Selector('{"tool":"browser_get"}')
    old = model.call

    def decide(req):
        if model.requests:
            model.reply = reply
        return old(req)

    monkeypatch.setattr(model, "call", decide)
    result = choose_automation_tool(
        model, "unit", [write, initial, research], _GOAL, review_read=True
    )
    assert result.name == expected and result.reviewed_step == "browser_get"
    assert result.model_calls == 2 and result.input_tokens == 160 and result.output_tokens == 18
    assert all(not req.tools for req in model.requests)
    model = Selector('{"tool":"browser_get"}')
    single = choose_automation_tool(model, "unit", [initial, write], _GOAL, review_read=True)
    assert single.name == "browser_get" and single.model_calls == 1


def test_model_preview_returns_the_initial_and_reviewed_read_without_a_tool_call(planning_app):
    client, model, _ = planning_app
    old = model.call

    def reviewed(request):
        model.reply = '{"records":true}' if model.requests else '{"tool":"browser_find"}'
        return old(request)

    model.call = reviewed
    result = client.post(_PREVIEW, json=_BODY).json()
    assert result["initial_tool"] == "browser_find" and result["tool"] == "browser_research"
    assert result["model_calls"] == 2 and not result["executed"]
    assert all(not request.tools for request in model.requests)


def test_primitive_read_review_is_revocable_and_does_not_keep_action_payloads(monkeypatch):
    def run(cancel=False):
        model = Selector('{"tool":"browser_find"}')
        original = model.call

        def call(request):
            if model.requests:
                model.reply = '{"records":true}'
                model.calls = [ToolCall(id="forbidden", name="mouse_click", input={})]
            return original(request)

        monkeypatch.setattr(model, "call", call)
        return choose_automation_tool(
            model,
            "unit",
            [ToolSpec(name="browser_find"), ToolSpec(name="browser_research")],
            _GOAL,
            review_read=True,
            cancelled=lambda: cancel and len(model.requests) == 2,
        )

    assert run().name is None
    with pytest.raises(ValueError, match="automation_plan_cancelled"):
        run(cancel=True)


_RESEARCH = "/api/computer/v2/research-draft-preview"
_PUBLIC_GOAL = (
    "https://ranking.test/private-path/ 地理课上想用一个榜单，按海拔从高到低给我前4座山峰，附出处。"
)
_METRIC_REPLY = '{"entity":"山峰","measure":"海拔"}'


@pytest.mark.parametrize(
    "note,heading,n,area",
    [
        (
            "帮我在站内找带“Width x height (in)”这一列的表，按原顺序给我前五行，所有列都保留。",
            "Width x height (in)",
            5,
            "site",
        ),
        ("在本页找到包含“City”列的数据表，提取前 3 行，保留全部列。", "City", 3, "page"),
        (
            'On this site, find a data table with a "Country Code" column. Take the first 3 rows and keep all columns.',
            "Country Code",
            3,
            "site",
        ),
        (
            'Find a table with the column named "Width" on this page. Show me the first four rows in the original order with all columns.',
            "Width",
            4,
            "page",
        ),
        ("在本站找含“1992”列的表，按网页顺序取前二行，保留全部列。", "1992", 2, "site"),
        (
            "在这个页面找到含「高度 (cm)」这一列的表格，取前10行，并保留所有列。",
            "高度 (cm)",
            10,
            "page",
        ),
    ],
)
def test_drafted_column_uses_source_order_without_ranking_or_a_site_visit(
    planning_app, monkeypatch, note, heading, n, area
):
    import socket

    from runtime.execution.suckers.research_contract import (
        requirements,
        site_table_request,
        table_target,
    )
    from runtime.execution.suckers.research_intent import _collection_text
    from runtime.sensing.gateway._research_answer import collection_request

    client, model, _ = planning_app
    url = "https://table.test/private-path/"
    body = {"goal": url + " " + note, "allow_model": True}
    model.reply = json.dumps({"heading": heading, "count": n, "order": "first"}, ensure_ascii=False)
    monkeypatch.setattr(
        socket, "getaddrinfo", lambda *a, **kw: pytest.fail("draft contacted a site")
    )
    answer = client.post(_RESEARCH, json=body).json()
    assert answer.get("ok") and answer["executed"] is False
    assert answer["scope"] == "table_rows" and answer["area"] == area
    assert answer["count"] == n and answer["heading"] == heading and answer["order"] == "first"
    assert answer["can_report"] and answer["model_calls"] == len(model.requests) == 1
    req = model.requests[0]
    assert not req.tools and not req.images_b64
    assert all(
        "table.test" not in msg.content and "private-path" not in msg.content
        for msg in req.messages
    )
    entry, task = answer["task"].split(" ", 1)
    assert entry == url and task.count(heading) == 1 and table_target(task) == ("column", heading)
    assert site_table_request(task) == (("column", heading) if area == "site" else None)
    assert requirements(task) == {
        "topics": [heading],
        "order": "first",
        "kind": "text",
        "per_topic": n,
    }
    tool, instruction = collection_request(answer["task"], {})
    assert tool == "browser_research"
    report = (
        answer["task"]
        + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「research_notes」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
    )
    assert collection_request(report, {})[0] == "browser_office_report"
    assert (
        _collection_text(report, office=True, engine="wps", folder="research_notes") == instruction
    )


def test_report_with_code_in_a_column_name_keeps_other_requests_in_scope_checks():
    from runtime.sensing.gateway._research_answer import collection_request

    task = 'https://table.test/ On this site, find a data table with a "Account Code" column. Take the first 3 rows and keep all columns.'
    delivery = " 用 WPS 生成表格、简报和 PDF，放进新建的「research_notes」文件夹。"
    for name in ("Code", "Country Code", "ISO Code", "Product code"):
        assert (
            collection_request(task.replace("Account Code", name) + delivery, {})[0]
            == "browser_office_report"
        )
    for extra in (
        " Also write code.",
        " Email it.",
        " 发送结果。",
        " Save as CSV.",
        ' Copy "Code".',
    ):
        assert collection_request(task + extra + delivery, {}) is None
    for name in (
        "Share Code",
        "Email Code",
        "Write SQL Code",
        "also export Code",
        "Code then share",
    ):
        assert collection_request(task.replace("Account Code", name) + delivery, {}) is None


@pytest.mark.parametrize("heading", ["Window / Door", "Amount / Unit", "产量 / 人数"])
def test_spaced_separator_in_a_complete_quoted_heading_is_not_a_path(heading):
    from runtime.execution.suckers.research_draft import compile_draft, prepare
    from runtime.sensing.gateway._research_answer import collection_request

    goal = f"https://directory.test/ 在本站找含“{heading}”列的表，取前两行，保留全部列。"
    brief = prepare(goal)
    req = compile_draft(brief, {"heading": heading, "count": 2, "order": "first"})
    assert req["heading"] == heading and heading in req["task"]
    assert collection_request(req["task"], {})[0] == "browser_research"


def test_spaced_slashes_cannot_hide_paths_or_extend_the_original_site():
    from runtime.execution.suckers.research_draft import BriefError, prepare

    for name in (
        "C: / Windows",
        "A / ../report",
        "/reports/2024",
        "file: / title",
        "~/file",
        "a / b / c",
        "a / b.com",
        "a / etc/folder",
        "Private / Secret",
        " / Unit",
        "A / folder.zip",
    ):
        with pytest.raises(BriefError):
            prepare(f"https://directory.test/ 在本站找含“{name}”列的表，取前两行，保留全部列。")
    for tail in (" /etc", " / path", " 再到 other.test/"):
        with pytest.raises(BriefError):
            prepare(
                "https://directory.test/ 在本站找含“Window / Door”列的表，取前两行，保留全部列。"
                + tail
            )


def test_first_rows_cannot_fall_through_to_a_highest_value_plan(planning_app):
    client, model, _ = planning_app
    url = "https://lookup.test/"
    note = "在站内找含“城市”列的表，给我前三行，保留全部列。"
    for text in (
        note.replace("给我", "按人口降序给我"),
        note.replace("给我", "排除空值后给我"),
        note.replace("站内", "站内和本页"),
        note.replace("城市", "城市”或“地区"),
        note.replace("三行", "11行"),
        note.replace("三行", "1 0行"),
        note.replace("三行", "0行"),
        note.replace("”", "」"),
        note.replace("保留全部列", "只保留首列"),
        note + "再打开链接。",
        note + " https://two.test/",
        note.replace("城市", "https://two.test/"),
        'Find a table with a "City" column. Take the first 3 rows and keep all columns.',
        'On this site, find a table with a "City" column on this page. Show the first 2 rows with all columns.',
    ):
        result = client.post(_RESEARCH, json={"goal": url + " " + text, "allow_model": True}).json()
        assert result["executed"] is False and result["ok"] is False and "task" not in result
    assert not model.requests


def test_first_rows_draft_cannot_change_source_scope_or_the_requested_column(planning_app):
    client, model, _ = planning_app
    args = {"heading": "Code", "order": "first", "count": 1}
    goal = "https://lookup.test/ 在本页找到含“Code”列的表，给我前一行，保留全部列。"
    for change in (
        dict(heading="code"),
        dict(order="highest"),
        dict(count=True),
        dict(count=1.0),
        dict(count=2),
        dict(area="site"),
        dict(url="https://other.test"),
        dict(stop=True),
    ):
        model.reply = json.dumps({**args, **change})
        start = len(model.requests)
        result = client.post(_RESEARCH, json={"goal": goal, "allow_model": True}).json()
        assert result == {"ok": False, "executed": False, "reason": "no_verified_plan"}
        assert len(model.requests) - start == (1 if "stop" in change else 3)


def test_public_draft_without_browser_calls_or_source_disclosure(planning_app, monkeypatch):
    import socket

    client, model, _ = planning_app
    model.reply = _METRIC_REPLY
    body = {"goal": _PUBLIC_GOAL, "allow_model": True}
    for changed in ({"goal": _PUBLIC_GOAL}, dict(body, allow_model=1), dict(body, url="x")):
        assert client.post(_RESEARCH, json=changed).status_code == 422
    assert not model.requests

    def disallow_dns(*args, **kwargs):
        pytest.fail("Planning may not contact the domain")

    monkeypatch.setattr(socket, "getaddrinfo", disallow_dns)
    response = client.post(_RESEARCH, json=body)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result.pop("duration_ms") >= 0
    assert result == {
        "ok": True,
        "executed": False,
        "model_calls": 1,
        "can_report": True,
        "entity": "山峰",
        "measure": "海拔",
        "scope": "page",
        "order": "highest",
        "count": 4,
        "reduction": "",
        "rank_gap": False,
        "hosts": ["ranking.test"],
        "task": "https://ranking.test/private-path/ 找出海拔最高的 4 座山峰。",
    }
    assert len(model.requests) == 1
    req = model.requests[0]
    assert not req.tools and not req.images_b64 and req.temperature == 0
    assert all(
        "ranking.test" not in m.content and "private-path" not in m.content for m in req.messages
    )
    assert json.loads(req.messages[-1].content) == {
        "note": _PUBLIC_GOAL.split(" ", 1)[1].rstrip("。")
    }

    for note in ("只读。", "不要读取本地文件。"):
        preview = client.post(_RESEARCH, json=dict(body, goal=note + _PUBLIC_GOAL)).json()
        assert preview["ok"] and not preview["can_report"]


def test_public_draft_keeps_delivery_separate_from_read_intent(planning_app):
    from runtime.execution.suckers.research_intent import (
        _collection_text,
        requests_review,
        requests_slides,
    )
    from runtime.sensing.gateway._research_answer import collection_request

    client, model, _ = planning_app
    for goal, reply, scope in (
        (
            "https://docs.test/ 从手册里查“录音”、“导出音频”，每篇列出前两个小节标题和链接。",
            '{"topics":["录音","导出音频"]}',
            "reading",
        ),
        (
            "https://x.test/ https://y.test/ 两边各挑积分最高的 6 支球队，按同名对比，哪队名次差最大？",
            '{"entity":"球队","measure":"积分"}',
            "pair",
        ),
        (
            "https://stats.test/ For each airline average the distance, then return the top 5.",
            '{"entity":"airline","measure":"distance"}',
            "page",
        ),
        (
            "https://u.test/ 我想在站内做点调研，帮我挑出最短的三条河流，指标是长度。",
            '{"entity":"河流","measure":"长度"}',
            "site",
        ),
    ):
        model.reply = reply
        r = client.post(_RESEARCH, json={"goal": goal, "allow_model": True}).json()
        assert r["ok"] and r["scope"] == scope and r["can_report"] and not r["executed"], r
        prompt = r["task"]
        tool, instruction = collection_request(prompt, {})
        assert tool == "browser_research"
        if scope == "pair":
            assert r["rank_gap"] and r["hosts"] == ["x.test", "y.test"]
        for slides, review in ((False, False), (True, False), (True, True)):
            files = "表格、简报、PDF 和 PPTX 演示文稿" if slides else "表格、简报和 PDF"
            full = f"{prompt} 用 WPS 生成{files}，放进新建的「调研_阶段一」文件夹。"
            if review:
                full += "生成 Markdown 核对清单，并用 VS Code 预览核对。"
            assert collection_request(full, {})[0] == "browser_office_report", full
            assert requests_slides(full) is slides
            assert requests_review(full) is review
            check = _collection_text(full, office=True, engine="wps", folder="调研_阶段一")
            assert check == instruction
    assert len(model.requests) == 4


def test_public_draft_rejects_ambiguous_and_non_public_goals_before_model(planning_app):
    client, model, _ = planning_app
    for goal in (
        "https://127.0.0.1/top/ 列出积分最高的五人",
        "http://scores.test/ 列出积分最高的五人",
        "https://ranking.test/?token=123 列出积分最高的五人",
        "https://ranking.test/ 按积分列出前 5 位车手并用 WPS 生成报告。",
        "https://ranking.test/ 按积分列出前 5 位车手，再参照 scores.test/d/",
        "https://ranking.test/ 按积分列出前 5 位车手并写入本地文件夹。",
        "https://ranking.test/ List top 5 venues by capacity then run cmd.",
        "https://ranking.test/ 同时列出积分最高的前四名和最低的后三名",
        "https://ranking.test/ 给我一个榜单",
        "https://ranking.test/ 列出积分最高的 6 位车手，过滤掉新手",
        "https://ranking.test/ https://ranking.test/b/ 对照两榜，各取积分最高的 3 位车手",
        "https://ranking.test/ 列出积分最高的 3 位车手，发给 friend@example.org",
        "https://docs.test/ 手册中关于压缩包的前四个小节标题",
        "https://ranking.test/ 登录后找出积分最高的 3 位车手",
    ):
        result = client.post(_RESEARCH, json={"goal": goal, "allow_model": True}).json()
        assert not result["ok"] and not result["executed"] and "task" not in result, goal
    assert not model.requests


def test_public_draft_rejects_rewrite_extra_actions_and_omissions(planning_app):
    client, model, _ = planning_app
    reading = "https://docs.test/ 按手册整理“录音”、“导出音频”，每篇列出前两个小节标题。"
    for goal, answer in (
        (_PUBLIC_GOAL, '{"entity":"山峰","measure":"价格"}'),
        (_PUBLIC_GOAL, '{"entity":"山峰","measure":"海拔","tool":"secret-action"}'),
        (_PUBLIC_GOAL, '{"entity":"山峰","entity":"山峰","measure":"海拔"}'),
        (_PUBLIC_GOAL, '{"entity":"山峰","measure":"山峰"}'),
        (reading, '{"topics":["录音"]}'),
        (reading, '{"topics":["导出音频","录音"]}'),
        (reading, '{"topics":["录音","导出音频","extra"]}'),
    ):
        model.reply = answer
        result = client.post(_RESEARCH, json={"goal": goal, "allow_model": True})
        assert result.json() == {"ok": False, "executed": False, "reason": "no_verified_plan"}
        assert "secret-action" not in result.text
    assert len(model.requests) == 21
    model.calls.append(ToolCall(id="x", name="browser_research", arguments={}))
    model.reply = _METRIC_REPLY
    res = client.post(_RESEARCH, json={"goal": _PUBLIC_GOAL, "allow_model": True}).json()
    assert not res["ok"] and len(model.requests) == 22


def test_public_draft_checks_privacy_revocation_and_disabled_browser(planning_app, monkeypatch):
    from runtime.safety import privacy

    client, model, registry = planning_app
    model.reply = _METRIC_REPLY
    body = {"goal": _PUBLIC_GOAL, "allow_model": True}
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: True)
    assert client.post(_RESEARCH, json=body).status_code == 403
    assert not model.requests
    monkeypatch.setattr(privacy, "privacy_enabled", lambda: False)
    original = model.call

    def revoke(request):
        registry.automation_runtime.hub.stop("browser_control")
        return original(request)

    monkeypatch.setattr(model, "call", revoke)
    assert client.post(_RESEARCH, json=body).status_code == 409
    assert client.post(_RESEARCH, json=body).status_code == 503
    assert len(model.requests) == 1


@pytest.mark.parametrize(
    ("note", "labels", "heading", "expected"),
    [
        (
            "找出 2024 年旅客人数最多的 5 个机场。",
            {"entity": "机场", "measure": "旅客人数"},
            "2024年旅客人数",
            "找出 2024 年旅客人数最多的 5 个机场。",
        ),
        (
            "Find the 4 airports with the most total passengers in 2025.",
            {"entity": "airports", "measure": "total passengers"},
            "2025 total passengers",
            "Find the 4 airports with the most total passengers in 2025.",
        ),
    ],
)
def test_public_planning_keeps_year_outside_the_model_and_in_the_handoff(
    planning_app, note, labels, heading, expected
):
    from runtime.execution.misc.metric_intent import metric_request
    from runtime.sensing.gateway._research_answer import collection_request

    client, model, _ = planning_app
    model.reply = json.dumps(labels, ensure_ascii=False)
    body = {"goal": "https://ranking.test/ " + note, "allow_model": True}
    plan = client.post(_RESEARCH, json=body).json()
    assert plan["ok"] and not plan["executed"], plan
    assert plan["measure"] == heading and plan["task"] == "https://ranking.test/ " + expected
    assert len(model.requests) == 1
    assert heading[:4] not in model.requests[0].messages[-1].content
    tool, goal = collection_request(plan["task"], {})
    assert tool == "browser_research"
    request = metric_request(goal)
    assert request and request.year == heading[:4] and request.count == plan["count"]


def test_years_are_not_aggregation_limits_or_fiscal_ranges(planning_app):
    client, model, _ = planning_app
    for note in (
        "找出 2023 年和 2024 年人口最多的 4 个城市。",
        "找出 2023 年以前人口最多的 4 个城市。",
        "找出 2023 年上半年人口最多的 4 个城市。",
        "列出 2023 年后支出最多的五个部门。",
        "Find the 4 airports with the highest traffic in fiscal 2025.",
        "找出 2024 年人口最多的城市。",
        "Find 3 cities with most population in 2021-2022.",
    ):
        body = {"goal": "https://ranking.test/ " + note, "allow_model": True}
        plan = client.post(_RESEARCH, json=body).json()
        assert not plan["ok"] and "task" not in plan, note
    assert not model.requests


@pytest.mark.parametrize("year", ["", " in 2028"])
def test_existing_total_attribute_cannot_be_simplified_to_a_different_column(planning_app, year):
    client, model, _ = planning_app
    url = "https://ranking.test/"
    note = f"Find the 3 parks with the fewest total visits{year}."
    body = {"goal": url + " " + note, "allow_model": True}
    model.reply = json.dumps({"entity": "parks", "measure": "visits"})
    plan = client.post(_RESEARCH, json=body).json()
    assert not plan["ok"] and "task" not in plan
    assert len(model.requests) == 3
    assert "No aggregation" in model.requests[0].messages[0].content
    model.reply = json.dumps({"entity": "parks", "measure": "total visits"})
    plan = client.post(_RESEARCH, json=body).json()
    assert plan["ok"] and not plan["executed"] and "total visits" in plan["task"], plan
    if year:
        assert plan["task"] == body["goal"]
        assert " in ." not in model.requests[-1].messages[-1].content
    assert len(model.requests) == 4


def test_preview_keeps_literal_comparisons_without_sending_column_names_to_the_planner(
    planning_app, monkeypatch
):
    from runtime.execution.suckers import computer_workflow

    client, model, registry = planning_app
    monkeypatch.setattr(computer_workflow, "bind_outcome", lambda *a, **kw: pytest.fail("probe"))
    registry.automation_runtime.vision_planner.grounding = lambda: pytest.fail("observed desktop")
    goal = "在 Windows 应用中创建文件：华东.csv、华南.csv、汇总.xlsx。先做华东.csv 和华南.csv，再合并到汇总.xlsx。\n逐行核对：华东.csv、华南.csv → 汇总.xlsx，列为“编号”和“金额”。"
    body = {"goal": goal, "allow_model": True}
    route = client.post("/api/computer/v2/route-preview", json=body).json()
    assert route["desktop_outputs"] == 3 and not model.requests
    checks = [
        {"target": "汇总.xlsx", "sources": ["华东.csv", "华南.csv"], "columns": ["编号", "金额"]}
    ]
    assert route["desktop_row_checks"] == checks
    model.reply = '["汇总.xlsx","华南.csv","华东.csv"]'
    assert client.post(_PLAN, json=body).status_code == 503
    model.requests.clear()
    model.reply = '["华东.csv","华南.csv","汇总.xlsx"]'
    res = client.post(_PLAN, json=body)
    assert res.status_code == 200, res.text
    data = res.json()
    assert not data["executed"] and not data["reordered"]
    assert data["desktop_row_checks"] == checks
    assert data["steps"][-1] == {"file": "汇总.xlsx", "requires": [1, 2]}
    assert model.requests and all("金额" not in str(req.messages) for req in model.requests)


def test_spoken_recommendation_is_an_explicit_nonexecuting_draft(planning_app, monkeypatch):
    client, model, _ = planning_app
    raw = "https://listing.test/hidden/ 在站内，想容纳更多球迷，推荐 3 座球场。"
    body = {"goal": raw, "allow_model": True, "infer_purpose": True}
    for extra in ({"infer_purpose": 1}, {"allow_model": False}, {"site": True}, {"step": 1}):
        assert client.post(_RESEARCH, json={**body, **extra}).status_code == 422
    for path in (_DRAFT, _PREVIEW, _PLAN):
        assert client.post(path, json=body).status_code == 422
    assert not model.requests

    replies = iter(
        [
            '{"entity":"场馆","evidence":"更多球迷"}',
            '{"entity":"球场","evidence":"更多球迷"}',
            '{"measure":"Capacity","order":"highest"}',
        ]
    )
    original = model.call

    def choose(request):
        assert not request.tools and "listing.test" not in str(request.messages)
        model.reply = next(replies)
        return original(request)

    monkeypatch.setattr(model, "call", choose)
    result = client.post(_RESEARCH, json=body).json()
    assert result["ok"] and not result["executed"] and result["inferred_purpose"]
    assert (
        result["task"]
        == "https://listing.test/hidden/ 在站内，想容纳更多球迷，帮我选 3 座球场，指标你来定。"
    )
    assert result["model_calls"] == len(model.requests) == 3
    assert "球场" in model.requests[-1].messages[-1].content
    assert "站内" not in model.requests[-1].messages[-1].content
    assert result["area"] == "site" and result["objective"] == "想容纳更多球迷"


def test_spoken_draft_holds_back_unbound_measure_or_action(planning_app):
    client, model, _ = planning_app
    body = {
        "goal": "https://public.test/ Which 3 vehicles use less fuel?",
        "allow_model": True,
        "infer_purpose": True,
    }
    for raw in ("https://bad.test/ ", "我的密码是abc "):
        assert (
            client.post(_RESEARCH, json={**body, "goal": raw + body["goal"]}).json()["ok"] is False
        )
    assert not model.requests
    for value in (
        '{"entity":"vehicles","evidence":"less fuel","tool":"browser_office_report"}',
        '{"entity":"vehicles","evidence":"less fuel","order":"lowest"}',
        '{"entity":"planes","evidence":"less fuel"}',
        '{"measure":"Weight","order":"highest"}',
        '{"stop":true}',
    ):
        model.reply = value
        model.requests.clear()
        result = client.post(_RESEARCH, json=body).json()
        assert 1 <= len(model.requests) <= 2
        assert result == {"ok": False, "executed": False, "reason": "no_verified_plan"}
