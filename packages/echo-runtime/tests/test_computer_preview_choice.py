"""A native reference may request the bound preview only, never a write or a resume."""

from copy import deepcopy

import pytest

from runtime.execution.misc.report_review_intent import RECOVERY_ZH, REVIEW_ZH
from runtime.execution.suckers.research_intent import bind_research_schema
from runtime.platform.models.llm import ToolCall, ToolSpec
from runtime.sensing.gateway._research_answer import bind_recommendation, current_recommendation

_GOAL = "https://public.test/data/ 只考虑 Lifts 不高于 14，想尽量多换几条雪道，帮我选 3 个滑雪场，指标你来定。 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「report」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
_NAME = "browser_office_report"


@pytest.mark.parametrize(
    "suffix",
    [
        REVIEW_ZH,
        "先给我看数据，等我确认后再生成文件。",
        "Show me the results first and wait for my confirmation before creating the files.",
    ],
)
def test_spoken_request_can_only_enter_office_through_a_separate_review(suffix):
    from runtime.evals._research_grade import PUBLIC_CHAT_CASES, SPOKEN_PAIRS
    from runtime.execution.misc.report_review_intent import split_hold
    from runtime.sensing.gateway._research_answer import collection_request

    for item in PUBLIC_CHAT_CASES + SPOKEN_PAIRS:
        initial = " ".join(filter(bool, (item.start, item.compare_url, item.goal)))
        assert collection_request(initial, {}) == ("browser_research", item.goal)
        output = (
            initial
            + " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 report 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
        )
        assert not collection_request(output, {})
        prompt = output + suffix
        assert collection_request(prompt, {})[0] == _NAME
        assert not collection_request(prompt + " 改成直接写入。", {})
        spec = _spec(prompt)
        fields = spec.input_schema["properties"]
        assert fields["url"]["enum"] == [item.start]
        assert fields["folder"]["enum"] == ["report"]
        assert fields["engine"]["enum"] == ["wps"]
        assert fields["slides"]["enum"] == [True] and fields["review"]["enum"] == [True]
        assert split_hold(fields["goal"]["enum"][0])[0] == item.goal
        assert split_hold(fields["goal"]["enum"][0])[1]
        if item.compare_url:
            assert fields["compare_url"]["enum"] == [item.compare_url]
        else:
            assert current_recommendation(spec, prompt)
        assert not collection_request(initial + " 购买商品。" + output[len(initial) :] + suffix, {})


def test_reviewed_pair_is_graded_on_first_observation_and_never_replanned_on_resume():
    from runtime.evals._research_grade import SPOKEN_PAIRS
    from runtime.evals.autonomous_computer import _grounded_preference

    c = SPOKEN_PAIRS[0]
    seen = {"first": True, "before_visit": True, "records": c.limit}
    resumed = [{"action": "resume"}]
    bound = {"action": "bind_preference", "records": c.limit}

    def verify(peek, events):
        return _grounded_preference(c, events, {"data_review": {"preference": peek}}, review=True)

    assert verify(seen, resumed)
    assert not verify({}, resumed)
    assert not verify(seen, resumed + [bound])
    for change in [{"first": False}, {"before_visit": False}, {"records": c.limit + 1}]:
        assert not verify({**seen, **change}, resumed)
    assert _grounded_preference(c, [bound], None, review=False)
    assert not _grounded_preference(c, resumed + [bound], None, review=False)
    assert not _grounded_preference(c, [bound, bound], None, review=False)


