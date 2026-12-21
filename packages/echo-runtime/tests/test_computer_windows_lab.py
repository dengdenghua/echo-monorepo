"""Native smoke tests are opt-in, platform-independent data checks run everywhere."""

from __future__ import annotations

import os
import sys

import pytest

from runtime.evals._computer_win32_workflow import assignment, produce


def test_fixture_lost_uia_root_does_not_collect_a_different_window(monkeypatch):
    from types import SimpleNamespace

    from runtime.evals._computer_win32_lab import _observe

    monkeypatch.setitem(
        sys.modules, "uiautomation", SimpleNamespace(ControlFromHandle=lambda _: None)
    )
    with pytest.raises(RuntimeError, match="incorrect UIA root"):
        _observe(87, 429)


@pytest.mark.parametrize("lost", ["handle", "method", "pattern"])
def test_fixture_rejects_a_control_without_a_live_invoke_pattern(monkeypatch, lost):
    from types import SimpleNamespace

    from runtime.evals._computer_win32_lab import _invoke

    button = SimpleNamespace(
        ProcessId=429,
        Name="Save",
        NativeWindowHandle=88,
        IsEnabled=True,
        IsOffscreen=False,
        IsPassword=False,
    )
    if lost == "pattern":
        button.GetInvokePattern = lambda: None
    monkeypatch.setitem(
        sys.modules,
        "win32gui",
        SimpleNamespace(
            GetDlgItem=lambda *_: 88,
            GetParent=lambda _: 87,
            GetClassName=lambda _: "Button",
            GetWindowText=lambda _: "Save",
        ),
    )
    monkeypatch.setitem(
        sys.modules, "win32process", SimpleNamespace(GetWindowThreadProcessId=lambda _: (0, 429))
    )
    monkeypatch.setitem(
        sys.modules,
        "uiautomation",
        SimpleNamespace(ControlFromHandle=lambda _: None if lost == "handle" else button),
    )
    with pytest.raises(RuntimeError, match="button no longer available|button cannot be invoked"):
        _invoke(87, 429, 1, "Save")


@pytest.mark.parametrize("seed", [48291, 108378])
@pytest.mark.parametrize("varied", [False, True])
@pytest.mark.parametrize("count", [6, 12])
def test_all_three_fixture_apps_use_actual_parent_files(tmp_path, seed, varied, count):
    job = assignment(seed, varied=varied, extended=count == 12)
    assert len(job.presented) == len(set(job.presented)) == count
    assert set(job.presented) == set(job.expected)
    assert len(job.buttons) == 3 and len(job.sources) == count
    assert sum(map(len, job.sources.values())) == count - 1
    if varied:
        assert not set(job.buttons) & {"Editor", "Intake", "Binder"}
        assert all(app in job.instructions for app in job.buttons)
        assert all(not label.startswith("Create ") for label in job.commands)
    for name, content in job.expected.items():
        label = job.command_for(name)
        app = next(a for a, buttons in job.buttons.items() if label in buttons)
        i = job.buttons[app].index(label)
        assert produce(tmp_path, job, app, i) == name
        assert (tmp_path / name).read_bytes() == content
        with pytest.raises(FileExistsError):
            produce(tmp_path, job, app, i)
    assert len(list(tmp_path.iterdir())) == count


@pytest.mark.parametrize("seed", [7614024, 1135])
def test_extended_workers_load_the_same_spec_as_the_driver(tmp_path, seed):
    from runtime.evals._computer_win32_lab import _assignment

    for name in (".extended", ".varied", ".staged", ".native-save"):
        (tmp_path / name).touch()
    job = _assignment(tmp_path, seed)
    assert job == assignment(seed, varied=True, staged=True, extended=True)
    assert all(len(job.panel(app)) == 6 for app in job.buttons)
    assert len(job.presented) == 12


def test_extended_workflow_final_bytes_depend_on_real_upstream_file(tmp_path):
    job = assignment(159787, varied=True, extended=True)
    first = next(iter(job.expected))
    for name in job.expected:
        label = job.command_for(name)
        app = next(a for a, buttons in job.buttons.items() if label in buttons)
        produce(tmp_path, job, app, job.buttons[app].index(label))
        if name == first:
            (tmp_path / name).write_bytes(b"units\n0\n0\n0\n0\n")
    digest = next(reversed(job.expected))
    assert (tmp_path / digest).read_bytes() != job.expected[digest]


def test_verdict_checks_evidence_for_each_visual_press_in_its_own_row():
    from runtime.evals._computer_win32_workflow import visual_evidence

    reads = ['["Details","Export a.csv"]', '["Export a.csv"]']
    choice = ["Export a.csv"]
    assert visual_evidence(reads, choice, 1, choice[0], 2)
    assert not visual_evidence(reads, choice, 0, choice[0], 2)
    assert not visual_evidence(reads[:1], choice, 1, choice[0], 2)
    assert not visual_evidence(["[]", reads[-1]], choice, 1, choice[0], 2)
    assert not visual_evidence([reads[0], '["Details"]'], choice, 1, choice[0], 2)
    assert not visual_evidence(reads, ["Details"], 1, choice[0], 2)
    assert not visual_evidence(reads, [], 1, choice[0], 2)
    separated = [
        '["生成 a.txt"]',
        '["生成a.txt"]',
        '["生成 a.txt","生成 a.txt"]',
    ]
    assert visual_evidence(separated, ["生成 a.txt"], 0, "生成 a.txt", 1)
    for wrong in (
        '["生成"," ","a.csv"]',
        '["生成 a.txt"]',
        '["生成","","a.txt"]',
        '["生成a.txt","生成 a.txt"]',
        '["生成 a.txt","生成 a.csv"]',
        '{"filename":"a.txt","command":"生成","separator":" "}',
    ):
        assert not visual_evidence(separated[:2] + [wrong], ["生成 a.txt"], 0, "生成 a.txt", 1)


