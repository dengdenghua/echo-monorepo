"""Explicit desktop declarations, bounded tool projections and final file proof."""

from __future__ import annotations

from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any

import pytest

from runtime.core.cerebrum.prompt_contracts import extract_deliverables
from runtime.evals._computer_win32_workflow import assignment
from runtime.execution.host_boundary import create_host_execution_boundary
from runtime.execution.misc.desktop_request import desktop_request
from runtime.execution.request import execution_request_scope
from runtime.execution.suckers import computer_skills, computer_use_loop, computer_windows
from runtime.execution.suckers.computer_use_schema import desktop_loop_schema
from runtime.execution.suckers.computer_workflow import FileWorkflow
from runtime.execution.suckers.research_contract import ResearchStop
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import ToolCall, ToolSpec
from runtime.platform.process.session import session_scope
from runtime.sensing.gateway._desktop_answer import (
    bind_desktop_call,
    first_desktop_tools,
    projected_desktop_batch,
    verified_desktop_answer,
)

_BODY = "Intake 生成 TXT，Writer 生成 MD。根据 a.txt 生成 b.md。"
_PROMPT = "请在已打开的 Windows 窗口中创建以下文件：b.md、a.txt。\n" + _BODY
_CONDITIONS = {"kind": "files", "files": [{"path": "b.md"}, {"path": "a.txt"}]}
_NAME = "computer_use_loop"


def test_bound_project_create_distinguishes_a_file_task_from_changing_code():
    from runtime.sensing.gateway._tool_bridge_policy import _is_code_change_task

    def coding(goal):
        return _is_code_change_task(
            ParsedIntent(
                raw=goal, normalized_goal=goal, intent_type="task", user_context={"mode": "code"}
            )
        )

    task = assignment(3261030, varied=True)
    office = (
        "https://demo.test/modules/code/update Extract the first 3 rows of the first data table. "
        "Use WPS to create a workbook, a brief and PDF."
    )
    desktop = (
        "In the open Windows apps, create the following files: "
        + ", ".join(task.presented)
        + ".\n"
        + task.instructions
    )
    assert not coding(office)
    assert not coding(desktop)
    for dest in ("build", "building_floors", "debug_logs", "review_and_update"):
        assert not coding(office[:-1] + f" in a new folder named {dest}.")
    review = (
        office.replace("brief and PDF.", "brief, PDF and PPTX.")
        + " Create a Markdown checklist and verify the preview in VS Code."
    )
    assert not coding(review)
    metric = "https://catalog.test/ 在本页的「The 20 tallest completed buildings in the world」章节，按城市汇总楼层数，取前 5 名。"
    for suffix in (
        "",
        " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 skyline_totals 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。",
    ):
        assert not coding(metric + suffix)
        for label in ("buildings", "fixtures", "prefixes", "suffixes"):
            noun = (
                "https://catalog.test/ I prefer fewer floors. Shortlist 3 "
                + label
                + ". You choose the metric."
            )
            assert not coding(noun + suffix)
            if not suffix:
                # Direct conversational requests are deliberately read-only.
                assert not coding(
                    noun.replace("Shortlist", "Please suggest").replace(
                        " You choose the metric.", ""
                    )
                )
            assert coding(noun + suffix + " Update the build.")
            assert coding("Fix it. " + noun + suffix)
        scoped = 'https://catalog.test/ In the "Completed buildings" section, I prefer more room. Shortlist 3 flats. You choose the metric.'
        assert not coding(scoped + suffix)
        assert coding(scoped + suffix + " Fix the parser.")
        for label in ("Building", "Last update", "Bug fixes", "Developer fixtures"):
            table = (
                'https://catalog.test/ On this site, find a data table with both "ID" and "'
                + label
                + '" columns. Take the first 3 rows and keep all columns.'
            )
            assert not coding(table + suffix)
            assert coding(table + suffix + " Update the code.")
            assert coding("Build the table. " + table + suffix)
            assert coding(table.replace("keep all columns", "modify the data") + suffix)
        lookup = "https://catalog.test/ 在站内找到一张包含“开发日期”和“修复版本”两列的数据表，取前 3 行，保留全部列。"
        assert not coding(lookup + suffix)
        assert coding(lookup + suffix + " 修复接口。")
        assert coding('https://catalog.test/ Find "Build a dashboard" and update the code.')
        assert coding("Build 3 buildings in the scene.")
        assert coding("https://demo.test Build 3 buildings and update the files.")
        assert coding(metric + suffix + " Update the build.")
        assert coding("Fix the code. " + metric + suffix)
        for subject in ("fixtures", "Debugging", "Build a plugin", "修复图像"):
            article = (
                "https://docs.test/guides/ 从这个文档目录为"
                f"“{subject}”、“程序选项”各找一页，逐页核对标题，保留来源。"
            )
            assert not coding(article + suffix)
            assert coding(article + suffix + " Update the build.")
            assert coding("修复代码。 " + article + suffix)
    for goal in (
        "Implement a new feature. " + review,
        office + " Update the build.",
        "Create a Windows app in a new folder named build.",
        "Create a Windows app",
        "Create a WPS plugin for these files",
        "Create a report with the new script",
        office + " Create tests for this feature.",
        desktop + " Create a Windows script.",
        "Update the WPS writer. " + office,
    ):
        assert coding(goal), goal


