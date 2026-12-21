"""Task stream, window inventory and desktop progress with no actual OS input."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.evals._computer_socket import final_directory
from runtime.evals._computer_win32_chat import _fixture_conversation
from runtime.evals._computer_win32_workflow import Assignment
from runtime.execution import all_skills
from runtime.execution.suckers import computer_skills, computer_windows
from runtime.execution.suckers import computer_use_loop as loop
from runtime.platform.models.llm import ModelResponse, ModelStreamEvent, ToolCall
from tests.test_computer_use_outcomes import _capture


@pytest.mark.parametrize(
    "inspect,stop,fault",
    [
        (True, 0, ""),
        (False, 1, ""),
        (True, 1, ""),
        (True, 0, "no_action"),
        (False, 1, "deadline"),
        (False, 1, "recover"),
        (False, 0, "preamble"),
        (False, 0, "extra_argument"),
        (False, 0, "second_action"),
        (False, 0, "duplicate_with_path"),
        (False, 1, "repeat_resume"),
        (False, 1, "repeat_twice"),
        (False, 1, "bad_progress"),
        (False, 1, "unfinished"),
        (False, 1, "mutated_resume"),
        (False, 1, "forged_resume"),
        (False, 0, "repeat_initial"),
        (False, 0, "truncated"),
        (True, 0, "malformed"),
        (False, 0, "revoked"),
        (True, 0, "lost_after_inspection"),
    ],
)
def test_full_desktop_socket_with_file_delivery(tmp_path, monkeypatch, inspect, stop, fault):
    _exercise_gateway(tmp_path, monkeypatch, inspect, stop, fault)


@pytest.mark.parametrize("profile", ["eve", "project"])
@pytest.mark.parametrize("english", [True, False])
def test_workspace_desktop_interrupt_and_resume(tmp_path, monkeypatch, profile, english):
    from runtime.evals._computer_client import client_profile

    with client_profile(profile):
        # Don't require an independent inventory tool in these profiles.
        # The workflow checks its own targets.
        _exercise_gateway(tmp_path, monkeypatch, False, 1, "", english=english)


def test_project_replay_across_eleven_requested_pauses(tmp_path, monkeypatch):
    from runtime.evals._computer_client import client_profile

    with client_profile("project"):
        _exercise_gateway(tmp_path, monkeypatch, False, 0, "", reviews=tuple(range(1, 12)))


def _exercise_gateway(tmp_path, monkeypatch, inspect, stop, fault, *, english=False, reviews=()):
    from runtime.evals import _computer_socket
    from runtime.evals._computer_client import active_profile
    from runtime.sensing.gateway import _tool_bridge_loop as bridge

    model_calls, inputs = [], []
    emitted: list[str] = []
    marker = "unverified-only"
    forged = f"Completed. [{marker}](E:/test/{marker}.md)" + "x" * 1800
    exchange = _computer_socket._exchange
    stream = bridge._iter_native_model_stream_with_deadline

    def monitored(ws, *args, **kwargs):
        def read():
            event = ws.receive_json()
            if event.get("method") == "item/agentMessage/delta":
                emitted.append(event["params"]["delta"])
            return event

        return exchange(SimpleNamespace(receive_json=read, send_json=ws.send_json), *args, **kwargs)

    def deadline(*args, **kwargs):
        for event in stream(*args, **kwargs):
            yield event
            if fault in ("deadline", "recover") and getattr(event, "delta", "") == forged:
                yield bridge._NATIVE_STREAM_DEADLINE
                return

    monkeypatch.setattr(_computer_socket, "_exchange", monitored)
    monkeypatch.setattr(bridge, "_iter_native_model_stream_with_deadline", deadline)
    traces: list[dict[str, Any]] = []
    job = Assignment(
        "Use these windows: Intake for TXT, Editor for MD. Create b.md from a.txt."
        if english
        else "使用窗口 Intake 生成 TXT，窗口 Editor 生成 MD。根据 a.txt 生成 b.md。",
        {"Intake": [], "Editor": []},
        {},
        {},
        {},
        ("a.txt", "b.md"),
    )
    if reviews:
        names = tuple(f"ledger{i}.txt" for i in range(1, 13))
        job = Assignment(
            "使用窗口 Intake 生成 TXT 文件。\n按顺序创建 "
            + "、".join(names)
            + "。\n核验完第 "
            + "、".join(map(str, reviews))
            + " 份文件后暂停，等我说继续。",
            {"Intake": []},
            {},
            {},
            {name: ("result of " + name).encode() for name in names},
            names,
        )
    output = final_directory(tmp_path, "native")
    run = loop._run_computer_use_loop

    class Provider:
        capabilities = SimpleNamespace(supports_tool_use=True)

        def call_stream(self, request):
            assert marker not in str(request.messages)
            catalog = {t.name: t for t in request.tools}
            model_calls.append(list(catalog))
            spec = catalog["computer_use_loop"]
            props = spec.input_schema["properties"]
            assert "goal" not in props and "expected" not in props
            assert any(
                m.role == "system"
                and ("send just public_update" in m.content or "只写 public_update" in m.content)
                for m in request.messages
            ) == ("public_update" in props and "resume" not in props)
            assert "todo_write" not in catalog
            assert all(
                not str(m.content).startswith("CAPABILITIES · task checklist:")
                for m in request.messages
                if m.role == "system"
            )
            args = {"public_update": "我会核对桌面输出。"}
            name = spec.name
            if inspect and len(model_calls) == 1:
                name = "computer_list_windows"
                assert name in catalog
            elif request.messages[-1].content in ("继续", "Continue"):
                assert (stop or reviews) and "resume" not in props
                assert props == {} and spec.input_schema["additionalProperties"] is False
                assert not request.enable_thinking and request.max_tokens == 384
                assert request.reasoning_effort == "off"
                assert not request.require_tool_use
                assert [m.role for m in request.messages] == ["system", "user"]
                assert not any(n in str(request.messages) for n in job.presented)
                assert "{}" in request.messages[0].content
                args = {}
                if fault == "bad_progress":
                    args["public_update"] = marker
                if fault == "forged_resume":
                    args["resume"] = "last"
                if fault == "mutated_resume":
                    request.messages[0].content += "new task"
                assert (
                    f"Saved progress: {len(inputs)} of {len(job.presented)} files."
                    in spec.description
                )
            elif inspect:
                assert "computer_list_windows" not in catalog
                args = {"confirmed_fact": "已确认两个窗口。", "next_action": "将逐份核对输出。"}
            if name == "computer_use_loop" and (
                fault in ("no_action", "preamble")
                or (fault == "deadline" and len(model_calls) > 1)
                or (fault == "recover" and len(model_calls) == 2)
            ):
                yield ModelStreamEvent(type="text_delta", delta=forged)
                if fault != "preamble":
                    yield ModelStreamEvent(type="done", final=ModelResponse(text=forged))
                    return
            if fault == "extra_argument":
                args["goal"] = "use a different folder"
            call = ToolCall(id="task-" + str(len(model_calls)), name=name, input=args)
            if fault in ("revoked", "lost_after_inspection"):
                from runtime.sensing.gateway import _desktop_answer

                monkeypatch.setattr(
                    _desktop_answer, "first_desktop_tools", lambda goal, context, specs, **kw: specs
                )
                if fault == "revoked":
                    yield ModelStreamEvent(type="done", final=ModelResponse(text=forged))
                    return
            if fault == "malformed" and len(model_calls) == 2:
                call = call.model_copy(update={"input": {}, "arguments_error": "partial arguments"})
            yield ModelStreamEvent(type="tool_use", tool_call=call)
            if fault == "unfinished" and len(model_calls) > 1:
                yield ModelStreamEvent(
                    type="done", final=ModelResponse(text=forged, finish_reason="length")
                )
                return
            if fault == "truncated" and len(model_calls) == 1:
                yield ModelStreamEvent(
                    type="done", final=ModelResponse(text=forged, finish_reason="length")
                )
                return
            if fault == "second_action":
                yield ModelStreamEvent(
                    type="tool_use",
                    tool_call=call.model_copy(update={"id": "outside", "name": "computer_observe"}),
                )
            if (
                (fault == "repeat_initial" and len(model_calls) == 1)
                or (fault == "repeat_resume" and len(model_calls) == 2)
                or (fault == "repeat_twice" and len(model_calls) > 1)
                or fault == "duplicate_with_path"
            ):
                for index in range(2):
                    extra = {} if not props else {"public_update": marker}
                    if fault == "duplicate_with_path" and index:
                        extra["expected"] = "changed"
                    yield ModelStreamEvent(
                        type="tool_use",
                        tool_call=call.model_copy(update={"id": f"extra-{index}", "input": extra}),
                    )
            yield ModelStreamEvent(type="done", final=ModelResponse(text=""))

    class Planned:
        model = "unit-model"
        system_provider = "openai"

        def next_action(self, *, goal, **_):
            current = json.loads(goal.splitlines()[-1])["current_id"]
            return {"action": "click", "x": current * 10, "y": 5}

    def emit(action):
        name = job.presented[action["x"] // 10 - 1]
        inputs.append(name)
        with (output / name).open("x", encoding="utf8") as f:
            f.write("result of " + name)
        return {"ok": True}

    def driver(**opts):
        return run(
            **{
                **opts,
                "planner": Planned(),
                "dispatch_action": emit,
                "capture_screen": _capture,
                "uia_fast_path": False,
                "wait_between_ms": 0,
                "read_foreground": lambda: (2, 3),
                "enable_takeover_guard": False,
                "steering_hub": None,
            }
        )

    def windows(**_):
        return [
            {"title": name, "hwnd": i + 2, "pid": i + 3, "rect": [10, 20, 110, 140]}
            for i, name in enumerate([*job.buttons, "Private window"])
        ]

    monkeypatch.setenv("ECHO_NATIVE_TOOL_LOOP", "1")
    monkeypatch.setattr(all_skills, "register_all", lambda *args, **kw: None)
    monkeypatch.setattr(loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(computer_skills, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setattr(computer_windows, "list_desktop_windows", windows)
    with _fixture_conversation(
        tmp_path, job, Provider(), "unit-model", driver, stop, traces
    ) as turn:
        result = turn(False)
        assert traces[0]["client"] == active_profile()
        assert traces[0]["sandbox_network_access"] == (active_profile() == "legacy")
        for point in reviews:
            assert result.get("resume") == "last" and traces[-1]["checked"], (traces[-1], result)
            assert traces[-1]["links"] == 0 and traces[-1]["review_after"] == point
            assert inputs == list(job.presented[:point])
            result = turn(True)
            assert result.get("resumed_files") == point, (traces[-1], result)
        if stop:
            assert result.get("resume") == "last" and traces[0]["checked"], (traces, result)
            assert inputs == ["a.txt"] and traces[0]["links"] == 0
            result = turn(True)
            if fault in ("bad_progress", "mutated_resume", "forged_resume"):
                assert inputs == ["a.txt"] and len(model_calls) == 2
                assert not result["ok"] and not traces[-1]["links"] and not traces[-1]["calls"]
                assert marker not in "".join(emitted)
                return
            if fault in ("deadline", "repeat_twice", "unfinished"):
                assert len(model_calls) == 3 and inputs == ["a.txt"]
                assert not result["ok"] and not traces[-1]["links"]
                assert traces[-1]["calls"] == 0
                assert marker not in "".join(emitted)
                assert "没有可交付" in "".join(emitted)
                return
            assert result.get("resumed_files") == 1, (traces, result)
            assert "desktop_resume" in traces[1]["live_status"]
    assert marker not in "".join(emitted)
    if fault in ("revoked", "lost_after_inspection"):
        assert not inputs and not result["ok"] and not traces[-1]["links"]
        assert len(model_calls) == 1 and traces[-1]["calls"] == int(inspect)
        assert "没有可交付" in "".join(emitted)
        return
    if fault in ("no_action", "extra_argument", "second_action", "duplicate_with_path"):
        assert not inputs and not result["ok"] and not traces[-1]["links"]
        assert len(model_calls) == (3 if inspect else 1)
        assert traces[-1]["calls"] == int(inspect), traces
        assert ("没有可交付" if inspect else "指定的桌面任务不一致") in "".join(emitted)
        return
    assert result["ok"] and all(a["checked"] for a in traces), (traces, result)
    assert len(model_calls) == 1 + len(reviews) + int(inspect) + int(bool(stop)) + int(
        fault in ("recover", "truncated", "malformed", "repeat_initial", "repeat_resume")
    )
    assert inputs == list(job.presented) and traces[-1]["links"] == len(job.presented)
