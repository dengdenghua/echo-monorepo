"""Filenames and application roles are data, not instructions to switch to pixels."""

import pytest

from runtime.execution.suckers.computer_use_fast_path import should_use_uia_fast_path
from runtime.execution.suckers.computer_workflow import FileWorkflow


@pytest.mark.parametrize("keyword", ["Canvas", "游戏", "Figma", "WebGL", "Screenshot", "Pixel"])
def test_window_assignments_and_file_names_do_not_hide_labelled_controls(tmp_path, keyword):
    first = f"{keyword} 26"
    titles = {first: (100, 1), "Oak 31": (200, 2)}
    edges = "report.md 依赖 canvas.csv。"
    role = f"使用窗口「{first}」负责 CSV，「Oak 31」负责 MD。"
    instruction = role + "\n" + edges
    spec = {"kind": "files", "files": [{"path": "canvas.csv"}, {"path": "report.md"}]}
    flow = FileWorkflow.bind(spec, tmp_path)
    flow.started = set()
    flow.active_window = titles[first]
    flow.goal = instruction
    augmented = flow.guidance(instruction)
    buttons = [
        {"name": s, "control_type": "Button"} for s in ("Help", "导出 canvas.csv…", "Cancel")
    ]
    assert not should_use_uia_fast_path(augmented, buttons)[0]
    route = flow.routing_goal(augmented, titles)
    assert should_use_uia_fast_path(route, buttons)[0]
    assert not should_use_uia_fast_path(route, buttons[:1])[0]
    assert not should_use_uia_fast_path(route, buttons, force_vision=True)[0]
    assert flow.goal == instruction and flow.guidance(instruction) == augmented
    assert flow.routing_goal(augmented, {first: (100, 1)}) == augmented
    flow.active_window = (300, 3)
    assert flow.routing_goal(augmented, titles) == augmented
    flow.active_window = titles[first]
    for extra in [
        "\nRead the unlabeled canvas.",
        " Perform a pixel check.",
        "\n请放大画布进行核对。",
    ]:
        flow.goal = instruction + extra
        scope = flow.routing_goal(flow.guidance(flow.goal), titles)
        assert not should_use_uia_fast_path(scope, buttons)[0]
    flow.goal = role + " using the canvas.\n" + edges
    assert flow.routing_goal(flow.goal, titles) == flow.goal