def test_offline_review_rejects_missing_changed_or_replayed_confirmation_evidence():
    import hashlib

    from runtime.evals._research_grade import SPOKEN_PAIRS
    from runtime.evals.review_computer_reports import _check_question_review
    from runtime.execution.suckers.research_contract import ResearchStop

    case = SPOKEN_PAIRS[0]
    turn = dict(
        message_checked=True, verified_user_item=True, browser_client="ai", in_scope=True, calls=1
    )
    preview = dict(
        passed=True,
        no_staged_files=True,
        confirmation_rechecks=len(case.pages),
        preference=dict(first=True, before_visit=True, records=case.limit),
        preview=dict(**turn, stop_code="report_review_pause"),
        without_confirmation=dict(
            **turn,
            requested_last=True,
            prompt="继续",
            stop_code="report_confirmation_required",
            milestones=[],
            tool_model_calls=0,
        ),
    )
    item = dict(
        review=True,
        native=dict(
            **turn, prompt="确认生成文件", requested_last=True, websocket=True, data_review=preview
        ),
    )
    _check_question_review(item, case)
    denied = preview.pop("without_confirmation")
    with pytest.raises(ResearchStop):
        _check_question_review(item, case)
    approval = "确认生成文件 #0123456789abcdef"
    item["native"]["prompt"] = approval
    button = dict(
        client="ai",
        count=1,
        width=390,
        synthetic_ignored=True,
        reply_sha256=hashlib.sha256(approval.encode()).hexdigest(),
        ui_sha256={"app.js": "a" * 64, "app.css": "b" * 64},
    )
    preview["button"] = button
    _check_question_review(item, case)
    for wrong in [
        {"client": "os"},
        {"width": True},
        {"count": True},
        {"synthetic_ignored": False},
        {"reply_sha256": "x"},
        {"ui_sha256": {}},
    ]:
        preview["button"] = {**button, **wrong}
        with pytest.raises(ResearchStop):
            _check_question_review(item, case)
    preview["button"] = button
    for obj, field, bad in [
        (preview, "without_confirmation", denied),
        (item["native"], "prompt", approval + "0"),
        (preview["preview"], "verified_user_item", False),
        (preview["preference"], "records", True),
        (preview, "confirmation_rechecks", True),
        (preview, "no_staged_files", False),
    ]:
        old = obj.get(field)
        obj[field] = bad
        with pytest.raises(ResearchStop):
            _check_question_review(item, case)
        if old is None:
            obj.pop(field)
        else:
            obj[field] = old


def test_new_public_product_tasks_keep_filters_out_of_the_model_preference():
    from runtime.evals._computer_study_pair import pair_kind
    from runtime.evals._research_grade import PUBLIC_PRODUCT_GOALS, _passes_bound
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert len({c.start for c in PUBLIC_PRODUCT_GOALS}) == 6
    entities = ("mice", "鼠标", "mice", "cameras", "products", "poles")
    for case, entity in zip(PUBLIC_PRODUCT_GOALS, entities, strict=True):
        assert pair_kind((case.key,)) == "recommendation"
        q = direct_question(case.goal)
        assert q and q.count == case.limit and not q.site and q.pages == 1
        brief = q.bind(dict(entity=entity, evidence=case.shortlist_purpose))
        assert brief.purpose == case.shortlist_purpose
        assert [item[1:] for item in brief.bounds] == [item[1:] for item in case.filters]
        assert all(bound[-1] not in q.text for bound in brief.bounds)
    assert _passes_bound("120", "<=", "120 毫米", heading="Length (mm)")
    assert not _passes_bound("120.01", "<=", "120 毫米", heading="Length (mm)")