@contextmanager
def _in_turn(tmp_path, text=_PROMPT):
    host = create_host_execution_boundary(
        goal=text,
        task_id="desk",
        thread_id="case",
        actor_id="tester",
        tenant_id="isolated",
        timeout_s=60,
        metadata={"_artifact_output_root": str(tmp_path)},
    )
    with execution_request_scope(host.request), session_scope(host.session):
        yield host.session


@pytest.mark.parametrize("seed", [168110, 179101])
def test_user_declares_only_files_and_work_is_bound_by_last_user_turn(seed):
    task = assignment(seed)
    prefix = "In the open Windows apps, create the following files: " + ", ".join(task.presented)
    prompt = prefix + ".\n" + task.instructions
    expected = [{"path": p} for p in task.presented]
    for goal in (prompt, "继续", "Resume the last desktop task"):
        context = {
            "conversation_messages": [
                {"role": "user", "content": prompt},
                {"role": "assistant", "content": _PROMPT},
                {"role": "user", "content": goal},
            ]
        }
        job = desktop_request(goal, context)
        assert job and job.instructions == task.instructions
        assert job.resume == (goal != prompt)
        assert job.conditions() == {"kind": "files", "files": expected}
        assert all("after" not in f and "sha256" not in f for f in job.conditions()["files"])


@pytest.mark.parametrize(
    "change",
    [
        ("a.txt", "NUL.txt"),
        ("a.txt", "../a.txt"),
        ("a.txt", "C:a.txt"),
        ("a.txt", "a.bat"),
        ("a.txt", "b.MD"),
        ("a.txt。", "a.txt、extra.csv。"),
        ("a.txt。", "a.txt、。"),
        ("创建", "不要创建"),
        ("Windows", "网页"),
        ("生成 b.md", "发送 b.md"),
        ("生成 b.md", "生成 c.md"),
        ("生成 b.md", "删除 b.md"),
    ],
)
def test_no_compact_execution_from_ambiguous_or_out_of_scope_declaration(change):
    assert desktop_request(_PROMPT.replace(*change)) is None


def test_single_paragraph_keeps_the_whole_plan_and_only_the_requested_outputs():
    assert desktop_request(_PROMPT.replace("\n", "")) == desktop_request(_PROMPT)
    instructions = "Intake makes a.txt. Writer makes b.md from a.txt."
    prompt = "Please use Windows apps to create files: a.txt and b.md. " + instructions
    request = desktop_request(prompt)
    assert request and request.instructions == instructions and request.paths == ("a.txt", "b.md")
    for suffix in (" Save extra.csv.", " Export another.cmd", " Dry-run only.", " Skip b.md."):
        assert desktop_request(prompt + suffix) is None
    for suffix in (
        "并生成财务.csv。",
        "也创建backup.zip",
        "暂不操作",
        "只需分析",
        "仅规划",
        "不许执行",
    ):
        assert desktop_request(_PROMPT + suffix) is None


