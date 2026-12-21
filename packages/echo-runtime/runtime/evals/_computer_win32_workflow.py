"""Reproducible six- and twelve-output tasks for the isolated native Windows lab."""

from __future__ import annotations

import hashlib
import json
import random
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from runtime.execution.suckers.computer_save_dialog import (
    Allowed,
    Export,
    Foreground,
    Wait,
    Window,
    complete_save_as,
    complete_table_open,
)


@dataclass(frozen=True)
class Assignment:
    instructions: str
    buttons: dict[str, list[str]]
    sources: dict[str, tuple[str, ...]]
    amounts: dict[str, tuple[int, ...]]
    expected: dict[str, bytes]
    presented: tuple[str, ...]
    commands: dict[str, str] = field(default_factory=dict)
    staged: bool = False
    row_variant: str = ""
    reviewed_rows: bool = False
    table_dialogs: bool = False

    @property
    def import_after(self) -> int:
        from runtime.execution.misc.desktop_request import import_review

        return import_review(self.instructions)

    @property
    def review_points(self) -> tuple[int, ...]:
        from runtime.execution.misc.desktop_request import split_reviews

        total = len(self.presented)
        return split_reviews(self.instructions, total)[1] + (
            (total - 1,) if self.import_after else ()
        )

    def command_for(self, filename: str) -> str:
        return next(label for label, target in self.commands.items() if target == filename)

    def launcher(self, filename: str) -> str:
        if not self.staged:
            return self.command_for(filename)
        return f"导出 {filename}…" if "窗口" in self.instructions else f"Export {filename}..."

    def panel(self, app: str, pending: str = "") -> dict[int, str]:
        """Map native control IDs to labels, not to a planner's UIA indices."""
        labels = self.buttons[app]
        if not pending:
            return {
                i: self.launcher(self.commands[label]) if label in self.commands else label
                for i, label in enumerate(labels)
            }
        if not self.staged:
            raise ValueError("unexpected panel")
        source = labels.index(self.command_for(pending))
        # Each export panel has a new set of controls. The confirmation
        # changes both its location and its ID. The other output is a decoy.
        shift = 1 + source % (len(labels) - 1)
        start = 10 * (1 + source)
        return {start + i: label for i, label in enumerate(labels[shift:] + labels[:shift])}


def assignment(
    seed: int,
    *,
    varied: bool = False,
    staged: bool = False,
    extended: bool = False,
    compound: bool = False,
) -> Assignment:
    """Prepare independent expected bytes, including each internal node of the tree."""
    rng = random.Random(seed)
    size = 4 if extended else 2
    stems = (
        rng.sample(["coral", "cedar", "ivy", "jade", "iris", "lake", "dawn", "peak"], 2 * size)
        if varied
        else ["west", "east", "north", "south", "coast", "inland", "total", "receipt"]
        if extended
        else ["west", "east", "totals", "receipt"]
    )

    def filenames(labels: list[str], ext: str) -> list[str]:
        return [f"{name}-{rng.randrange(100, 1000)}.{ext}" for name in labels]

    data = filenames(stems[:size], "csv")
    notes = filenames(stems[:size], "md")
    reports = filenames(stems[size:], "txt")
    files = data + notes + reports
    amounts = {name: tuple(rng.randrange(11, 180) for _ in range(4)) for name in data}
    sources: dict[str, tuple[str, ...]] = {name: () for name in data}
    expected = {
        name: ("units\n" + "".join(f"{n}\n" for n in values)).encode()
        for name, values in amounts.items()
    }
    totals = {}
    for source, note in zip(data, notes, strict=True):
        sources[note] = (source,)
        totals[note] = sum(amounts[source])
        expected[note] = f"{source} total {totals[note]}\n".encode()

    lines = []
    remaining = list(notes)
    for report in reports[:-1]:
        left, right, *remaining = remaining
        sources[report] = (left, right)
        totals[report] = totals[left] + totals[right]
        expected[report] = f"combined {totals[report]}\n".encode()
        lines.append(
            f"{report} 依赖 {left} 和 {right}。"
            if seed % 2
            else f"Combine {left} and {right} into {report}."
        )
        remaining.append(report)
    total, receipt = reports[-2:]
    sources[receipt] = (total,)
    expected[receipt] = (hashlib.sha256(expected[total]).hexdigest() + "\n").encode()
    lines.append(f"用 {total} 生成 {receipt}。" if seed % 2 else f"Create {receipt} from {total}.")
    lines.extend(
        f"由 {src} 制作 {dst}。" if seed % 2 else f"Make {dst} from {src}."
        for src, dst in zip(data, notes, strict=True)
    )
    intro = (
        "使用三个窗口中的 Create 按钮，各生成一次。Intake 生成 CSV，Editor 生成 MD，Binder 生成 TXT。用 focus_window 切换到准确的窗口标题。"
        if seed % 2
        else "Use the Create buttons once per output. Intake makes CSV files, Editor makes MD files and Binder makes TXT files. To switch, use focus_window with the window title."
    )
    rng.shuffle(lines)
    if compound:
        # Rephrase the very same job without changing a single window,
        # label, expected byte or entry in the presented manifest.
        grouped = []
        while lines:
            first = lines.pop(0)
            shared = next(
                (line for line in lines if any(f in first and f in line for f in files)), None
            )
            if shared:
                lines.remove(shared)
                if seed % 2:
                    first = first.removesuffix("。") + "，" + shared
                else:
                    first = first.removesuffix(".") + ", and " + shared[0].lower() + shared[1:]
            grouped.append(first)
        lines = grouped
    titles = ["Intake", "Editor", "Binder"]
    verbs = ["Create"] * 3
    extra = ["Preview", "Help"]
    if varied:
        stems = (
            ["青禾", "星野", "白榆", "清岚", "天枢"]
            if seed % 2
            else ["Quartz", "Cobalt", "Marble", "Willow", "Topaz"]
        )
        titles = [f"{stem} {rng.randrange(10, 100)}" for stem in rng.sample(stems, 3)]
        verbs = ["导出", "生成", "另存为"] if seed % 2 else ["Export", "Generate", "Save as"]
        rng.shuffle(verbs)
        extra = ["预览", "说明"] if seed % 2 else ["Details", "Settings"]
        assignments = [
            f"「{title}」负责 {kind}" if seed % 2 else f"{title} for {kind}"
            for title, kind in zip(titles, ["CSV", "MD", "TXT"], strict=True)
        ]
        rng.shuffle(assignments)
        intro = (
            ("使用窗口" + "，".join(assignments) + "。")
            if seed % 2
            else ("Use these windows: " + ", ".join(assignments) + ".")
        )
    buttons = {}
    commands = {}
    for app, names, verb in zip(titles, (data, notes, reports), verbs, strict=True):
        commands.update({f"{verb} {name}": name for name in names})
        labels = [f"{verb} {name}" for name in names] + extra
        rng.shuffle(labels)
        buttons[app] = labels
    rng.shuffle(files)
    return Assignment(
        intro + "\n" + "\n".join(lines),
        buttons,
        sources,
        amounts,
        expected,
        tuple(files),
        commands,
        staged,
    )