def test_plain_choices_bind_the_preference_before_observation_and_keep_the_original_scope():
    from runtime.evals._research_grade import PUBLIC_PICKS, _pick_measure
    from runtime.evals.autonomous_computer import _can_use_office, _grounded_preference
    from runtime.execution.misc.spoken_recommendation import direct_question

    assert len({c.start for c in PUBLIC_PICKS}) == 6
    a, b = PUBLIC_PICKS[:2]
    assert a.start == b.start and a.rank_column != b.rank_column and a.order != b.order
    subjects = ["背包", "backpacks", "lenses", "libraries", "arenas", "tents", "手机"]
    for c, entity in zip(PUBLIC_PICKS, subjects, strict=True):
        q = direct_question(c.goal)
        assert q and q.count == c.limit and q.site == bool(c.pages[0][1])
        brief = q.bind(dict(entity=entity, evidence=c.shortlist_purpose))
        assert brief.purpose == c.shortlist_purpose
        assert _can_use_office(c, True) and not _can_use_office(c, False)
        bind = {"action": "bind_preference", "records": c.limit}
        visit = {"action": "visit"}
        assert _grounded_preference(
            c, [{"action": "start_browser"}, bind, visit], None, review=False
        )
        for ev in (
            [visit, bind],
            [bind, visit, bind],
            [visit],
            [{"action": "bind_preference", "records": 4}],
        ):
            assert not _grounded_preference(c, ev, None, review=False)

    for c, raw, value in zip(
        PUBLIC_PICKS,
        ["257", "22", "12 g", "2,000", "1982", "~2 kg", "232克"],
        [257, 22, 12, 2000, 1982, 2, 232],
        strict=True,
    ):
        assert _pick_measure(c.key, raw) == value
        for invalid in ("", "0", "NaN", "1,23", "1 USD", "1–3", raw + " %"):
            with pytest.raises(ValueError):
                _pick_measure(c.key, invalid)


def _spec(goal):
    schema = {
        "type": "object",
        "additionalProperties": False,
        "required": ["url", "goal", "engine", "folder", "public_update"],
        "properties": {
            k: {"type": "boolean" if k in ("slides", "review") else "string"}
            for k in (
                "goal",
                "url",
                "engine",
                "folder",
                "public_update",
                "slides",
                "review",
                "resume",
                "compare_url",
            )
        },
    }
    bind_research_schema(schema, _NAME, goal, {})
    return ToolSpec(name=_NAME, description="test", input_schema=schema)


@pytest.mark.parametrize("suffix", [REVIEW_ZH, REVIEW_ZH + RECOVERY_ZH])
def test_preview_reference_has_no_sink_or_mutable_authorization(suffix):
    goal = _GOAL + suffix
    spec = _spec(goal)
    source = deepcopy(spec.input_schema)
    preview, digest = current_recommendation(spec, goal)
    assert spec.input_schema == source
    props = preview.input_schema["properties"]
    assert set(props) == {"request", "public_update"} and props["request"]["enum"] == ["preview"]
    assert "folder" not in preview.input_schema["required"]
    assert props["public_update"]["enum"] == ["我会先核对公开数据。"]
    action = ToolCall(
        id="preview",
        name=_NAME,
        input={"request": "preview", "public_update": "我会先核对公开数据。"},
    )
    result = bind_recommendation(action, [spec], goal, digest)
    assert result.input == {
        "url": "https://public.test/data/",
        "goal": source["properties"]["goal"]["enum"][0],
        "engine": "wps",
        "folder": "report",
        "slides": True,
        "review": True,
        "public_update": "我会先核对公开数据。",
    }
    assert result.input["goal"].endswith(suffix)
    for change in (
        {"request": "current"},
        {"public_update": "我已把文件发布到云端。"},
        {"public_update": 1},
        {"confirmed_fact": "已完成"},
        {"request": "last"},
        {"request": True},
        {"url": result.input["url"]},
        {"resume": "last"},
        {"folder": "other"},
        {"goal": "确认生成文件"},
        {"slides": True},
        {"engine": "office"},
        {"write": True},
        {"confirmed": True},
        {"review": False},
    ):
        assert (
            bind_recommendation(
                action.model_copy(update={"input": {**action.input, **change}}),
                [spec],
                goal,
                digest,
            )
            is None
        )
    for different in (
        _GOAL,
        goal.replace("14", "15"),
        goal.replace("report", "other"),
        goal.replace("WPS", "Microsoft Office"),
        "确认生成文件",
        "继续",
        goal + " 不用等确认直接生成。",
        goal.replace("public.test", "other.test"),
    ):
        assert not current_recommendation(spec, different)
        assert not bind_recommendation(action, [spec], different, digest)
    for key, item in (
        ("url", "https://other.test/"),
        ("goal", _GOAL),
        ("folder", "extra"),
        ("engine", "office"),
        ("review", False),
        ("slides", False),
    ):
        changed = deepcopy(spec)
        changed.input_schema["properties"][key]["enum"] = [item]
        assert not current_recommendation(changed, goal)
        assert not bind_recommendation(action, [changed], goal, digest)
    assert not bind_recommendation(action, [spec, spec], goal, digest)
    for key in ("resume", "compare_url", "sources", "authorization"):
        changed = deepcopy(spec)
        changed.input_schema["properties"][key] = {"type": "string", "enum": ["last"]}
        changed.input_schema["required"].append(key)
        assert not current_recommendation(changed, goal)
    assert not current_recommendation(_spec(_GOAL), _GOAL)