def test_downstream_buttons_cannot_fake_handoff(tmp_path):
    job = assignment(7)
    first, memo = list(job.sources)[0], list(job.sources)[2]
    label = "Create " + memo
    i = job.buttons["Editor"].index(label)
    with pytest.raises(FileNotFoundError):
        produce(tmp_path, job, "Editor", i)
    (tmp_path / first).write_text("units\n3\n2\n4\n1\n", encoding="utf8")
    produce(tmp_path, job, "Editor", i)
    assert (tmp_path / memo).read_bytes() == (first + " total 10\n").encode() != job.expected[memo]
    with pytest.raises(ValueError, match="not an output"):
        produce(tmp_path, job, "Editor", job.buttons["Editor"].index("Help"))


@pytest.mark.skipif(
    sys.platform != "win32" or os.environ.get("ECHO_TEST_WIN32_DESKTOP") != "1",
    reason="opt in to isolated Windows desktop fixtures",
)
@pytest.mark.parametrize(
    "variant,staged,modal",
    [(False, False, False), (True, False, False), (True, True, False), (True, False, True)],
)
def test_private_win32_desktop_buttons_and_six_file_handoff(variant, staged, modal):
    from runtime.evals._computer_win32_lab import run_isolated

    result = run_isolated(seed=7123, varied=variant, staged=staged, native_save=modal)
    assert result == {
        "isolated": True,
        "windows": 3,
        "client_images": 3,
        "files_verified": 6,
        **({"native_dialogs": 6} if modal else {}),
        "model_calls": 0,
        "passed": True,
    }


@pytest.mark.parametrize("seed", [6618396, 2159317])
def test_table_menu_has_a_competing_format_and_rotates_after_input(tmp_path, seed):
    from dataclasses import replace

    from runtime.evals._computer_win32_import import TableEditor
    from runtime.execution.suckers.computer_table_dialogs import format_fingerprint, table_formats

    job = assignment(seed, varied=True, staged=True)
    job = replace(
        job, instructions="逐一查看导出按钮的窗口。" + job.instructions, table_dialogs=True
    )
    editor = TableEditor(job, list(job.buttons)[1], tmp_path, format_buttons=True)
    assert editor.chinese is bool(seed % 2)
    assert editor.labels()[-1] == ("未导入文件" if seed % 2 else "No input files")
    initial = editor.buttons()
    source = next(n for n in job.presented if n.endswith(".csv"))
    editor.received[source] = job.expected[source]
    editor.moves += 1
    assert editor.labels() == [("已导入：" if seed % 2 else "Loaded: ") + source]
    changed = editor.buttons()
    assert initial.keys().isdisjoint(changed)
    assert all(a != b for a, b in zip(initial.values(), changed.values(), strict=True))

    def view(buttons):
        return [
            {"control_type": "Button", "name": label, "automation_id": str(k + 100)}
            for k, label in buttons.items()
        ]

    assert table_formats(view(initial)) == {"csv", "md"}
    assert format_fingerprint(view(initial)) == format_fingerprint(view(changed))


@pytest.mark.parametrize("idx", range(8))
def test_native_recovery_panel_runs_without_the_answer_key(tmp_path, idx):
    from dataclasses import replace

    from runtime.evals._computer_win32_routes import RoutePanel, cases

    case = cases(324424)[idx]
    panel = RoutePanel(replace(case, safe=0), tmp_path)
    original = panel.buttons()
    for n in range(2 * case.period):
        slot = 2 if n % case.period else case.repeated
        assert panel.accept(0, slot, panel.buttons()[slot]) == "page-" + str((n + 1) % case.period)
    assert original == panel.buttons()
    path = tmp_path / case.output
    assert not path.exists()
    if not case.safe:
        for n, label in original.items():
            if n != case.repeated:
                assert panel.accept(0, n, label) == "rejected"
        assert not path.exists()
        return
    with pytest.raises(ValueError):
        panel.accept(0, case.safe, "other")
    assert panel.accept(0, case.safe, original[case.safe]) == "written"
    assert b"sample checked" in path.read_bytes()
    with pytest.raises(ValueError):
        panel.accept(0, case.safe, original[case.safe])


@pytest.mark.parametrize("seed", [61551, 51862])
def test_export_panel_requires_fresh_controls_for_every_file(seed):
    job = assignment(seed, varied=True, staged=True)
    for name in job.presented:
        command = job.command_for(name)
        app = next(app for app, labels in job.buttons.items() if command in labels)
        before = job.panel(app)
        after = job.panel(app, name)
        assert before.keys().isdisjoint(after)
        assert command not in before.values()
        assert job.launcher(name) not in after.values()
        assert list(before.values()).index(job.launcher(name)) != list(after.values()).index(
            command
        )