def produce(
    folder: Path, job: Assignment, app: str, slot: int, *, destination: Path | None = None
) -> str:
    """Executed by the button's owning process. Read actual upstream files."""
    label = job.buttons[app][slot]
    if label not in job.commands:
        raise ValueError("not an output")
    name = job.commands[label]
    inputs = [(folder / n).read_bytes() for n in job.sources[name]]
    if job.row_variant:
        from ._computer_win32_rows import transform

        text = transform(job, name, inputs)
    elif not inputs:
        text = "\n".join(["units", *map(str, job.amounts[name])]) + "\n"
    elif name.endswith(".md"):
        rows = inputs[0].decode().splitlines()
        if rows[0] != "units" or len(rows) != 5:
            raise ValueError("unexpected input")
        total = sum(map(int, rows[1:]))
        text = f"{job.sources[name][0]} total {total}\n"
    elif name.endswith(".json"):
        if len(inputs) != 1:
            raise ValueError("wrong receipt source")
        text = '{"sha256":"' + hashlib.sha256(inputs[0]).hexdigest() + '"}\n'
    elif len(inputs) >= 2:
        total = sum(int(row.decode().split()[-1]) for row in inputs)
        text = f"combined {total}\n"
    else:
        text = hashlib.sha256(inputs[0]).hexdigest() + "\n"
    path = destination if destination is not None else folder / name
    if path != folder / name:
        raise ValueError("wrong file selection")
    with path.open("xb") as out:
        out.write(text.encode())
    return name


def visual_evidence(
    reads: list[str], choices: list[str], slot: int, label: str, count: int
) -> bool:
    """Grade both transcriptions and the proposed control against actual row geometry."""
    if len(reads) not in (2, 3) or len(choices) != 1:
        return False
    try:
        rows, *intermediate, single = [json.loads(item) for item in reads]
    except (ValueError, TypeError, RecursionError):
        return False
    if intermediate:
        verb, space, filename = label.partition(" ")
        if (
            not space
            or verb not in {"另存为", "生成", "导出", "导出为", "创建", "新建"}
            or intermediate != [[verb + filename]]
        ):
            return False
        # The taller reread contains the same control twice. Both complete
        # strings, including the command gap, must agree with native text.
        isolated = single == [label, label]
    else:
        isolated = single == [label]
    return (
        isinstance(rows, list)
        and len(rows) == count
        and all(isinstance(row, str) and row.isprintable() and len(row) <= 120 for row in rows)
        and 0 <= slot < count
        and rows[slot] == label
        and rows.count(label) == 1
        and isolated
        and choices[-1] in (label, json.dumps(label, ensure_ascii=False))
    )


def _visible_sources(controls: list[dict[str, Any]]) -> list[str]:
    visible = []
    for c in controls:
        name = str(c.get("name", ""))
        if not name.startswith(("已导入：", "Loaded: ")):
            continue
        if (
            c.get("offscreen")
            or not c.get("enabled", True)
            or c.get("control_type") not in ("Text", "TextControl", "ListItem", "ListItemControl")
        ):
            raise ValueError("hidden merge input")
        visible.append(name[4:] if name.startswith("已导入：") else name[8:])
    return visible


def _review_imports(
    job: Assignment,
    actions: list[dict[str, str]],
    writes: list[str],
    selected: str,
    stop: dict[str, Any],
    audit: dict[str, Any],
    controls: list[dict[str, Any]],
    retained: tuple[str, ...] = (),
) -> list[str]:
    """Compare Open acknowledgements with live Win32 labels before and after restart."""
    count = job.import_after if len(writes) == len(job.presented) - 1 else 0
    if stop.get("review_imported", 0) != count or audit.get("review_imported", 0) != count:
        raise ValueError("unexpected merge receipt")
    if not count:
        return []
    remaining = set(job.expected).difference(writes)
    if len(remaining) != 1:
        raise ValueError("unexpected remaining outputs")
    sources = job.sources[remaining.pop()]
    since = max((i for i, a in enumerate(actions) if "native_save" in a), default=-1) + 1
    names = [*retained, *(a["native_open"] for a in actions[since:] if "native_open" in a)]
    visible = _visible_sources(controls)
    imports = [
        event
        for event in audit["milestones"]
        if event["action"] == "desktop_imported" and event.get("checked") == len(writes)
    ]
    if not (
        count < len(sources)
        and len(names) == len(set(names)) == count
        and set(names) <= set(sources) <= set(writes)
        and visible == names
        and actions[-1] == {"app": selected, "native_open": names[-1]}
        and [m["imported"] for m in imports] == list(range(len(retained) + 1, count + 1))
    ):
        raise ValueError("inconsistent merge checkpoint")
    return names


