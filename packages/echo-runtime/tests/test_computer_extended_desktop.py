"""Long desktop jobs must not truncate the manifest or confuse 1 with 10."""

from __future__ import annotations

import json
from typing import Any

import pytest

from runtime.evals._computer_win32_workflow import assignment, produce
from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.misc.desktop_request import MAX_DESKTOP_FILES, desktop_request
from runtime.execution.suckers.computer_use_loop import ModelRouterVisionPlanner
from runtime.execution.suckers.computer_use_schema import desktop_loop_schema
from runtime.execution.suckers.computer_workflow import (
    FileWorkflow,
    _DependencyLine,
    _result_index,
    default_step_limit,
)
from runtime.platform.models.llm import ModelResponse


class _LocalArrows:
    def __init__(self):
        self.seen = []

    def call(self, request):
        query = request.messages[-1].content
        self.seen.append(query)
        if "combine" in query.casefold():
            return ModelResponse(text="A + B -> C")
        if "依赖" in query:
            return ModelResponse(text="B + C -> A")
        if "生成" in query or "制作" in query:
            return ModelResponse(text="A -> B")
        if "from" in query:
            return ModelResponse(text="B -> A")
        pytest.fail("A full-goal fallback could hide lost edges")


@pytest.mark.parametrize("seed", [1135, 7614024, 5186743, 3146884])
@pytest.mark.parametrize("compound", [False, True])
def test_plans_twelve_outputs_retains_all_eleven_edges_and_checks_all_bytes(
    tmp_path, seed, compound
):
    task = assignment(seed, varied=True, staged=True, extended=True, compound=compound)
    if compound:
        simple = assignment(seed, varied=True, staged=True, extended=True)
        assert len(task.instructions.splitlines()) < len(simple.instructions.splitlines())
        assert (task.expected, task.presented, task.buttons, task.sources) == (
            simple.expected,
            simple.presented,
            simple.buttons,
            simple.sources,
        )
    goal = (
        "In the open Windows apps, create the following files: "
        + ", ".join(task.presented)
        + ".\n"
        + task.instructions
    )
    request = desktop_request(goal)
    assert request and request.paths == task.presented
    spec = request.conditions()
    assert default_step_limit(spec) == 38
    flow = FileWorkflow.bind(spec, tmp_path)
    router = _LocalArrows()
    planner = ModelRouterVisionPlanner(router=router, model="unit")
    flow.plan(planner, task.instructions, lambda: False)
    assert flow.mode == "model" and len(router.seen) == len(set(router.seen))
    assert 3 <= len(router.seen) <= (6 if compound else 3)
    assert all(".csv" not in q and ".md" not in q and ".txt" not in q for q in router.seen)
    preview = FileWorkflow.preview(request.paths, task.instructions, planner, lambda: False)
    assert preview["dependency_mode"] == "relations"
    assert len(preview["steps"]) == 12
    assert sum(map(len, flow.model_inputs.values())) == 11
    flow.started = set()
    for position, j in enumerate(flow.order, 1):
        name = task.presented[j - 1]
        assert flow.current_output == name
        required = set(task.sources[name])
        assert {task.presented[i - 1] for i in flow.model_inputs[j]} == required
        step = preview["steps"][position - 1]
        assert step["file"] == name
        assert {preview["steps"][i - 1]["file"] for i in step["requires"]} == required
        assert all(i < position for i in step["requires"])
        label = task.command_for(name)
        app = next(a for a, buttons in task.buttons.items() if label in buttons)
        flow.record_input()
        produce(tmp_path, task, app, task.buttons[app].index(label))
        assert flow.advance(lambda _: True, lambda: False) == (
            "complete" if position == 12 else "pending"
        )
        assert (tmp_path / name).read_bytes() == task.expected[name]
    # This check reads the entire twelve-file set, not one newly saved
    # file. Use the public loop's final verification budget and require
    # two matching samples even on a loaded Windows host.
    evidence = flow.probe().check(wait=lambda _: True, cancelled=lambda: False, timeout_ms=1000)
    assert evidence.verified and evidence.details["checks"] >= 2
    verification = dict(kind="files", code=evidence.code, verified=True, details=evidence.details)
    output = {"ok": True, "status": "success", "verification": verification}
    assert has_verified_outcome("computer_use_loop", output)
    forged = json.loads(json.dumps(output))
    records = forged["verification"]["details"]["files"]
    records[-1]["id"] = records[0]["id"]
    assert not has_verified_outcome("computer_use_loop", forged)
    (tmp_path / task.presented[9]).write_text("different")
    assert not flow.inputs_unchanged(lambda: False)
    assert not flow.observe().verified


def test_twelve_way_local_join_is_one_parse_not_a_prefix():
    line = _DependencyLine("anonymous", tuple(range(1, 13)))
    letters = "ABCDEFGHIJKL"
    assert _result_index(" + ".join(letters[:11]) + " -> L", line) == 11
    for malformed in (
        "A+B+C+D+E+F+G+H+I+J -> L",
        "A+B+C+D+E+F+G+H+I+J+K -> A",
        "A+B+C+D+E+F+G+H+I+J+K -> M",
    ):
        with pytest.raises(ValueError):
            _result_index(malformed, line)


def test_schema_and_explicit_prerequisites_allow_twelve_not_thirteen(tmp_path):
    assert MAX_DESKTOP_FILES == 12
    schema = desktop_loop_schema()
    items = schema["properties"]["expected"]["properties"]["files"]
    assert items["maxItems"] == 12
    after = items["items"]["properties"]["after"]
    assert after["maxItems"] == 11 and after["items"]["maximum"] == 12
    files: list[dict[str, Any]] = [{"path": f"part-{i}.txt"} for i in range(1, 13)]
    files[0]["after"] = list(range(2, 13))
    flow = FileWorkflow.bind({"kind": "files", "files": files}, tmp_path)
    assert flow.order[-1] == 1
    extra = {"path": "extra.txt"}
    files.append(extra)
    with pytest.raises(ValueError):
        FileWorkflow.bind({"kind": "files", "files": files}, tmp_path)
    request = (
        "在 Windows 窗口中创建下列文件："
        + "、".join(row["path"] for row in files)
        + "。\n由 Maker 创建"
        + "、".join(row["path"] for row in files)
        + "。"
    )
    assert desktop_request(request) is None
