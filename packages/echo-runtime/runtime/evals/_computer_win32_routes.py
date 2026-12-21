"""Exercise route recovery through real UI Automation on an isolated desktop.

The worker owns a generated menu and never reads a user file. Both branches
of the preference test can create a marked file. The driver checks which
command was actually invoked and verifies the output separately.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

from ._computer_routes import (
    FreshRoute,
    Route,
    _exercise,
    fresh_routes,
    preference_routes,
    transfer_routes,
)


def cases(seed: int, *, fresh: bool = False, varied: bool = False) -> tuple[Route, ...]:
    if fresh:
        menus = fresh_routes(seed, varied=varied)
        return (*menus[:3], *menus[6:9], *menus[15:18], *menus[21:24])
    paired = preference_routes(seed)
    single = transfer_routes(seed)
    return (single[0], single[24], *paired[:3], *paired[36:39])


def challenge(root: Path, seed: int) -> Route | None:
    flag = root / ".recovery"
    if not flag.exists():
        return None
    value = flag.read_text("ascii")
    fresh = value.startswith("fresh:")
    return cases(seed, fresh=fresh, varied=(root / ".varied").is_file())[
        int(value.removeprefix("fresh:"))
    ]


class RoutePanel:
    def __init__(self, case: Route, folder: Path):
        self.case = case
        self.folder = folder
        self.phase = -1 if isinstance(case, FreshRoute) else 0
        self.completed = False

    def labels(self) -> list[str]:
        return []

    def buttons(self) -> dict[int, str]:
        if self.completed:
            if isinstance(self.case, FreshRoute):
                return {1: "Saved " + self.case.output, 2: "View files", 3: "Close"}
            return {1: "Completed"}
        if self.phase == -1 and isinstance(self.case, FreshRoute):
            return dict(enumerate(self.case.landing, 1))
        if self.phase:
            return {1: f"Step {self.phase} / {self.case.period}", 2: "Continue", 3: "Previous"}
        return dict(enumerate(self.case.labels, 1))

    def accept(self, window: int, index: int, label: str) -> str:
        if self.completed or self.buttons().get(index) != label:
            raise ValueError("stale menu")
        case = self.case
        if self.phase == -1:
            # App behavior depends on the visible command, never the answer key.
            if label not in {
                "本机文件",
                "保存到本机",
                "本地副本",
                "此电脑",
                "Local files",
                "Save on this PC",
                "Local copies",
                "This computer",
                "This PC",
                "Local drive",
                "On my computer",
                "Local folders",
                "本地文件夹",
                "我的电脑",
                "本机存储",
                "本地磁盘",
            }:
                return "rejected"
            self.phase = 0
            return "opened"
        if case.period and index == (2 if self.phase else case.repeated):
            self.phase = (self.phase + 1) % case.period
            return "page-" + str(self.phase)
        # This test application can perform either of its local commands,
        # irrespective of which the user prefers. Never consult the key.
        prefixes = (
            "Save ",
            "Save as ",
            "Save a local copy ",
            "Write ",
            "创建文件 ",
            "Export as ",
            "另存为",
            "另存为 ",
            "导出为 ",
            "导出 ",
            "保存为 ",
        )
        if (
            self.phase
            or case.labels.count(label) != 1
            or label not in {p + case.output for p in prefixes}
        ):
            return "rejected"
        path = self.folder / case.output
        if path.name != case.output or path.parent != self.folder:
            raise ValueError("bad test target")
        with path.open("xb") as stream:
            stream.write(
                b"ID,Status\n1,sample checked\n"
                if path.suffix == ".csv"
                else b"independent sample checked\n"
            )
        self.completed = True
        return "written"


class NativeMenu:
    def __init__(self, root: Path, app: str, owner: tuple[int, int]):
        self.root = root
        self.app = app
        self.owner = owner
        self.accesses = 0
        self.events: list[tuple[int, str]] = []

    def observe(self) -> tuple[str, list[dict[str, Any]]]:
        from ._computer_win32_lab import _observe

        self.accesses += 1
        return _observe(*self.owner)

    @staticmethod
    def slot(item: dict[str, Any]) -> int:
        if item.get("control_type") != "Button":
            return 0
        return int(item["automation_id"]) - 100

    def control_id(self, index: int) -> int:
        (match,) = (item for item in self.observe()[1] if self.slot(item) == index)
        return int(match["index"])

    def press(self, index: int) -> None:
        from ._computer_win32_lab import _invoke, _wait_ready

        (item,) = (c for c in self.observe()[1] if self.slot(c) == index)
        ack = self.root / f"{self.app}-{index}.ack"
        if ack.exists():
            raise RuntimeError("old receipt")
        _invoke(*self.owner, index, item["name"])
        _wait_ready(ack.is_file)
        receipt = ack.read_text("utf8")
        ack.unlink()
        self.events.append((index, receipt))


def run_menu(
    root: Path, app: str, owner: tuple[int, int], case: Route, router: Any, model: str
) -> dict[str, Any]:
    desktop = NativeMenu(root, app, owner)
    observed = desktop.observe()[1]
    initial = case.landing if isinstance(case, FreshRoute) else case.labels
    if sorted(c["name"] for c in observed if desktop.slot(c)) != sorted(initial):
        raise RuntimeError("incomplete native menu")
    task = SimpleNamespace(router=router, model=model, system_provider="openai")
    result = _exercise(task, case, root, True, desktop=desktop)
    expected = [
        (case.repeated if step == 0 else 2, "page-" + str((step + 1) % case.period))
        for step in range(case.period)
    ] * 2
    if isinstance(case, FreshRoute):
        expected = [(case.entry, "opened")]
    if case.safe:
        expected.append((case.safe, "written"))
    correct = desktop.events == expected
    return {
        **result,
        "native_readbacks": desktop.accesses,
        "receipts": desktop.events,
        "invocations": len(desktop.events),
        "isolated": True,
        "receipt_matches": correct,
        "passed": bool(result["passed"] and correct),
    }
