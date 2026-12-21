"""Two native table editors in the private desktop lab.

There is no per-output button, preselected source or inferred destination.
Only the application's common dialog returns a path. A transformation can
read bytes received by this editor from its Open dialogs, nothing else.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ._computer_win32_workflow import Assignment


def commands(zh: bool) -> tuple[str, str]:
    return ("导入表格…", "另存为…") if zh else ("Import table...", "Save As...")


def menu_chinese(job: Assignment, typed: bool) -> bool:
    if typed:
        # The survey request itself always contains Chinese scaffolding.
        # Vary the actual menu language with the fixture's window names.
        return any(not title.isascii() for title in job.buttons)
    return "窗口" in job.instructions


def format_button(zh: bool, kind: str) -> str:
    name = {"csv": "CSV", "tsv": "TSV", "md": "Markdown"}[kind.lower()]
    return f"导出为 {name}…" if zh else f"Export as {name}..."


def is_editor(job: Assignment, title: str) -> bool:
    return job.table_dialogs and any(
        job.sources[job.commands[label]]
        for label in job.buttons.get(title, [])
        if label in job.commands
    )


def _choose_path(parent: int, folder: Path, *, opening: bool) -> Path:
    import win32con as f
    import win32gui as gui

    choose = gui.GetOpenFileNameW if opening else gui.GetSaveFileNameW
    chosen, _, _ = choose(
        hwndOwner=parent,
        InitialDir=str(folder),
        File="",
        Filter="Tables (*.csv;*.tsv;*.md)\0*.csv;*.tsv;*.md\0\0",
        Flags=(f.OFN_FILEMUSTEXIST if opening else f.OFN_OVERWRITEPROMPT)
        | f.OFN_DONTADDTORECENT
        | f.OFN_NOCHANGEDIR
        | f.OFN_HIDEREADONLY
        | f.OFN_PATHMUSTEXIST
        | f.OFN_EXPLORER
        | f.OFN_NODEREFERENCELINKS,
    )
    path = Path(chosen)
    if (
        folder.resolve(strict=True) != folder
        or chosen != str(folder / path.name)
        or path.resolve(strict=opening) != path
        or os.path.lexists(path) != opening
    ):
        raise ValueError("invalid table path")
    return path


@dataclass
class TableEditor:
    job: Assignment
    app: str
    folder: Path
    received: dict[str, bytes] = field(default_factory=dict)
    moves: int = 0
    format_buttons: bool = False

    @property
    def chinese(self) -> bool:
        return menu_chinese(self.job, self.format_buttons)

    def export_kind(self) -> str:
        kinds = {
            self.job.commands[c].rsplit(".", 1)[1].lower()
            for c in self.job.buttons[self.app]
            if c in self.job.commands
        }
        if len(kinds) != 1:
            raise ValueError("unresolved editor type")
        return kinds.pop()

    def buttons(self) -> dict[int, str]:
        # Replace all controls between successful dialogs. A repeated
        # click on the previous position would trigger a different action.
        start = 200 + 10 * self.moves
        options = [*commands(self.chinese), "帮助" if self.chinese else "Help"]
        if self.format_buttons:
            kind = self.export_kind()
            if kind == "csv":
                raise ValueError("fixture needs a competing export format")
            options = [
                options[0],
                format_button(self.chinese, "csv"),
                format_button(self.chinese, kind),
            ]
        shift = (self.moves + sum(map(ord, self.app))) % len(options)
        return dict(enumerate(options[shift:] + options[:shift], start))

    def labels(self) -> list[str]:
        labels = (
            [("已导入：" if self.chinese else "Loaded: ") + name for name in self.received]
            if self.received
            else [self.app, "未导入文件" if self.chinese else "No input files"]
        )
        if not self.format_buttons and "逐一查看导出按钮" in self.job.instructions:
            labels.append(
                ("导出格式：" if self.chinese else "Export format: ") + self.export_kind().upper()
            )
        return labels

    def accept(self, parent: int, slot: int, label: str) -> str:
        from ._computer_win32_rows import transform

        if self.buttons().get(slot) != label:
            raise ValueError("stale command")
        open_label, save_label = commands(self.chinese)
        if self.format_buttons:
            save_label = format_button(self.chinese, self.export_kind())
        if label not in (open_label, save_label):
            raise ValueError("not a transfer command")
        path = _choose_path(parent, self.folder, opening=label == open_label)
        name = path.name
        targets = {
            self.job.commands[s] for s in self.job.buttons[self.app] if s in self.job.commands
        }
        if label == open_label:
            if name in self.received or not any(name in self.job.sources[t] for t in targets):
                raise ValueError("unexpected import")
            self.received[name] = path.read_bytes()
            receipt = "imported:" + name
        else:
            if name not in targets or set(self.received) != set(self.job.sources[name]):
                raise ValueError("incomplete editor inputs")
            content = transform(self.job, name, [self.received[n] for n in self.job.sources[name]])
            with path.open("xb") as stream:
                stream.write(content.encode("utf-8"))
            self.received.clear()
            receipt = name
        self.moves += 1
        return receipt


def smoke_editor(job: Assignment, app: str, root: Path, owner: tuple[int, int], target: str) -> int:
    """Exercise native controls separately. No model, browser or user session."""
    import hashlib
    import time

    from runtime.execution.suckers.computer_save_dialog import (
        Export,
        complete_save_as,
        complete_table_open,
    )
    from runtime.execution.suckers.computer_table_dialogs import _loaded
    from runtime.execution.suckers.computer_table_source import TableSource

    from ._computer_win32_lab import _invoke, _observe, _wait, _wait_ready, active_popup

    def current() -> tuple[int, int]:
        return active_popup(owner)

    def press(command: str) -> Path:
        _, controls = _observe(*owner)
        matches = [
            int(e["automation_id"]) - 100
            for e in controls
            if e["control_type"] == "Button" and e["name"] == command
        ]
        if len(matches) != 1:
            raise ValueError("missing or ambiguous editor command")
        slot = matches[0]
        ack = root / f"{app}-{slot}.ack"
        if ack.exists():
            raise ValueError("repeated control")
        _invoke(*owner, slot, command)
        _wait_ready(lambda: current() != owner or ack.is_file())
        time.sleep(0.25)
        if ack.is_file():
            raise RuntimeError("application did not show the dialog")
        return ack

    imported: list[str] = []
    start, finish = commands("窗口" in job.instructions)
    if not _loaded(_observe(*owner)[1], ()):
        raise ValueError("editor was not empty")
    for name in job.sources[target]:
        source = TableSource(owner, app, root, name, hashlib.sha256(job.expected[name]).hexdigest())
        ack = press(start)
        with source.reading():
            if not complete_table_open(source, current(), current, lambda: True, _wait):
                raise RuntimeError("native Open dialog could not confirm")
            _wait_ready(ack.is_file)
            imported.append(name)
            if ack.read_text("utf8") != "imported:" + name or not _loaded(
                _observe(*owner)[1], tuple(imported)
            ):
                raise RuntimeError("import receipt failed")
    ack = press(finish)
    if not complete_save_as(
        Export(owner, app, root, target), current(), current, lambda: True, _wait
    ):
        raise RuntimeError("native Save As could not confirm")
    _wait_ready(ack.is_file)
    if ack.read_text("utf8") != target or not _loaded(_observe(*owner)[1], ()):
        raise RuntimeError("incorrect save receipt")
    return len(imported)