def test_explicit_checklist_file_is_a_local_output_not_an_extra_task():
    prompt = (
        "In the open Windows apps, create files: shifts.csv, checklist.txt and report.csv.\n"
        "Make a TXT checklist from the schedule. Use the schedule and checklist to create report.csv. "
        "Write checklist.txt based on shifts.csv."
    )
    job = desktop_request(prompt)
    assert job and job.paths == ("shifts.csv", "checklist.txt", "report.csv")
    assert job.instructions == prompt.splitlines()[1]
    assert desktop_request(_PROMPT.replace("b.md", "任务清单.md"))
    assert desktop_request(_PROMPT.replace("b.md", "checklist.MD"))
    for text in (
        prompt.replace("TXT", "XLSX"),
        prompt.replace("checklist.txt", "other.txt"),
        prompt.replace("checklist.txt", "checklist.png"),
        prompt.replace("shifts.csv", "checklist.csv"),
        prompt + " Add a checklist.",
        prompt + " Show my checklist to the team.",
        prompt + " Delete checklist.txt.",
        prompt + " Upload it.",
        prompt + " Update the to-do list.",
        prompt + " Create a TXT checklist.",
        prompt + " Use checklist and checklist to create a report.",
        _PROMPT + "添加任务清单",
        _PROMPT + "做一个待办",
        _PROMPT + " Make a TXT checklist.",
    ):
        assert desktop_request(text) is None, text


def test_a_counted_local_list_can_keep_its_filename_across_a_conversion():
    english = (
        "In the open Windows apps, create files: checklist.md, glossary.md, checklist.docx, glossary.docx.\n"
        "Prepare two Markdown files, a checklist and a glossary. Export each as DOCX with the same name.\n"
        "checklist.docx 依赖 checklist.md。\n"
        "glossary.docx 依赖 glossary.md。"
    )
    chinese = (
        "在已打开的 Windows 窗口中创建下列文件：前言.txt、任务清单.txt、前言.md、任务清单.md、手册.pdf。\n"
        "准备两份 TXT，分别为前言和任务清单。每份转成同名 MD。将这两份 MD 文件合并成一份 PDF 手册。\n"
        "前言.md 依赖 前言.txt。\n"
        "任务清单.md 依赖 任务清单.txt。\n"
        "手册.pdf 依赖 前言.md 和 任务清单.md。"
    )
    for prompt in (english, chinese):
        job = desktop_request(prompt)
        assert job and job.instructions == prompt.split("\n", 1)[1]
        assert not desktop_request(prompt.rsplit("\n", 1)[0])
        for suffix in (
            "\n再添加任务清单",
            " Make a checklist.",
            " Share it.",
            " Write checklist.md.",
            "\n添加一个待办",
        ):
            assert not desktop_request(prompt + suffix)
    for altered in (
        english.replace("two", "three"),
        english.replace("Export each", "Export the checklist"),
        english.replace("glossary.md", "calendar.md"),
        english.replace("Markdown files", "TXT files"),
        english.replace("docx 依赖 checklist", "docx 依赖 glossary"),
        english.replace(
            "glossary.docx 依赖 glossary.md。", "glossary.docx 依赖 glossary.md 和 checklist.md。"
        ),
        english.replace(" Export", " Create a new checklist. Export"),
        english.replace("checklist.docx", "checklist.png").replace("DOCX", "PNG"),
        chinese.replace("和任务清单。", "和正文。"),
        chinese.replace("MD 文件", "TXT 文件"),
        chinese.replace("依赖 前言.md 和 任务清单.md。", "依赖 任务清单.md。"),
        chinese.replace("PDF 手册", "PDF 账本"),
        chinese.replace("合并成", "合并后发送并写成"),
    ):
        assert desktop_request(altered) is None


def test_desktop_continuation_never_skips_past_a_different_user_or_mixed_input():
    for content in ("下一个任务", "先分析再继续", "不要继续", [{"type": "image"}]):
        ctx = {
            "conversation_messages": [
                {"role": "user", "content": _PROMPT},
                {"role": "user", "content": content},
            ]
        }
        assert not desktop_request("继续", ctx)
    assert not desktop_request(
        "继续", {"conversation_messages": [{"role": "assistant", "content": _PROMPT}]}
    )


@pytest.mark.parametrize("suffix", [".jpg", ".jpeg", ".png"])
def test_image_type_needs_a_matching_decodable_file(tmp_path, suffix):
    from PIL import Image

    from runtime.execution.suckers.computer_outcome import bind_outcome

    target = tmp_path / ("image" + suffix)
    probe = bind_outcome("", {"kind": "file", "path": target.name}, tmp_path)
    assert probe
    target.write_text("not an image", encoding="utf8")
    assert not probe.observe().verified
    with Image.new("RGB", (4, 4), "white") as sample:
        sample.save(target, format="JPEG" if suffix == ".png" else "PNG")
        assert not probe.observe().verified
        sample.save(target)
        assert probe.observe().verified


def _specs(*, resume=False):
    schema = desktop_loop_schema()
    if not resume:
        del schema["properties"]["resume"]
    return [
        ToolSpec(name="computer_list_windows"),
        ToolSpec(name=_NAME, input_schema=schema),
        ToolSpec(name="exec_shell"),
        ToolSpec(name="todo_write"),
    ]