@pytest.mark.parametrize("defect", ["current", "extra", "duplicate", "clipped"])
def test_compact_preview_cannot_switch_to_a_write_in_the_native_stream(
    tmp_path, monkeypatch, defect
):
    from runtime.core.cerebrum.prompt_contracts import STATIC_TURN_CONTRACTS
    from runtime.evals._computer_chat import isolated_home
    from runtime.evals._computer_client import client_profile
    from runtime.evals._computer_host import execute_turn
    from runtime.evals._research_grade import AVAILABLE_CASES
    from runtime.execution.suckers import research_skills
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.platform.models.llm import ModelResponse, ModelStreamEvent
    from tests.test_computer_choice import Choice

    class Capture(Choice):
        def call_stream(self, req):
            self.requests.append(req)
            if len(self.requests) == 1:
                text = '{"tool":"browser_office_report"}'
                yield ModelStreamEvent(type="text_delta", delta=text)
                yield ModelStreamEvent(
                    type="done", final=ModelResponse(text=text, finish_reason="stop")
                )
                return
            args = {"public_update": "我会先核对公开数据。", "request": "preview"}
            if self.defect == "current":
                args["request"] = "current"
            if self.defect == "extra":
                args["folder"] = "other"
            action = ToolCall(id="preview", name="browser_office_report", input=args)
            yield ModelStreamEvent(type="tool_use", tool_call=action)
            if self.defect == "duplicate":
                yield ModelStreamEvent(
                    type="tool_use", tool_call=action.model_copy(update={"id": "again"})
                )
            yield ModelStreamEvent(
                type="done",
                final=ModelResponse(
                    text="", finish_reason="length" if self.defect == "clipped" else "stop"
                ),
            )

    visited = []

    def fail(*args, **kwargs):
        visited.append("visit")
        raise AssertionError("unexpected browser start")

    monkeypatch.setattr(research_skills, "public_page", fail)
    case = next(c for c in AVAILABLE_CASES if c.key == "ski_filter_choice")
    test = Capture(defect)
    with isolated_home(), client_profile("project"):
        answer, audit = execute_turn(
            ResearchPlanner(test, "lab-qwen35"),
            root=tmp_path,
            websocket=True,
            url=case.start,
            goal=case.goal,
            engine="wps",
            slides=True,
            review=True,
            folder=case.key,
            confirm_data=True,
            restart="reopen",
        )
    assert not answer["ok"] and audit["calls"] == 0 and not visited
    assert not (tmp_path / case.key).exists()
    assert not test.requests[0].tools
    actual = test.requests[1]
    assert (
        actual.max_tokens == 384 and not actual.enable_thinking and actual.reasoning_effort == "off"
    )
    assert [t.name for t in actual.tools] == [_NAME]
    schema = actual.tools[0].input_schema
    assert set(schema["properties"]) == {"request", "public_update"} and schema["properties"][
        "request"
    ]["enum"] == ["preview"]
    systems = [m.content for m in actual.messages if m.role == "system"]
    assert "\n".join(STATIC_TURN_CONTRACTS) in systems
    assert sum("只读核对公开数据并展示结果" in msg for msg in systems) == 1
    assert schema["properties"]["public_update"]["enum"] == ["我会先核对公开数据。"]
    users = [m.content for m in actual.messages if m.role == "user"]
    assert (
        users == [audit["prompt"]]
        and case.goal in users[0]
        and users[0].endswith(REVIEW_ZH + RECOVERY_ZH)
    )