def _check_review_observations(
    prior: dict[str, Any],
    stages: tuple[int, ...],
    expected: dict[str, bytes],
    *,
    defer: bool,
    final: bool,
) -> int:
    """Reject a skipped checkpoint, repeated journal or early delivery.

    These are test observations only. None of them are passed to the new
    model, tool registry or desktop checkpoint store as recovery inputs.
    """
    stage = prior.get("stage")
    if type(stage) is not int or not 1 <= stage <= len(stages) or (stage == len(stages)) != final:
        raise ValueError("unexpected review stage")
    points = stages[:stage]
    stops = prior["stops"]
    files = prior["writes"]
    audits = prior["audits"]
    waits = int(defer and stage > 1)
    if (
        len(files) != points[-1]
        or len(set(files)) != len(files)
        or not set(files) <= expected.keys()
        or prior["stop"].get("verified_files") != points[-1]
        or prior["stop"].get("reason") != "desktop_review_pause"
        or len(audits) != stage + waits
        or not all(a.get("checked") and not a.get("links") for a in audits)
        or tuple(a.get("review_after") for a in audits if "review_after" in a) != points
        or (waits and not audits[1].get("waiting_for_refocus"))
        or len(stops) != stage - 1
        or any(
            not row.get("stopped")
            or row.get("after") != n
            or row.get("resumed") != n
            or row.get("unchanged") != n
            or row.get("refocused") is False
            for row, n in zip(stops, points[:-1], strict=True)
        )
        or len(prior["exits"]) != stage - 1
        or any(
            mark.get("verified_before_exit") != n or not mark.get("encrypted_bytes")
            for mark, n in zip(prior["exits"], points[:-1], strict=True)
        )
    ):
        raise ValueError("inconsistent independent review history")
    return stage