def test_projection_retains_updates_and_fills_only_user_declared_names(tmp_path):
    from runtime.core.cerebrum.native_loop_helpers import require_public_update_on_tool_specs

    specs = _specs()
    assert first_desktop_tools(_PROMPT, {}, specs) is specs
    with _in_turn(tmp_path):
        for inspected in (True, False):
            full = require_public_update_on_tool_specs(specs, evidence_round=inspected)
            limited = first_desktop_tools(_PROMPT, {}, full, inspected=inspected)
            names = [t.name for t in limited]
            assert names == ([_NAME] if inspected else [_NAME, "computer_list_windows"])
            progress = {"confirmed_fact", "next_action"} if inspected else {"public_update"}
            schema = limited[0].input_schema
            assert set(schema["properties"]) == set(schema["required"]) == progress
            assert "expected" in full[1].input_schema["properties"]
            user_update = {k: "处理窗口内的指定输出文件。" for k in progress}
            fresh = ToolCall(name=_NAME, id="id", input=user_update)
            assert bind_desktop_call(fresh, _PROMPT, {}).input == {
                **user_update,
                "goal": _BODY,
                "expected": _CONDITIONS,
            }
            overrides: tuple[dict[str, Any], ...] = (
                {"expected": {}},
                {"goal": "different"},
                {"resume": "last"},
                {"max_iterations": 100},
                {"sandbox_dir": "new"},
            )
            for extra in overrides:
                proposed = fresh.model_copy(update={"input": {**fresh.input, **extra}})
                assert bind_desktop_call(proposed, _PROMPT, {}) is proposed
        assert first_desktop_tools(_PROMPT, {}, specs[2:]) == specs[2:]
        assert first_desktop_tools(_PROMPT.replace("a.txt", "other.txt"), {}, specs) is specs
        assert (
            first_desktop_tools(_PROMPT, {}, _specs(resume=True))[0].name == "computer_list_windows"
        )


def test_projection_needs_the_continuation_argument_and_same_conversation_text(tmp_path):
    context = {
        "conversation_messages": [
            {"role": "user", "content": _PROMPT},
            {"role": "user", "content": "继续"},
        ]
    }
    specs = _specs(resume=True)
    with _in_turn(tmp_path, "继续"):
        compact = first_desktop_tools("继续", context, specs)
        assert [t.name for t in compact] == [_NAME]
        assert compact[0].input_schema["required"] == ["resume"]
        assert first_desktop_tools("继续", {}, specs) is specs
        for args in ({}, {"resume": "other"}, {"resume": "last", "expected": {}}):
            call = ToolCall(id="r", name=_NAME, input=args)
            assert bind_desktop_call(call, "继续", context) is call
        valid = ToolCall(id="r", name=_NAME, input={"resume": "last"})
        assert bind_desktop_call(valid, "继续", context).input == {
            "resume": "last",
            "goal": _BODY,
            "expected": _CONDITIONS,
        }


def test_resume_rechecks_task_saved_count_and_wire_parameters(tmp_path, monkeypatch):
    from runtime.core.cerebrum.native_loop_helpers import require_public_update_on_tool_specs
    from runtime.execution.suckers import computer_workflow_resume as saved
    from runtime.sensing.gateway._desktop_answer import resume_update

    goal = "继续"
    prompt = {"role": "user", "content": _PROMPT}
    ctx = {"conversation_messages": [prompt, {"role": "user", "content": goal}]}
    specs = require_public_update_on_tool_specs(_specs(resume=True), evidence_round=False)
    notes = []
    count = 1
    monkeypatch.setattr(saved, "saved_desktop_count", lambda registry, job: count)
    with _in_turn(tmp_path, goal):
        limited = first_desktop_tools(goal, ctx, specs, on_resume=notes.append)
        assert len(notes) == 1
        good = {"public_update": resume_update(goal)}

        def permitted(args):
            calls = [ToolCall(id="s", name=_NAME, input=args)]
            ok = projected_desktop_batch(calls, limited, goal, ctx, resume_digest=notes[0])
            if ok:
                assert calls[0].input == {
                    **good,
                    "resume": "last",
                    "expected": _CONDITIONS,
                    "goal": _BODY,
                }
            return ok

        assert permitted({})
        for x in (
            good,
            {"public_update": "Done"},
            {**good, "expected": {}},
            {**good, "resume": "last"},
        ):
            assert not permitted(x)
        count = 0
        assert not permitted({})
        count = 2
        assert not permitted({})
        count = 1
        prompt["content"] = _PROMPT.replace("a.txt", "x.txt")
        assert not permitted({})


