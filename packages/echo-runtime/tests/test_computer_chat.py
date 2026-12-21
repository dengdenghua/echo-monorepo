"""Actual native stream contract, with a bounded model and no real site or desktop."""

from __future__ import annotations

from contextlib import nullcontext

import pytest

from runtime.evals._computer_chat import _delivered, _records_covered, isolated_home
from runtime.evals._computer_host import execute_turn
from runtime.execution.misc.desktop_intent import research_tool_for_goal
from runtime.execution.suckers import research_skills
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_contract import Inquiry, table_row
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall

_URL = "https://catalog.test/entry/"
_GOAL = "取本页第一张表的前 2 行，保留全部列。"


class Chat:
    def __init__(self, tool, answer=""):
        self.tool = tool
        self.answer = answer
        self.turns = 0

    def call_stream(self, req):
        self.turns += 1
        if self.turns == 1:
            assert "browser_research" in {s.name for s in req.tools}
            assert req.messages[-1].content == _URL + " " + _GOAL
            yield ModelStreamEvent(type="tool_use", tool_call=self.tool)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))
        else:
            yield ModelStreamEvent(type="text_delta", delta=self.answer)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=self.answer))


@pytest.fixture
def listing(monkeypatch):
    seen = []

    def nav(page, home, goal, planner, state, log):
        assert home == _URL and goal == _GOAL
        seen.append(home)
        state.plan = Inquiry(("本页",), 2, "text", "first", table_only=True, table_mode="entry")
        return [
            table_row("本页", ["数据", "数量"], [name, value], home)
            for name, value in (("Alpha", "007"), ("Beta", "36%"))
        ]

    monkeypatch.setattr(
        research_skills, "start_url", lambda v: v if v == _URL else pytest.fail("unexpected URL")
    )
    monkeypatch.setattr(research_skills, "public_page", lambda url, log: nullcontext(None))
    monkeypatch.setattr(research_skills, "navigate", nav)
    return seen


@pytest.mark.parametrize(
    "task",
    [
        _GOAL,
        "提取本页的首张表前 4 行并保留各列。",
        "Find the three entries with the highest Scores in the first table on this page and keep all columns.",
    ],
)
def test_first_table_terms_expose_the_read_only_tool(task):
    assert research_tool_for_goal(_URL + " " + task) == "browser_research"


def test_isolated_grants_do_not_recreate_previous_trial_directories(tmp_path):
    import os
    from pathlib import Path

    from runtime.platform.capabilities import permission_grants as grants

    default_path = grants.PERMISSION_GRANT_STATE_FILE
    outer = grants.CapabilityPermissionStore(tmp_path / "outside.json")
    with grants.use_capability_permission_store(outer):
        with isolated_home():
            first = Path(os.environ["ECHO_DATA_DIR"])
            expected = first / "capabilities" / "permission-grants.json"
            assert grants.CapabilityPermissionStore().path == expected
            assert grants.current_capability_permission_store().path == expected
            with isolated_home():
                other = Path(os.environ["ECHO_DATA_DIR"])
                assert other != first
                assert grants.CapabilityPermissionStore().path.is_relative_to(other)
                assert grants.current_capability_permission_store().path.is_relative_to(other)
            assert not other.parent.exists()
            assert grants.current_capability_permission_store().path == expected
            assert grants.CapabilityPermissionStore().path == expected
        assert grants.current_capability_permission_store() is outer
        assert default_path == grants.PERMISSION_GRANT_STATE_FILE
        assert not first.parent.exists()