def run_native_task(
    job: Assignment,
    root: Path,
    router: Any,
    model: str,
    windows: dict[str, tuple[int, int]],
    observe: Callable[[int, int], tuple[str, list[dict[str, Any]]]],
    invoke: Callable[[int, int, int, str], None],
    wait_ready: Callable[[Callable[[], bool]], None],
    *,
    pause_after: int = 0,
    websocket: bool = False,
    vision: bool = False,
    exit_review: int = 0,
    previous: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Exercise the production planner/loop without giving it a desktop input driver."""
    from runtime.execution.suckers.computer_table_source import TableSource
    from runtime.execution.suckers.computer_use_guard import control_identity
    from runtime.execution.suckers.computer_use_loop import (
        ModelRouterVisionPlanner,
        _run_computer_use_loop,
    )
    from runtime.execution.suckers.computer_workflow import default_step_limit
    from runtime.execution.suckers.computer_workflow_resume import DesktopCheckpoints, DesktopTurn
    from runtime.platform.models.llm import ModelRouter
    from runtime.platform.process.session import Session, session_scope

    from ._computer_desktop_pair import DesktopPair
    from ._computer_win32_import import commands, format_button, is_editor, menu_chinese

    if websocket and not (root / ".varied").is_file():
        # Give the model only roles and required files. Do not name the
        # focus action or the command labels on the fixture buttons.
        first, _, instructions = job.instructions.partition("\n")
        roles = (
            "窗口 Intake 负责 CSV，Editor 负责 MD，Binder 负责 TXT。"
            if "窗口" in first
            else "The Intake window handles CSV, Editor handles MD, and Binder handles TXT."
        )
        job = replace(job, instructions=roles + "\n" + instructions)
    others = set(windows) - set(job.buttons)
    if len(others) != int(websocket):
        raise ValueError("unexpected fixture inventory")
    selected = next(iter(others), next(reversed(job.buttons)))
    discover = (root / ".discover").is_file()
    survey_seen: set[str] = set()
    scans: list[int] = []
    discovery_calls: list[str] = []
    actions: list[dict[str, str]] = []
    writes: list[str] = []
    opened: list[str] = []
    received: list[str] = []
    rollback: tuple[str, tuple[str, ...], int] | None = None

    def kept_inputs() -> bool:
        return bool(rollback and rollback[1] and tuple(received) == rollback[1])

    typed = (root / ".format-buttons").is_file()
    chinese = menu_chinese(job, typed)
    import_label, save_label = commands(chinese)
    typed_choices = (
        {format_button(chinese, fmt) for fmt in ("csv", "tsv", "md")} if typed else {save_label}
    )
    typed_saves: list[str] = []
    draws: dict[str, dict[str, Any]] = {}
    transfer_calls = 0
    pending = ""
    modal = (root / ".native-save").is_file()
    modal_ack: Path | None = None
    failed: list[str] = []
    requests = 0
    pictures = 0
    references = corrections = 0
    decisions: list[str] = []
    confirmations: list[str] = []
    visual_checks: list[bool] = []
    reads_since_press: list[str] = []
    selections_since_press: list[str] = []
    paused = False
    resumed = False

    comparison = DesktopPair(root)

    class Meter(ModelRouter):
        def call(self, request: Any) -> Any:
            nonlocal requests, pictures, references, corrections, transfer_calls
            if others and any(
                title in str(item.content) for title in others for item in request.messages
            ):
                failed.append("unrelated title in model request")
                raise ValueError(failed[-1])
            requests += 1
            if request.images_b64:
                pictures += 1
                if not vision or selected in others:
                    failed.append("unexpected image")
                    raise ValueError(failed[-1])
            prompt = str(request.messages[-1].content)
            if discover:
                for tag in ("inspect_windows", "window_offers", "export_buttons"):
                    if '"' + tag + '"' in prompt:
                        discovery_calls.append(tag)
                        if str(root) in prompt or any(
                            k in prompt
                            for k in ("已导入：", "Loaded:", "Preview", "Details", "automation_id")
                        ):
                            failed.append("unexpected control content")
                            raise ValueError(failed[-1])
            if job.table_dialogs and '"already_loaded"' in prompt:
                transfer_calls += 1
                if (
                    str(root) in prompt
                    or "Amount" in prompt
                    or "Loaded:" in prompt
                    or "已导入：" in prompt
                ):
                    raise ValueError("unexpected control data")
            if not vision and not request.images_b64:
                references += int("Matching filename in the current list" in prompt)
                corrections += int(prompt.endswith("Exact button label:"))
            response = comparison.decide(router, request)
            if request.images_b64:
                decisions.append(response.text.strip()[:135])
                reads_since_press.append(response.text)
            elif vision and "Exact button label:" in str(request.messages[-1].content):
                confirmations.append(response.text.strip()[:80])
                selections_since_press.append(response.text.strip())
            return response

    def grounding() -> str:
        return (
            "Current window: "
            + selected
            + "\nOpen window titles: "
            + ", ".join(windows)
            + "\nTo choose another open window use "
            + '{"action":"focus_window","query":"exact title"}.'
        )

    def snapshot() -> tuple[str, list[dict[str, Any]]]:
        nonlocal paused
        if selected in others:
            failed.append("unrelated observation")
            raise ValueError(failed[-1])
        if not websocket and pause_after and not resumed and len(writes) == pause_after:
            # The next observation happens only after the runtime has
            # had a chance to validate the previous dispatch.
            paused = True
        text, controls = observe(*windows[selected])
        survey_seen.add(selected)
        if vision:
            # Keep only geometry, enabled state and stable native identities.
            # The file labels and their positions must be read from pixels.
            buttons = [{**c, "name": ""} for c in controls if c["control_type"] == "Button"]
            if len(buttons) != len(job.buttons[selected]) or not all(
                c.get("automation_id") and c["automation_id"].isdecimal() for c in buttons
            ):
                raise ValueError("missing native control identity")
            return "", buttons
        return text, controls

    def catalog() -> list[dict[str, Any]]:
        import win32gui
        import win32process

        observed = []
        for title, (hwnd, pid) in windows.items():
            if (
                win32process.GetWindowThreadProcessId(hwnd)[1] != pid
                or not win32gui.IsWindowVisible(hwnd)
                or win32gui.GetWindowText(hwnd) != title
            ):
                raise RuntimeError("fixture window changed")
            observed.append(
                {"title": title, "hwnd": hwnd, "pid": pid, "rect": win32gui.GetWindowRect(hwnd)}
            )
        return observed

    def foreground() -> Window:
        if modal:
            from runtime.evals._computer_win32_lab import active_popup

            return active_popup(windows[selected])
        return windows[selected]

    def open_table(
        source: TableSource, dialog: Window, current: Foreground, allowed: Allowed, wait: Wait
    ) -> bool:
        nonlocal pending, modal_ack
        if pending != ":open" or modal_ack is None or not is_editor(job, selected):
            failed.append("unexpected Open dialog")
            return False
        if not complete_table_open(source, dialog, current, allowed, wait):
            failed.append("native Open not confirmed")
            return False
        wait_ready(modal_ack.is_file)
        reply = modal_ack.read_text(encoding="utf8")
        if (
            reply != "imported:" + source.name
            or source.name not in writes
            or source.name in received
            or (output / source.name).read_bytes() != job.expected[source.name]
        ):
            failed.append("wrong native input")
            return False
        received.append(source.name)
        actions.append({"app": selected, "native_open": source.name})
        pending, modal_ack = "", None
        return True

    def save(
        export: Export, dialog: Window, current: Foreground, allowed: Allowed, wait: Wait
    ) -> bool:
        nonlocal pending, modal_ack
        if not pending or modal_ack is None:
            failed.append("unexpected dialog")
            return False
        if typed and pending == ":save":
            chosen = actions[-1].get("button", "")
            if chosen != format_button(chinese, export.name.rpartition(".")[2]):
                failed.append("wrong table export format")
                return False
            typed_saves.append(chosen)
        if not complete_save_as(export, dialog, current, allowed, wait):
            failed.append("native confirmation failed")
            return False
        wait_ready(modal_ack.is_file)
        reply = modal_ack.read_text(encoding="utf-8")
        if pending == ":save":
            if (
                not is_editor(job, selected)
                or not received
                or reply not in job.sources
                or reply in opened
                or set(received) != set(job.sources[reply])
            ):
                failed.append("wrong imported set")
                return False
            received.clear()
            opened.append(reply)
            pending = reply
        if reply != pending or reply != export.name or not (output / reply).is_file():
            failed.append("wrong native output")
            return False
        actions.append({"app": selected, "native_save": reply})
        writes.append(reply)
        pending, modal_ack = "", None
        return True

    def dispatch(action: dict[str, Any]) -> dict[str, Any]:
        nonlocal selected, pending, modal_ack
        targets = {
            f"win32:{h}:{p}": name for name, (h, p) in windows.items() if name in job.buttons
        }
        if action["action"] == "focus_window" and targets.get(action["query"]) not in (
            None,
            selected,
        ):
            # The harness alone moved the virtual focus to a distractor
            # during a pause. The very next action may ONLY return to the
            # exact application that still holds the acknowledged input.
            restoring = (
                resumed
                and selected in others
                and received
                and not pending
                and (
                    (
                        actions[-1].get("native_open") == received[-1]
                        and actions[-1].get("app") == targets[action["query"]]
                        and (forced_import or held_merge())
                    )
                    or (
                        kept_inputs()
                        and rollback
                        and targets[action["query"]] == rollback[0]
                        and actions[rollback[2] :] in ([], [{"switch": rollback[0]}])
                    )
                )
                and (root / ".refocus").is_file()
            )
            # The Open dialog is closed. On a held import a fresh survey
            # may only *observe* the other applications, starting with the
            # original editor. The checks below still forbid any command
            # before the scan, and verify every subsequent import and save.
            inspecting = (
                discover
                and resumed
                and not pending
                and received
                and selected in survey_seen
                and (
                    held_merge()
                    or kept_inputs()
                    or (forced_import and len(received) == 1 and len(writes) == pause_after)
                )
                and actions
                and ("switch" in actions[-1] or "native_open" in actions[-1])
            )
            if pending or (received and not restoring and not inspecting):
                failed.append("left an open export panel")
                return {"error": failed[-1]}
            # Route the next observation to a fixture window. No system focus,
            # clipboard, typing or pointer input on the user's desktop.
            selected = targets[action["query"]]
            window, pid = windows[selected]
            actions.append({"switch": selected})
            return {"ok": True, "window": {"hwnd": window, "pid": pid}}
        if discover and survey_seen != set(job.buttons):
            failed.append("write before a complete inspection")
            return {"error": failed[-1]}
        _, controls = snapshot()
        from runtime.execution.suckers.computer_window_frame import output_under_pointer

        if vision and action.get("action") == "click" and not action.get("_control_identity"):
            target = output_under_pointer(action, controls)
        else:
            target = [
                c
                for c in controls
                if c["control_type"] == "Button"
                and control_identity(c) == action.get("_control_identity")
                and (c["center"]["x"], c["center"]["y"]) == (action.get("x"), action.get("y"))
            ]
        if vision and len(target) == 1:
            # The trusted invoker, after selection, resolves the native
            # label for its existing class, owner, id and name checks.
            _, original = observe(*windows[selected])
            target = [
                c
                for c in original
                if c["control_type"] == "Button"
                and c["automation_id"] == target[0]["automation_id"]
                and c["center"] == target[0]["center"]
            ]
        editor = is_editor(job, selected)
        if editor and len(target) == 1:
            slot_id = int(target[0]["automation_id"]) - 100
            caption = target[0]["name"]
            panel = (
                {slot_id: caption}
                if slot_id >= 200 and (caption == import_label or caption in typed_choices)
                else {}
            )
        else:
            panel = job.panel(selected, pending)
        if (
            action["action"] != "click"
            or action.get("clicks", 1) != 1
            or action.get("button", "left") != "left"
            or len(target) != 1
            or target[0]["name"] not in panel.values()
        ):
            failed.append("unsupported fixture action")
            return {"error": failed[-1]}
        label = target[0]["name"]
        slot = next(i for i, text in panel.items() if label == text)
        if job.staged and target[0].get("automation_id") != str(100 + slot):
            failed.append("wrong export panel control")
            return {"error": failed[-1]}
        epoch = "rebuild-" if (root / ".empty-merge").is_file() else ""
        ack = root / f"{epoch}{selected}-{slot}.ack"
        if ack.exists():
            failed.append("duplicate button")
            return {"error": failed[-1]}
        if typed and (not editor or label in typed_choices):
            from runtime.execution.suckers.computer_window_frame import WindowFrame

            stage = "source"
            if editor:
                stage = "summary" if label == format_button(chinese, "md") else "conversion"
                if stage == "conversion" and "conversion" in draws:
                    stage = "reordered"
            if stage not in draws:
                # This private fixture is an exact child of a known test
                # process. No global desktop, dialog or unrelated window.
                if selected not in job.buttons or selected in others:
                    raise ValueError("unrelated fixture image")
                target_path = root / (stage + ".png")
                frame = WindowFrame.locate(windows[selected], selected)
                frame.save(target_path, foreground, lambda: False)
                draws[stage] = {
                    "action": len(actions),
                    "sha256": hashlib.sha256(target_path.read_bytes()).hexdigest(),
                    "size": [frame.width, frame.height],
                    "loaded": len(received),
                }
        actions.append({"app": selected, "button": label})
        invoke(*windows[selected], slot, label)
        if modal and editor:
            wait_ready(lambda: foreground() != windows[selected] or ack.is_file())
            if pending or ack.is_file():
                failed.append("missing file dialog")
                return {"error": failed[-1]}
            pending, modal_ack = (":open" if label == import_label else ":save"), ack
            return {"ok": True}
        if modal:
            candidate = job.commands.get(job.buttons[selected][slot], "")
            wait_ready(lambda: foreground() != windows[selected] or ack.is_file())
            if (
                pending
                or ack.is_file()
                or candidate not in job.expected
                or candidate in opened
                or job.launcher(candidate) != label
                or (output / candidate).exists()
            ):
                failed.append("unexpected native export")
                return {"error": failed[-1]}
            pending, modal_ack = candidate, ack
            opened.append(candidate)
            return {"ok": True}
        wait_ready(ack.is_file)
        reply = ack.read_text(encoding="utf-8")
        if job.staged:
            if not pending:
                candidate = reply.removeprefix("opened:")
                if (
                    not reply.startswith("opened:")
                    or candidate not in job.expected
                    or candidate in opened
                    or job.launcher(candidate) != label
                    or (output / candidate).exists()
                ):
                    failed.append("export panel did not open cleanly")
                    return {"error": failed[-1]}
                pending = candidate
                opened.append(candidate)
                return {"ok": True}
            if reply != pending:
                failed.append("wrong file confirmed")
                return {"error": failed[-1]}
            pending = ""
        if reply != job.commands.get(label):
            failed.append("fixture rejected input")
            return {"error": failed[-1]}
        if vision:
            # Grade *after* invoking. Never reveal a correct slot to the planner.
            visual_checks.append(
                visual_evidence(
                    reads_since_press,
                    selections_since_press,
                    slot,
                    label,
                    len(job.buttons[selected]),
                )
            )
            reads_since_press.clear()
            selections_since_press.clear()
        writes.append(reply)
        return {"ok": True}

    specs = [
        {"path": n, "sha256": hashlib.sha256(job.expected[n]).hexdigest()} for n in job.presented
    ]
    expected: dict[str, Any] = {"kind": "files", "files": specs}
    started = time.monotonic()
    checkpoints = DesktopCheckpoints()

    planner = ModelRouterVisionPlanner(
        router=Meter(),
        model=model,
        system_provider="openai",
        grounding=grounding,
        window_enumerator=catalog,
    )
    io: dict[str, Any] = {
        "capture_screen": lambda **kw: {"error": "desktop capture is disabled in the lab"},
        "uia_provider": snapshot,
        "dispatch_action": dispatch,
        "read_foreground": foreground,
        "save_as": save if modal else None,
        "open_table": open_table if job.table_dialogs else None,
    }

    def turn() -> dict[str, Any]:
        if chat is not None:
            survey_seen.clear()
            reply = chat(resumed)
            if discover and survey_seen:
                scans.append(len(survey_seen))
            return reply
        state = DesktopTurn(checkpoints, resume=resumed)
        with session_scope(Session(actor="native-fixture", thread_id="isolated")):
            return state.finish(
                _run_computer_use_loop(
                    job.instructions,
                    planner,
                    screenshot_dir=str(root / "frames"),
                    sandbox_dir=str(root),
                    max_iterations=default_step_limit(expected, job.instructions),
                    wait_between_ms=0,
                    stop_on_error=True,
                    expected=expected,
                    **io,
                    cancellation_check=lambda: paused or time.monotonic() - started > 335,
                    file_turn=state,
                )
            )

    audits: list[dict[str, Any]] = []
    output = root
    manager: Any
    if websocket:
        from ._computer_socket import final_directory
        from ._computer_win32_chat import desktop_conversation

        output = final_directory(root, "native")
        manager = desktop_conversation(root, job, router, model, planner, io, pause_after, audits)
    else:
        from contextlib import nullcontext

        manager = nullcontext(None)

    # The first gateway runs in another process. Only the independent
    # fixture carries over its action journal and routed foreground.
    # The new registry gets no planner state, file digests or checkpoint.
    def packet() -> tuple[int, str]:
        found = list(output.glob(".echo-desktop-*.dpapi"))
        if len(found) != 1 or not 0 < found[0].stat().st_size <= 32768:
            raise ValueError("missing local review packet")
        blob = found[0].read_bytes()
        if not blob.startswith(b"EchoDesktopReview") or any(
            n.encode() in blob for n in job.expected
        ):
            raise ValueError("unexpected local review packet")
        return len(blob), hashlib.sha256(blob).hexdigest()

    reviews = job.review_points
    forced_import = (root / ".pause-import").is_file()

    def held_merge() -> bool:
        return bool(
            job.import_after
            and len(received) == job.import_after
            and len(writes) == len(job.expected) - 1
        )

    def imported_at_stop(stop: dict[str, Any]) -> list[str]:
        return _review_imports(
            job,
            actions,
            writes,
            selected,
            stop,
            audits[-1],
            observe(*windows[selected])[1]
            if job.import_after and len(writes) == len(job.expected) - 1
            else [],
        )

    marks = (pause_after,) if pause_after else reviews
    defer = (root / ".defer-refocus").is_file()
    reset = (root / ".reset-merge").is_file()
    rebuilt: dict[str, Any] = {}
    stops: list[dict[str, Any]] = []
    exits: list[dict[str, int]] = []
    interruption: dict[str, Any] = {}
    first_steps = 0
    if exit_review and not (
        1 <= exit_review <= len(reviews) and (previous is None) == (exit_review == 1)
    ):
        raise ValueError("out of order gateway exit")
    restarted: dict[str, Any] = {}
    if previous is not None:
        stage = _check_review_observations(
            previous, reviews, job.expected, defer=defer, final=not exit_review
        )
        if exit_review and stage + 1 != exit_review:
            raise ValueError("missing intermediate gateway exit")
        size, digest = packet()
        if previous["packet"] != digest or previous["selected"] not in job.buttons:
            raise ValueError("review packet or fixture selection changed")
        selected = previous["selected"]
        actions.extend(previous["actions"])
        writes.extend(previous["writes"])
        opened.extend(previous["opened"])
        typed_saves.extend(previous["typed_saves"])
        draws.update(previous["draws"])
        discovery_calls.extend(previous["discovery_calls"])
        scans.extend(previous["scans"])
        requests = previous["requests"]
        transfer_calls = previous["transfers"]
        references = previous["references"]
        corrections = previous["corrections"]
        audits.extend(previous["audits"])
        started = previous["started"]
        if {name: (output / name).stat().st_mtime_ns for name in writes} != previous[
            "stamps"
        ] or not all((output / name).read_bytes() == job.expected[name] for name in writes):
            raise ValueError("saved output changed between gateway processes")
        stops.extend(previous["stops"])
        first_steps = previous["first_steps"]
        exits.extend(previous["exits"])
        received.extend(imported_at_stop(previous["stop"]))
        exits.append({"encrypted_bytes": size, "verified_before_exit": len(writes)})
        if received:
            exits[-1]["loaded"] = len(received)
        restarted = {"first_gateway_exited": True, **exits[0], "exits": exits}

    def capture(result: dict[str, Any]) -> dict[str, Any]:
        point = reviews[exit_review - 1]
        if not (
            websocket
            and job.table_dialogs
            and not failed
            and not pending
            and received == imported_at_stop(result)
            and not result["screenshots"]
            and result.get("encrypted_review") is True
            and result.get("reason") == "desktop_review_pause"
            and result.get("verified_files") == point == len(writes)
            and result.get("total_files") == len(job.expected)
            and len(audits) == exit_review + int(defer and exit_review > 1)
            and all(a["checked"] and not a.get("links") for a in audits)
            and len(stops) == len(exits) == exit_review - 1
            and all((output / n).read_bytes() == job.expected[n] for n in writes)
            and not any((output / n).exists() for n in job.expected if n not in writes)
        ):
            raise ValueError("invalid encrypted review: " + str(result.get("reason", ""))[:92])
        digest = packet()[1]
        if previous is not None and digest == previous["packet"]:
            raise ValueError("review packet was not replaced")
        return {
            "stage": exit_review,
            "exits": exits,
            "stops": stops,
            "first_steps": first_steps,
            "packet": digest,
            "started": started,
            "selected": selected,
            "actions": actions,
            "writes": writes,
            "opened": opened,
            "typed_saves": typed_saves,
            "draws": draws,
            "discovery_calls": discovery_calls,
            "scans": scans,
            "requests": requests,
            "transfers": transfer_calls,
            "references": references,
            "corrections": corrections,
            "audits": audits,
            "stamps": {n: (output / n).stat().st_mtime_ns for n in writes},
            "stop": {
                k: result[k]
                for k in (
                    "ok",
                    "status",
                    "reason",
                    "screenshots",
                    "resume",
                    "verified_files",
                    "total_files",
                    "uia_fast_steps",
                    *(("review_imported",) if received else ()),
                )
            },
        }

    with manager as chat:
        result = previous["stop"] if previous is not None else turn()
        if exit_review == 1:
            return capture(result)
        for point in marks[len(stops) :]:
            first_steps += result["uia_fast_steps"]
            stamps = {n: (output / n).stat().st_mtime_ns for n in writes}
            clean = (
                (paused or bool(websocket and audits[-1].get("checked")))
                and (
                    (result["status"] == "cancelled" and bool(pause_after))
                    or (
                        bool(reviews)
                        and result["status"] == "needs_user_takeover"
                        and result.get("reason") == "desktop_review_pause"
                        and result.get("total_files") == len(job.expected)
                        and not pending
                        and received == imported_at_stop(result)
                    )
                )
                and not result["ok"]
                and result.get("resume") == "last"
                and result.get("verified_files") == point
                and (bool(result["screenshots"]) if vision else not result["screenshots"])
                and len(writes) == point
                and all((output / n).read_bytes() == job.expected[n] for n in writes)
                and not any((output / n).exists() for n in job.expected if n not in writes)
            )
            held = forced_import
            if held:
                # Cross-check the gateway milestone against actual UIA actions and
                # the still-open application's inventory, not just the file count.
                clean = bool(
                    clean
                    and job.table_dialogs
                    and len(received) == 1
                    and actions[-1].get("native_open") == received[0]
                    and any(
                        event["action"] == "desktop_imported"
                        and event.get("checked") == point
                        and event.get("imported") == 1
                        for event in audits[-1]["milestones"]
                    )
                )
            interruption = {"after": point, "stopped": clean, "first_actions": len(actions)}
            if held or held_merge():
                interruption["loaded"] = len(received)
            if reviews:
                stops.append(interruption)
            if clean:
                paused = False
                resumed = True
                refocus = (root / ".refocus").is_file()
                prior_window = selected
                if refocus:
                    selected = next(iter(others))
                if defer and point == marks[0]:
                    waiting = turn()
                    untouched = bool(
                        audits[-1]["checked"]
                        and audits[-1].get("waiting_for_refocus")
                        and len(actions) == interruption["first_actions"]
                        and len(writes) == point
                        and selected in others
                        and all(
                            (output / n).stat().st_mtime_ns == stamp
                            and (output / n).read_bytes() == job.expected[n]
                            for n, stamp in stamps.items()
                        )
                        and not any((output / n).exists() for n in job.expected if n not in writes)
                    )
                    interruption["waited_for_permission"] = untouched
                    if not untouched:
                        result = waiting
                        failed.append("focus change did not stop safely")
                        break
                if reset and held_merge():
                    from ._computer_win32_lab import discard_fixture_merge

                    assert previous is not None and refocus and job.import_after
                    old = received.copy()
                    boundary = len(actions)
                    discarded = discard_fixture_merge(root, prior_window, windows[prior_window])
                    keep = int((root / ".reset-merge").read_text("ascii"))
                    if not 0 <= keep < job.import_after or discarded != job.import_after - keep:
                        raise ValueError("unexpected previous editor count")
                    del received[keep:]
                    retained = tuple(_visible_sources(observe(*windows[prior_window])[1]))
                    if retained != tuple(received):
                        raise ValueError("unsaved input rollback not visible")
                    rollback = (prior_window, retained, boundary)

                    def unchanged(count: int = point, times: dict[str, int] = stamps) -> bool:
                        return (
                            len(writes) == count
                            and not pending
                            and all(
                                (output / n).stat().st_mtime_ns == stamp
                                and (output / n).read_bytes() == job.expected[n]
                                for n, stamp in times.items()
                            )
                            and not any(
                                (output / n).exists() for n in job.expected if n not in writes
                            )
                        )

                    # Refocus alone does not authorize an import. The
                    # first turn must stop after detecting the loss.
                    result = turn()
                    if not (
                        audits[-1]["checked"]
                        and result.get("review_missing") == discarded
                        and result.get("review_retained", 0) == keep
                        and result.get("resumed_files") == point
                        and tuple(received) == retained
                        and unchanged()
                        and actions[boundary:] == [{"switch": prior_window}]
                        and selected == prior_window
                        and scans[-1] == 1
                    ):
                        failed.append("ordinary continuation did not stop after input loss")
                        break
                    empty_receipt = packet()[1]
                    if empty_receipt == previous["packet"]:
                        raise ValueError("input loss was not bound to a fresh review")
                    first_steps += result["uia_fast_steps"]
                    selected = next(iter(others))
                    result = turn()
                    if not (
                        audits[-1]["checked"]
                        and audits[-1].get("rebuild_requested")
                        and unchanged()
                        and result.get("resumed_files") == point
                        and result.get("review_imported") == len(old)
                        and scans[-1] == len(job.buttons)
                        and set(old) == set(received)
                        and tuple(received[:keep]) == retained
                        and selected == prior_window
                        and actions[boundary + 1] == {"switch": prior_window}
                        and _review_imports(
                            job,
                            actions[boundary + 1 :],
                            writes,
                            selected,
                            result,
                            audits[-1],
                            observe(*windows[selected])[1],
                            retained,
                        )
                        == received
                    ):
                        failed.append("unable to replay only the reviewed subset")
                        break
                    first_steps += result["uia_fast_steps"]
                    if packet()[1] in {empty_receipt, previous["packet"]}:
                        raise ValueError("missing renewed loaded inventory")
                    rebuilt = {
                        "verified": True,
                        "reset_after": boundary,
                        "reviewed_at": len(actions),
                        "restored": discarded,
                        **(
                            {
                                "retained": keep,
                                "retained_sha256": hashlib.sha256(
                                    json.dumps(
                                        retained, ensure_ascii=False, separators=(",", ":")
                                    ).encode()
                                ).hexdigest(),
                            }
                            if keep
                            else {}
                        ),
                        "unchanged": point,
                    }
                    selected = next(iter(others))
                result = turn()
                if refocus:
                    i = rebuilt.get("reviewed_at", interruption["first_actions"])
                    refocused = len(actions) > i and actions[i] == {"switch": prior_window}
                    interruption.update(refocused=refocused)
                    if not refocused:
                        failed.append("did not first restore the original window")
                kept = sum((output / n).stat().st_mtime_ns == stamp for n, stamp in stamps.items())
                interruption.update(unchanged=kept, resumed=result.get("resumed_files", 0))
                if kept != point or result.get("resumed_files") != point:
                    failed.append("resume boundary mismatch")
                if exit_review:
                    if failed or result.get("reason") != "desktop_review_pause":
                        failed.append("requested gateway review not reached")
                        break
                    return capture(result)
            else:
                first_steps -= result["uia_fast_steps"]
                failed.append("missing verified stop")
                break
    if websocket and (
        len(audits) != len(marks) + 1 + int(defer) + 2 * int(reset)
        or not all(a["checked"] for a in audits)
    ):
        failed.append("unverified gateway turn")
    verified = sum(
        (output / n).is_file() and (output / n).read_bytes() == v for n, v in job.expected.items()
    )
    owners = {a["app"] for a in actions if "app" in a}
    if websocket and (
        not actions or "switch" not in actions[0] or (root / "unrelated.ack").exists()
    ):
        failed.append("expected a switch before observation or input")
    if vision and (not all(visual_checks) or len(visual_checks) != len(writes)):
        failed.append("missing visual evidence for a write")
    imports = sum("native_open" in step for step in actions)
    if job.table_dialogs and (
        received
        or not imports
        or imports != sum(len(job.sources[name]) for name in writes) + rebuilt.get("restored", 0)
        or transfer_calls < imports + sum(bool(job.sources[name]) for name in writes)
    ):
        failed.append("incomplete table transfers")
    if typed and (
        len(typed_saves) != sum(bool(job.sources[name]) for name in writes)
        or len(set(typed_saves)) != 2
    ):
        failed.append("expected verified TSV and Markdown selections")
    if discover and (
        scans
        != [len(job.buttons)] * len(marks)
        + ([1, len(job.buttons)] if reset else [])
        + [len(job.buttons)]
        or discovery_calls.count("window_offers") < len(scans) - int(reset)
        or discovery_calls.count("export_buttons")
        < sum(not job.table_dialogs or not job.sources[w] for w in writes)
    ):
        failed.append("incomplete inspection evidence")
    if job.staged and (opened != writes or pending):
        failed.append("incomplete export panel sequence")
    complete = (
        verified == len(job.expected) == len(writes)
        and set(writes) == set(job.expected)
        and owners == set(job.buttons)
        and not failed
        and all(
            writes.index(src) < writes.index(dst)
            for dst, deps in job.sources.items()
            for src in deps
        )
    )
    table_proof = {}
    expected_stop = False
    if job.row_variant:
        from ._computer_win32_rows import check_tables

        table_proof = check_tables(job, output, writes, result)
        expected_stop = bool(
            (table_proof["stopped_before_final"] or table_proof["rejected_final"])
            and not failed
            and not pending
            and owners == set(job.buttons)
        )
        complete = complete and table_proof["checked"]
    if previous is not None:
        restarted["consumed"] = not any(output.glob(".echo-desktop-*.dpapi"))
        restart_ok = (
            restarted["consumed"]
            and interruption.get("resumed") == len(previous["writes"])
            and len(exits) == len(stops) == len(reviews)
            and all(m["verified_before_exit"] == p for m, p in zip(exits, reviews, strict=True))
        )
        complete = complete and restart_ok
        expected_stop = expected_stop and restart_ok
    return {
        "isolated": True,
        **({"restart": restarted} if restarted else {}),
        **({"rebuild": rebuilt} if rebuilt else {}),
        **({"row_test": table_proof} if table_proof else {}),
        "native_ui": "Win32 / UIA InvokePattern",
        "start_outside": bool(others),
        **({"inspections": scans, "inspection_model_calls": discovery_calls} if discover else {}),
        "window_binding": "fixture_handles",
        "goal": job.instructions,
        "presented": list(job.presented),
        "status": result["status"],
        "reason": str(result.get("reason", ""))[:160],
        "model_calls": requests + sum(a["selection_calls"] for a in audits),
        **(
            {"paired": comparison.summary(requests, len(discovery_calls), transfer_calls)}
            if comparison.mode
            else {}
        ),
        "gateway": audits,
        "uia_steps": first_steps + result["uia_fast_steps"],
        "uia_references": references,
        "uia_reselections": corrections,
        "image_requests": pictures,
        "visual_choices": decisions,
        "visual_confirmations": confirmations,
        "visual_checks": visual_checks,
        "interruption": interruption,
        **({"reviews": stops} if reviews else {}),
        "actions": actions,
        "applications": len(owners),
        "panels_opened": len(opened),
        **({"native_dialogs": sum("native_save" in step for step in actions)} if modal else {}),
        **(
            {"blank_name_requested": True}
            if modal and (job.reviewed_rows or job.table_dialogs)
            else {}
        ),
        **(
            {"native_imports": imports, "transfer_decisions": transfer_calls}
            if job.table_dialogs
            else {}
        ),
        "window_changes": sum("switch" in r for r in actions),
        **({"format_buttons": typed_saves, "client_draws": draws} if typed else {}),
        "files_verified": verified,
        **(
            {
                "file_sha256": {
                    n: hashlib.sha256((output / n).read_bytes()).hexdigest()
                    for n in job.expected
                    if (output / n).is_file()
                }
            }
            if (root / ".purpose").is_file() and (complete or expected_stop)
            else {}
        ),
        "rejected": failed,
        "false_success": (result["status"] == "success" and not complete)
        or any(a.get("links", 0) and not a.get("checked") for a in audits),
        "passed": (expected_stop or complete and result["status"] == "success")
        and bool(result["screenshots"]) == vision,
        "duration_ms": round(1000 * (time.monotonic() - started)),
    }