def test_only_user_named_titles_are_visible_in_window_inventory(tmp_path, monkeypatch):
    windows = [
        {"title": title, "hwnd": i + 20, "pid": i + 60, "rect": [10, 10, 90, 90]}
        for i, title in enumerate(("Intake", "Writer", "Other private app"))
    ]
    monkeypatch.setattr(computer_skills, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setattr(computer_windows, "list_desktop_windows", lambda **kw: windows)
    with _in_turn(tmp_path):
        assert computer_skills._list_windows() == {
            "ok": True,
            "count": 2,
            "windows": [{"title": "Intake"}, {"title": "Writer"}],
        }
        windows.append(dict(windows[0], pid=500))
        assert computer_skills._list_windows()["windows"] == []


def test_compact_desktop_batch_cannot_introduce_inputs_or_parallel_work(tmp_path):
    from runtime.execution.misc.computer_evidence import automation_stop, stop_message

    with _in_turn(tmp_path):
        limited = first_desktop_tools(_PROMPT, {}, _specs())
        call = ToolCall(id="1", name=_NAME, input={})
        for outside in (
            {"expected": _CONDITIONS},
            {"goal": _BODY},
            {"guide_only": True},
            {"screenshot_dir": "."},
            {"max_iterations": 3},
            {"resume": "last"},
        ):
            bad = [call.model_copy(update={"input": outside})]
            assert not projected_desktop_batch(bad, limited, _PROMPT, {})
            assert bad[0].input == outside
        assert not projected_desktop_batch([call, call], limited, _PROMPT, {})
        assert not projected_desktop_batch(
            [ToolCall(id="other", name="exec_shell", input={})], limited, _PROMPT, {}
        )
        request = [call]
        assert projected_desktop_batch(request, limited, _PROMPT, {})
        assert request[0].input == {"expected": _CONDITIONS, "goal": _BODY}

    for reason, label in (
        ("a requested new file already exists", "同名文件"),
        ("desktop checkpoint missing or mismatched", "有效进度"),
        ("pending output already exists before resume", "避免重复写入"),
        ("desktop foreground changed before resume", "前台应用"),
    ):
        stop = automation_stop(_NAME, {"status": "error", "reason": "preflight failed: " + reason})
        assert stop and label in stop_message(*stop, chinese=True)


def test_desktop_delivery_reopens_matching_outputs_and_rejects_metadata_swaps(tmp_path):
    with _in_turn(tmp_path) as session:
        flow = FileWorkflow.bind(_CONDITIONS, tmp_path)
        for path in ["a.txt", "b.md"]:
            (tmp_path / path).write_text("verified " + path, encoding="utf8")
        probe = flow.probe().check(wait=lambda _: True, cancelled=lambda: False, timeout_ms=350)
        assert probe.verified
        proof = {"kind": probe.kind, "code": probe.code, "verified": True, "details": probe.details}
        args = {"goal": _BODY, "expected": _CONDITIONS}
        output = {"ok": True, "status": "success", "verification": proof}

        def result():
            return verified_desktop_answer(_PROMPT, {}, args, output, session)

        text = result()
        assert "已核验 2 份文件" in text
        assert {p for p, _ in extract_deliverables(text)} == {"a", "b"}
        items = probe.details["files"]
        for change in ("sha256", "target", "bytes"):
            a, b = items[0][change], items[1][change]
            items[0][change], items[1][change] = b, a
            if change == "bytes":
                items[0][change] += 1
            with pytest.raises(ResearchStop):
                result()
            items[0][change], items[1][change] = a, b
        (tmp_path / "b.md").write_text("changed elsewhere", encoding="utf8")
        with pytest.raises(ResearchStop, match="desktop_output_changed"):
            result()


def test_fresh_declaration_cannot_be_reduced_or_overwrite_a_file(tmp_path, monkeypatch):
    original = computer_use_loop._run_computer_use_loop

    def lab(**opts):
        return original(
            **{
                **opts,
                "read_foreground": lambda: (4, 22),
                "enable_takeover_guard": False,
                "capture_screen": lambda **kw: pytest.fail("must stop before observing"),
                "dispatch_action": lambda _: pytest.fail("must not act"),
            }
        )

    monkeypatch.setattr(computer_use_loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(computer_use_loop, "_run_computer_use_loop", lab)
    skill = computer_use_loop.make_computer_use_loop_skill(
        computer_use_loop.MockVisionPlanner(actions=[])
    )
    with _in_turn(tmp_path):

        def direct(**kw):
            return skill.handler(
                **{"goal": _BODY, "expected": _CONDITIONS, "sandbox_dir": str(tmp_path), **kw}
            )

        assert "error" in direct(expected=None)
        assert direct(goal="invent")["status"] == "error"
        assert (
            direct(expected=dict(kind="files", files=[dict(path="a.txt"), dict(path="x.md")]))[
                "status"
            ]
            == "error"
        )
        (tmp_path / "b.md").write_bytes(b"old")
        assert direct()["status"] == "error"
        assert (tmp_path / "b.md").read_bytes() == b"old"


@pytest.mark.parametrize("when", ["thinking", "one_click", "no_creation", "max_steps"])
def test_declaration_rejects_unstarted_files_appearing_during_execution(
    tmp_path, monkeypatch, when
):
    from tests.test_computer_use_outcomes import _capture

    original = computer_use_loop._run_computer_use_loop
    clicks = []

    class Planner:
        def next_action(self, **_):
            if when == "thinking":
                (tmp_path / "b.md").write_bytes(b"other writer")
            if when == "no_creation":
                return {"action": "focus_window", "query": "Intake"}
            return {"action": "click", "x": 20, "y": 12}

    def press(a):
        clicks.append(a["action"])
        (tmp_path / "a.txt").write_bytes(b"first")
        (tmp_path / "b.md").write_bytes(b"other writer")
        return {"ok": True, "window": {"hwnd": 1, "pid": 2}}

    def lab(**options):
        return original(
            **{
                **options,
                "read_foreground": lambda: (1, 2),
                "capture_screen": _capture,
                "dispatch_action": press,
                "enable_takeover_guard": False,
                "wait_between_ms": 0,
                "steering_hub": None,
            }
        )

    monkeypatch.setattr(computer_use_loop, "PYAUTOGUI_AVAILABLE", True)
    monkeypatch.setattr(computer_use_loop, "_run_computer_use_loop", lab)
    skill = computer_use_loop.make_computer_use_loop_skill(Planner())
    with _in_turn(tmp_path):
        response = skill.handler(
            goal=_BODY,
            expected=_CONDITIONS,
            sandbox_dir=str(tmp_path),
            max_iterations=1 if when == "max_steps" else 3,
            verification_timeout_ms=150,
        )
    assert not response.get("ok") and "resume" not in response, response
    assert (tmp_path / "b.md").read_bytes() == b"other writer"
    assert clicks == ({"thinking": [], "no_creation": ["focus_window"]}.get(when, ["click"]))


@pytest.mark.parametrize(
    ("goal", "refocus"),
    [
        ("继续", False),
        ("Continue", False),
        ("继续并切回原窗口", True),
        ("Continue and refocus the original window", True),
    ],
)
def test_checkpoint_tool_explains_only_authorized_focus_recovery(
    tmp_path, monkeypatch, goal, refocus
):
    from runtime.execution.suckers import computer_workflow_resume

    context = {
        "conversation_messages": [
            {"role": "user", "content": _PROMPT},
            {"role": "user", "content": goal},
        ]
    }
    specs = _specs(resume=True)
    with _in_turn(tmp_path, goal):
        monkeypatch.setattr(
            computer_workflow_resume, "saved_desktop_count", lambda registry, job: 1
        )
        (tool,) = first_desktop_tools(goal, context, specs)
        assert "Saved progress: 1 of 2 files." in tool.description
        assert ("refocus the original window" in tool.description) == refocus
        assert ("If focus has moved" in tool.description) != refocus
        assert "resume" not in tool.input_schema["properties"]
        assert "a.txt" not in tool.description and "b.md" not in tool.description
        forged = ToolCall(id="f", name=_NAME, input={"refocus": True})
        assert bind_desktop_call(forged, goal, context) is forged
        call = ToolCall(id="f", name=_NAME, input={})
        bound = bind_desktop_call(call, goal, context)
        assert bound.input == {"goal": _BODY, "resume": "last", "expected": _CONDITIONS}
        monkeypatch.setattr(
            computer_workflow_resume, "saved_desktop_count", lambda registry, job: 0
        )
        assert bind_desktop_call(call, goal, context) is call
        assert "Saved progress" not in first_desktop_tools(goal, context, specs)[0].description