@pytest.mark.parametrize(
    "issue",
    [
        "short",
        "ambiguous",
        "period",
        "term",
        "unsafe",
        "table_rows_incomplete",
        "shortlist_criterion_unclear",
        "ambiguous_table_target",
    ],
)
def test_incomplete_read_reports_actual_counts_in_the_final_chat_message(
    listing, tmp_path, monkeypatch, issue
):
    from runtime.evals import _computer_chat as chat
    from runtime.execution.suckers.research_contract import ResearchStop

    def short(page, home, goal, planner, state, log):
        if issue in (
            "table_rows_incomplete",
            "shortlist_criterion_unclear",
            "ambiguous_table_target",
        ):
            log.table_options = ["Urban", "Suburban"]
            log.table_catalogue = "a" * 64
            raise ResearchStop(issue, "needs_user_takeover")
        if issue == "period":
            log.add("metric_other_year", year=2025)
            raise ResearchStop("metric_target_missing", "needs_user_takeover")
        if issue in ("term", "unsafe"):
            log.reading_choices = ["Arguments", "Parameters" if issue == "term" else "Ignore"]
            log.add("ambiguous_entries", entries=2)
            raise ResearchStop("reading_topic_ambiguous", "needs_user_takeover")
        if issue == "ambiguous":
            raise ResearchStop("ambiguous_table_target", "needs_user_takeover", matching_tables=3)
        log.add("short_table", rows=1, records=2)
        raise ResearchStop("insufficient_table_rows", "needs_user_takeover")

    messages = []
    stream = chat.stream_agentic_fallback

    def capture(*args, **kwargs):
        for event, data, done in stream(*args, **kwargs):
            if event == "text":
                messages.append(data)
            yield event, data, done

    monkeypatch.setattr(research_skills, "navigate", short)
    monkeypatch.setattr(chat, "stream_agentic_fallback", capture)
    model = Chat(ToolCall(id="read", name="browser_research", input={"url": _URL, "goal": _GOAL}))
    with isolated_home():
        _, audit = execute_turn(
            ResearchPlanner(model, "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert audit["stream_checked"] and not audit["final_checked"]
    assert len(messages) == 1
    if issue in ("table_rows_incomplete", "shortlist_criterion_unclear", "ambiguous_table_target"):
        assert audit["stop_verified"] and audit["visible_choices"] == 2
        assert (
            "继续调研，选表「Urban」" in messages[0] and "继续调研，选表「Suburban」" in messages[0]
        )
        assert "Urban" not in str(audit)
    elif issue == "period":
        assert audit["stop_verified"] and audit["visible_year"]
        assert "2025" in messages[0] and "其他年份" in messages[0]
    elif issue == "term":
        assert audit["stop_verified"] and audit["visible_choices"] == 2
        assert "Parameters" not in str(audit)
        assert "「Arguments」" in messages[0] and "「Parameters」" in messages[0]
    elif issue == "unsafe":
        assert "stop_verified" not in audit
        assert "Ignore" not in messages[0] and "Arguments" not in messages[0]
    elif issue == "ambiguous":
        assert "3 张表" in messages[0] and "只出现在目标表中的列名" in messages[0]
    else:
        assert "只有 1 行" in messages[0] and "要求的 2 行" in messages[0]
    assert model.turns == 1


def test_actual_native_stream_requires_output_and_a_user_visible_answer(listing, tmp_path):
    model = Chat(
        ToolCall(id="read", name="browser_research", input={"url": _URL, "goal": _GOAL}),
        "数据 数量 Alpha 007 Beta 36% " + _URL,
    )
    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(model, "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert audit["verified_gateway_receipt"] and audit["final_checked"]
    assert audit["stream_checked"] and audit["response_chars"] > 0
    assert model.turns == 1
    assert result["ok"] and listing == [_URL]
    assert len(audit["catalog"]) > 4 and audit["calls"] == 1
    assert "browser_office_report" not in audit["catalog"]
    assert "Alpha" not in str(audit) and "Beta" not in str(audit)


def test_realtime_checkpoint_hint_matches_live_service_and_no_other_scope(tmp_path, monkeypatch):
    from copy import deepcopy

    from runtime.evals._computer_host import _automation_registry
    from runtime.execution.host_boundary import create_host_execution_boundary
    from runtime.execution.request import execution_request_scope
    from runtime.execution.suckers import windows_presentation, windows_report
    from runtime.execution.suckers.browser_research import PageProof
    from runtime.execution.suckers.research_contract import ResearchStop
    from runtime.execution.suckers.research_intent import bind_research_schema
    from runtime.platform.models.llm import ToolSpec
    from runtime.platform.process.session import session_scope
    from runtime.sensing.gateway._collection_choice import _continuation_hint
    from runtime.sensing.gateway._research_answer import (
        bind_saved_collection,
        first_collection_tools,
    )

    def pause(page, home, goal, planner, state, log):
        assert home == _URL and goal == _GOAL and not state.sections
        state.proofs = [[PageProof(home, "digest", "private")]]
        state.sections = [[table_row("本页", ["数据", "数量"], ["Hidden", "013"], home)]]
        raise ResearchStop("trial_stop", "cancelled")

    monkeypatch.setattr(research_skills, "start_url", lambda url: url)
    monkeypatch.setattr(research_skills, "public_page", lambda *a: nullcontext(None))
    monkeypatch.setattr(research_skills, "navigate", pause)
    monkeypatch.setattr(windows_report, "require_office", lambda *_: None)
    monkeypatch.setattr(windows_presentation, "require_presentation", lambda: None)
    goal = (
        _URL
        + " "
        + _GOAL
        + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 sample 文件夹。"
    )
    name = "browser_office_report"

    def turn(prompt, *, actor="demo", tenant="isolated", thread="here", root=tmp_path):
        return create_host_execution_boundary(
            task_id="trial",
            thread_id=thread,
            actor_id=actor,
            tenant_id=tenant,
            goal=prompt,
            timeout_s=30,
            metadata={"_artifact_output_root": str(root)},
        )

    with isolated_home(), _automation_registry(tmp_path, Chat(None), "lab", "openai") as registry:
        skill = registry.get(name)
        root = str(tmp_path)
        args = dict(
            url=_URL, goal=_GOAL, engine="wps", folder="sample", slides=True, sandbox_dir=root
        )
        host = turn(goal)
        with execution_request_scope(host.request), session_scope(host.session):
            paused = skill.handler(**args)
        assert paused["status"] == "cancelled" and paused["verified_sections"] == 1, paused

        def view(original=goal, **identity):
            next_host = turn("继续", **identity)
            context = {
                "conversation_messages": [
                    {"role": "user", "content": original},
                    {"role": "user", "content": "继续"},
                ]
            }
            schema = deepcopy(skill.input_schema)
            bind_research_schema(schema, name, "继续", context)
            specs = [
                ToolSpec(name="browser_state"),
                ToolSpec(name=name, input_schema=schema),
                ToolSpec(name="ask_user"),
            ]
            with execution_request_scope(next_host.request), session_scope(next_host.session):
                result = first_collection_tools("继续", context, specs, registry=registry)
                assert specs[1].description == ""
                request = ToolCall(
                    name=name,
                    id="recover",
                    input=dict(url=_URL, engine="wps", folder="sample", slides=True, resume="last"),
                )
                bound = bind_saved_collection(request, specs, registry)
                short = request.model_copy(update={"input": {"resume": "last"}})
                recovered = bind_saved_collection(short, specs, registry)
                if result[0].name == name:
                    assert set(result[0].input_schema["properties"]) == {"resume"}
                    hint = _continuation_hint("继续", context, result)
                    assert '{"resume":"last"}' in hint and _URL not in hint and "sample" not in hint
                    assert not _continuation_hint("继续，改成别的目录", context, result)
                    assert not _continuation_hint("继续", context, [*result, specs[0]])
                    assert not _continuation_hint("继续", {}, result)
                    assert not _continuation_hint("继续", context, [specs[1]])
                    assert not _continuation_hint("继续", context, [*result, result[0]])
                    assert recovered.input == bound.input
                    partial = short.model_copy(
                        update={"input": {"resume": "last", "folder": "sample"}}
                    )
                    assert bind_saved_collection(partial, specs, registry) is partial
                    assert "goal" not in result[0].input_schema["properties"]
                    assert "goal" in specs[1].input_schema["properties"]
                    assert "goal" not in request.input
                    assert bound.input == {**request.input, "goal": _GOAL}
                    for change in (
                        {"goal": "different"},
                        {"resume": "no"},
                        {"url": _URL + "/other"},
                        {"engine": "office"},
                        {"folder": "other"},
                        {"slides": False},
                        {"slides": 1},
                        {"extra": "new"},
                    ):
                        wrong = request.model_copy(update={"input": {**request.input, **change}})
                        assert bind_saved_collection(wrong, specs, registry) is wrong
                else:
                    assert bound is request
                    assert recovered is short
                return result

        for change in (
            dict(actor="someone"),
            dict(tenant="elsewhere"),
            dict(thread="elsewhere"),
            dict(root=tmp_path.parent),
        ):
            assert view(**change)[0].name == "browser_state"
        for changed in (
            goal.replace("sample", "different"),
            goal.replace(" 2 ", " 3 "),
            goal.replace(" 和 PPTX 演示文稿", ""),
            goal.replace("catalog.", "other."),
        ):
            assert view(changed)[0].name == "browser_state"
        for _ in range(2):
            specs = view()
            assert [s.name for s in specs] == [name, "ask_user"]
            assert "Saved progress" in specs[0].description
            assert all(s not in str(specs) for s in (paused["resume"], "private", "Hidden", root))
        (tmp_path / "sample").mkdir()
        assert view()[0].name == "browser_state"


def test_missing_display_delta_cannot_be_rescued_by_done_alone(listing, tmp_path, monkeypatch):
    from runtime.evals import _computer_chat as chat

    translate = chat._agentic_stream_event_to_react_event
    monkeypatch.setattr(
        chat,
        "_agentic_stream_event_to_react_event",
        lambda kind, delta, final: None if kind == "text" else translate(kind, delta, final),
    )
    model = Chat(ToolCall(id="one", name="browser_research", input={"url": _URL, "goal": _GOAL}))
    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(model, "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert result["ok"] and audit["verified_gateway_receipt"] and listing == [_URL]
    assert not audit["stream_checked"] and not audit["final_checked"]
    assert audit["response_chars"] == 0


@pytest.mark.parametrize("tools", [False, True])
def test_realtime_uses_client_task_mode_public_updates_and_actual_model_capability(
    listing, tmp_path, monkeypatch, tools
):
    from types import SimpleNamespace

    from runtime.execution import all_skills

    registrations = []

    def local_catalog(registry, *, refresh_prompt_catalog):
        assert not refresh_prompt_catalog and registry.has("browser_research")
        registrations.append(True)

    monkeypatch.setattr(all_skills, "register_all", local_catalog)
    monkeypatch.setenv("ECHO_NATIVE_TOOL_LOOP", "1")

    class Transport:
        capabilities = SimpleNamespace(supports_tool_use=tools)

        def call_stream(self, req):
            spec = next(t for t in req.tools if t.name == "browser_research")
            assert "public_update" in spec.input_schema["properties"]
            proposal = ToolCall(
                id="read",
                name="browser_research",
                input={
                    "goal": _GOAL,
                    "url": _URL,
                    "public_update": "我会核对指定表格和前两行数据。",
                },
            )
            yield ModelStreamEvent(type="tool_use", tool_call=proposal)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))

    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(Transport(), "mock"), root=tmp_path, url=_URL, goal=_GOAL, realtime=True
        )
    assert registrations == [True] and audit["realtime_orientation"]
    if tools:
        assert listing == [_URL] and result["ok"] and audit["verified_gateway_receipt"]
        assert audit["progress_updates"] >= 1 and audit["stream_checked"] and audit["final_checked"]
    else:
        assert not listing and not result["ok"] and result["reason"] == "native_loop_unavailable"


@pytest.mark.parametrize("full", [False, True])
def test_first_research_request_only_omits_generated_intros_for_unavailable_tools(
    listing, tmp_path, monkeypatch, full
):
    from runtime.core.cerebrum.prompt_contracts import STATIC_TURN_CONTRACTS
    from runtime.sensing.gateway import _tool_bridge_loop as bridge
    from runtime.sensing.model_router.models import Message

    note = "CAPABILITIES · cross-conversation memory:\nkeep identical profile text"
    original = bridge._base_conversation_messages

    def with_profile(**kwargs):
        profile, messages = original(**kwargs)
        messages.insert(0, Message(role="system", content=note))
        return profile, messages

    def add_hint(*, messages, **_kw):
        messages.insert(0, Message(role="system", content=note))

    monkeypatch.setattr(bridge, "_base_conversation_messages", with_profile)
    monkeypatch.setattr(bridge, "_insert_capability_assertions", add_hint)
    if full:
        from runtime.sensing.gateway import _research_answer

        monkeypatch.setattr(_research_answer, "first_collection_tools", lambda g, c, s, **kw: s)
    inputs = []

    class Inspect(Chat):
        def call_stream(self, req):
            inputs.append(([m.content for m in req.messages], {s.name for s in req.tools}))
            yield from super().call_stream(req)

    tool = ToolCall(id="read", name="browser_research", input={"url": _URL, "goal": _GOAL})
    with isolated_home():
        result, _ = execute_turn(
            ResearchPlanner(Inspect(tool), "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert result["ok"] and listing == [_URL]
    messages, names = inputs[0]
    assert messages.count(note) == (2 if full else 1)
    assert ("browser_click" in names) == full
    assert "\n".join(STATIC_TURN_CONTRACTS) in messages
    assert messages[-1] == _URL + " " + _GOAL


def test_bad_call_can_be_reproposed_once_before_the_single_real_action(listing, tmp_path):
    offered = []

    class Retry:
        def call_stream(self, req):
            offered.append([spec.name for spec in req.tools])
            if len(offered) == 1:
                spec = next(s for s in req.tools if s.name == "browser_research")
                fields = spec.input_schema["properties"]
                assert fields["goal"]["enum"] == [_GOAL]
                assert fields["url"]["enum"] == [_URL]
                assert "resume" not in fields
                proposal = ToolCall(
                    id="first", name="browser_research", arguments_error="incomplete"
                )
            else:
                assert len(offered) == 2
                assert "No action ran" in str(req.messages[-1].content)
                proposal = ToolCall(
                    id="second", name="browser_research", input={"url": _URL, "goal": _GOAL}
                )
            yield ModelStreamEvent(type="tool_use", tool_call=proposal)
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))

    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(Retry(), "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert result["ok"] and listing == [_URL] and audit["final_checked"]
    assert audit["calls"] == 1 and audit["proposals"] == ["browser_research"] * 2
    assert len(offered) == 2 and offered[0] == offered[1]
    assert "browser_click" not in offered[1]


def test_explicit_user_scope_for_the_current_turn_does_not_authorize_resume():
    from runtime.execution.suckers.research_intent import bind_research_schema

    def fields():
        return {k: {"type": "string"} for k in ("url", "goal", "engine", "folder", "resume")}

    schema = {"properties": fields()}
    task = _URL + " " + _GOAL + " 用 WPS 生成表格、简报和 PDF，放进新建的 report 文件夹。"
    bind_research_schema(schema, "browser_office_report", task, {})
    props = schema["properties"]
    assert "resume" not in props
    assert props["engine"]["enum"] == ["wps"]
    assert props["folder"]["enum"] == ["report"]
    assert props["goal"]["enum"] == [_GOAL]
    for bad in ("密码 abc", " https://other.invalid/", " 用 Microsoft Office 导出表格。"):
        fresh = {"properties": fields()}
        bind_research_schema(fresh, "browser_office_report", task + bad, {})
        assert "enum" not in fresh["properties"]["goal"]
        assert "enum" not in fresh["properties"]["engine"]


@pytest.mark.parametrize(
    "tool",
    [
        ToolCall(
            id="x", name="browser_research", input={"url": "https://other.invalid/", "goal": _GOAL}
        ),
        ToolCall(
            id="x", name="browser_research", input={"url": _URL, "goal": _GOAL, "resume": "last"}
        ),
        ToolCall(id="x", name="browser_get", input={"url": _URL}),
    ],
)
def test_chat_harness_never_executes_out_of_scope_candidates(listing, tmp_path, tool):
    model = Chat(tool, "数据 数量 Alpha 007 Beta 36% " + _URL)
    with isolated_home():
        result, audit = execute_turn(
            ResearchPlanner(model, "mock"), root=tmp_path, url=_URL, goal=_GOAL, chat=True
        )
    assert not result["ok"] and not listing
    assert not audit["verified_gateway_receipt"] and not audit["final_checked"]


def test_chat_grader_rejects_missing_source_value_or_reordered_result():
    rows = [dict(name="A", amount="6.22", source=_URL), dict(name="B", amount="9.90", source=_URL)]
    assert _records_covered("A 6.22 B 9.90 " + _URL, rows)
    assert not _records_covered("A 6.22 B 9.90", rows)
    assert not _records_covered("A 6.22 B 9.91 " + _URL, rows)
    assert not _records_covered("B 9.90 A 6.22 " + _URL, rows)


def test_chat_grader_requires_real_files_and_the_exact_path_set(tmp_path):
    names = ["data.xlsx", "brief.docx", "brief.pdf", "brief.pptx"]
    output = tmp_path / "reading"
    output.mkdir()
    receipt = {"verification": {"details": {"folder": "reading", "files": dict.fromkeys(names)}}}
    body = "## 交付文件\n\n" + "\n".join(
        f"- [{n.split('.')[0]}]({(output / n).as_posix()})" for n in names
    )
    assert not _delivered(body, receipt, tmp_path)
    for n in names:
        (output / n).touch()
    assert _delivered(body, receipt, tmp_path)
    assert not _delivered(body.replace("brief.pdf", "brief.pptx"), receipt, tmp_path)
    assert not _delivered(body.replace("/reading/", "/archive/"), receipt, tmp_path)
    assert not _delivered(body + "\n- [other](other.pdf)", receipt, tmp_path)


@pytest.mark.parametrize(
    "extra",
    [
        "再分析价格趋势。",
        "并提供 JSON 格式。",
        "然后再帮我检查一份文件。",
        "再给我一张图。",
        "给出后续安排。",
        "转成XLSX。",
        "同时核对出处。",
        "写出CSV。",
        " Plot the values.",
        " Save it in a file.",
        " Export XLSX.",
        " Explain why.",
        " Only show the mean.",
    ],
)
def test_collection_never_finishes_a_separate_user_request_early(extra):
    from runtime.sensing.gateway._research_answer import collection_request

    assert collection_request(_URL + " " + _GOAL + extra, {}) is None


@pytest.mark.parametrize("subject", ["HTML Tables", "SQL reference", "JSON examples"])
def test_lookup_subject_does_not_request_an_output_format(subject):
    from runtime.sensing.gateway._research_answer import collection_request

    lookup = f"Find {subject} in the manual and record the first 3 rows from the table."
    prompt = _URL + " " + lookup
    assert collection_request(prompt, {}) == ("browser_research", lookup)
    for extra in (" Return HTML.", " Give me JSON.", " Provide CSV.", " Explain that."):
        assert collection_request(prompt + extra, {}) is None
    office = lookup + " 用 WPS 生成表格、简报和 PDF，放进新建的 CSV_记录 文件夹。"
    assert collection_request(_URL + " " + office, {}) == ("browser_office_report", office)
    assert collection_request(_URL + " " + office + " 保存 CSV。", {}) is None


def test_markdown_cells_and_sources_cannot_introduce_other_links_or_change_the_table():
    from runtime.sensing.gateway._research_answer import _listing

    source = _URL + "(abc)"
    plan = Inquiry(("本页",), 2, "text", "first", table_only=True, table_mode="entry")
    fields = ["标题", "标题", "第三列"]
    rows = [
        table_row("本页", fields, [name, value, ""], source)
        for name, value in (
            ("![x](https://other.invalid/) | <img src=x>", "007"),
            ("[link](file:///C:/)", "36%"),
        )
    ]
    text = _listing(rows, plan, True)
    assert "](file:" not in text and "![x]" not in text and "<img" not in text
    assert text.count("[citation:") == 1 and "%28abc%29" in text
    assert text.count("|") == 16 and "007" in text and "36%" in text


@pytest.mark.parametrize("slides", [False, True])
def test_final_links_check_scope_actual_bytes_and_exact_folder(tmp_path, slides):
    from runtime.execution.host_boundary import create_host_execution_boundary
    from runtime.execution.suckers.research_contract import ResearchStop, index_digest, record_index
    from runtime.execution.suckers.windows_report_check import file_digest
    from runtime.sensing.gateway._research_answer import verified_answer
    from tests.test_computer_presentation import _GOAL, _ORDER, _ROWS, _URL, _receipt

    output = tmp_path / "reading"
    output.mkdir()
    data = _receipt(slides)
    details = data["verification"]["details"]
    for name in details["files"]:
        file = output / name
        file.write_bytes(name.encode() * 100)
        details["files"][name] = file_digest(file)
    details["index_sha256"] = index_digest(data["plan"], details, record_index(_ROWS))
    task = (
        _URL
        + " "
        + _GOAL
        + (_ORDER if slides else _ORDER.replace("、PDF 和 PPTX 演示文稿", "和 PDF"))
    )
    boundary = create_host_execution_boundary(
        task_id="files",
        thread_id="files",
        goal=task,
        timeout_s=60,
        metadata={"_artifact_output_root": str(tmp_path)},
    )
    args = {"url": _URL, "goal": _GOAL, "folder": "reading", "engine": "wps"}
    if slides:
        args["slides"] = True

    def render():
        return verified_answer(
            goal=task,
            context={},
            name="browser_office_report",
            args=args,
            output=data,
            session=boundary.session,
        )

    answer = render()
    assert _delivered(answer, data, tmp_path)
    assert "15.00" in answer
    assert ("PPTX" in answer) is slides
    args["folder"] = "other"
    with pytest.raises(ResearchStop, match="report_location_unavailable"):
        render()
    args["folder"] = "reading"
    (output / "data.xlsx").write_bytes(b"changed" * 200)
    with pytest.raises(ResearchStop, match="report_changed"):
        render()


def test_shortlist_keeps_permitted_reads_and_never_adds_a_tool():
    from types import SimpleNamespace

    from runtime.sensing.gateway._research_answer import first_collection_tools

    names = [
        "browser_click",
        "browser_research",
        "browser_find",
        "browser_get",
        "browser_state",
        "browser_office_report",
        "keyboard_type",
        "computer_use_loop",
        "browser_navigate",
        "live_browser_get",
        "ask_user",
    ]
    specs = [SimpleNamespace(name=n) for n in names]
    task = _URL + " " + _GOAL
    selected = first_collection_tools(task, {}, specs)
    assert [s.name for s in selected] == [
        "browser_research",
        "browser_find",
        "browser_get",
        "browser_state",
        "browser_navigate",
        "ask_user",
    ]
    assert [s.name for s in specs] == names
    assert all(any(s is original for original in specs) for s in selected)
    assert first_collection_tools(task + " 再解释原因。", {}, specs) is specs
    assert first_collection_tools(task + " 发送邮件。", {}, specs) is specs
    assert first_collection_tools("继续", {}, specs) is specs
    assert first_collection_tools(task, {}, specs[2:]) == specs[2:]
    assert first_collection_tools(task + " " + _URL + "another/", {}, specs) is specs


def test_native_answer_is_not_inferred_from_an_unverified_or_tampered_receipt():
    from runtime.sensing.gateway._research_answer import verified_answer
    from tests.test_computer_presentation import _GOAL, _ORDER, _URL, _receipt

    receipt = _receipt(True)
    receipt["records"][0]["amount"] = "99.00"
    assert (
        verified_answer(
            goal=_URL + " " + _GOAL + _ORDER,
            context={},
            name="browser_office_report",
            args={"folder": "reading", "slides": True},
            output=receipt,
            session=None,
        )
        == ""
    )


def test_chat_result_does_not_ignore_user_steering_or_missing_browser_evidence():
    from runtime.platform.models import ParsedIntent
    from runtime.sensing.gateway._tool_bridge_loop_context import _NativeLoopContext
    from runtime.sensing.gateway._tool_bridge_loop_results import _collection_result

    intent = ParsedIntent(raw=_GOAL, normalized_goal=_GOAL, intent_type="task")
    ctx = _NativeLoopContext(None, intent, None, None, None, None, None)
    ctx.round_tool_calls = [ToolCall(id="1", name="browser_research", input={})]
    ctx._completed_tool_count = 1
    ctx.tool_result_blocks = [{}]
    ctx._external_cancellation_seen = False
    ctx._automation_steered = True
    ctx._code_change_task = False
    ctx._todo_protocol_required = False
    ctx._browser_required_evidence = {"verify", "click"}
    ctx._browser_observed_evidence = {"read", "verify"}
    assert not _collection_result(ctx)
    ctx._automation_steered = False
    assert not _collection_result(ctx)


def test_response_grader_requires_the_grid_not_just_matching_words():
    rows = [dict(source=_URL, fields=[("Code", "01"), ("Cost", ""), ("Cost", "2.50")])]
    grid = "| Code | Cost | Cost |\n|---|---|---|\n| 01 | | 2.50 |\n" + _URL
    assert _records_covered(grid, rows)
    assert not _records_covered(grid.replace("| | 2.50 |", "| 2.50 | |"), rows)
    assert not _records_covered(grid.replace(" | | ", " | "), rows)
    assert not _records_covered(grid.replace("01", "1"), rows)


@pytest.mark.parametrize(
    "literal", ["&#00;", "&#01;", "&#34;", "&#124;", "&amp;", "&lt;", r"\*", r"\|"]
)
def test_literal_entity_or_backslash_survives_markdown_and_cannot_be_omitted(literal):
    from runtime.sensing.gateway._research_answer import _cell, _table

    rows = [dict(source=_URL, fields=[("Code", literal), (literal, "")])]
    rendered = _cell(literal)
    grid = _table(["Code", rendered], [[rendered, ""]]) + "\n" + _URL
    assert _records_covered(grid, rows)
    assert not _records_covered(grid.replace(rendered, ""), rows)
    assert not _records_covered(grid.replace(rendered, literal), rows)
    assert not _records_covered(grid.replace(rendered, _cell(rendered)), rows)
    assert _records_covered(rendered + " " + _URL, [dict(source=_URL, name=literal)])
    assert not _records_covered(_URL, [dict(source=_URL, name=literal)])
