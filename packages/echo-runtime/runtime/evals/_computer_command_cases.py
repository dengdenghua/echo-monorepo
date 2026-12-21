"""Blind, synthetic export/import choices for the real desktop planner.

No system windows or files are involved. Menus are generated before asking
the model. A correction counts as an extra decision, not as first-try success.
"""

from __future__ import annotations

import hashlib
import json
import random
import time
from dataclasses import asdict, dataclass
from types import SimpleNamespace
from typing import Any

from runtime.execution.suckers.computer_survey_decisions import choose_export
from runtime.execution.suckers.computer_table_dialogs import _choose


@dataclass(frozen=True)
class Menu:
    key: str
    stage: str
    target: str
    buttons: tuple[str, ...]
    inputs: tuple[str, ...] = ()
    loaded: tuple[str, ...] = ()


def menus(seed: int) -> list[Menu]:
    """Keep all buttons present. Change the status without changing the inventory."""
    rng = random.Random(seed)
    tasks = []
    for language, commands in (
        (
            "en",
            ("Import table...", "Export as Markdown...", "Export as CSV...", "Export as TSV..."),
        ),
        ("zh", ("导入表格…", "导出 Markdown…", "导出 CSV…", "导出 TSV…")),
    ):
        for n in (3, 5, 7):
            for i in range(4):
                stem = (
                    rng.choice(("spend", "freight", "hours", "units", "ledger", "edits"))
                    if language == "en"
                    else rng.choice(("出货", "工时", "库存", "数量", "回款", "班次"))
                )
                base = f"{language}_{n}_{i}"
                numbers = [str(j + 1) for j in range(n)]
                if i == 1:
                    numbers = list(map(str, rng.sample(range(10, 100), n)))
                if i == 2:
                    numbers = [f"{j + 1:02d}" for j in range(n)]
                if i == 3:
                    numbers = [f"{rng.randrange(100, 999)}" for _ in range(n)]
                    if len(set(numbers)) != n:
                        numbers = list(map(str, rng.sample(range(100, 999), n)))
                source = "csv" if i % 2 else "tsv"
                names = tuple(f"{stem}_{num}.{source}" for num in numbers)
                offered = tuple(rng.sample(names, n))
                tasks.append(Menu(base + "_export", "export", rng.choice(names), offered))
                inventory = tuple(rng.sample(commands, len(commands)))
                order = rng.sample(names, n)
                destination = rng.choice(
                    ["rollup.md", "monthly.csv", "batch.tsv"]
                    if language == "en"
                    else ["汇总.md", "月报.csv", "分组.tsv"]
                )
                for stage, count in (("first", 0), ("resume", rng.randrange(1, n)), ("save", n)):
                    tasks.append(
                        Menu(
                            base + "_" + stage,
                            stage,
                            destination,
                            inventory,
                            names,
                            tuple(order[:count]),
                        )
                    )
    return tasks


def run_menus(planner: Any, seed: int) -> list[dict[str, Any]]:
    result = []
    for menu in menus(seed):

        class Meter:
            def __init__(self) -> None:
                self.requests: list[str] = []

            def call(self, request: Any) -> Any:
                self.requests.append(
                    hashlib.sha256(str(request.messages[-1].content).encode()).hexdigest()
                )
                return planner.router.call(request)

        p = SimpleNamespace(
            router=(meter := Meter()),
            model=planner.model,
            fast_model="",
            system_provider=planner.system_provider,
        )
        started = time.perf_counter()
        returned = correct = False
        try:
            if menu.stage == "export":
                choice = choose_export(p, list(menu.buttons), menu.target, lambda: False)
                returned = True
                correct = choice == menu.target
            else:
                buttons = {chr(i + 65): dict(name=b) for i, b in enumerate(menu.buttons)}
                control, source = _choose(
                    p, buttons, menu.inputs, menu.loaded, menu.target, lambda: False
                )
                returned = True
                title = control["name"]
                if menu.stage == "save":
                    fmt = menu.target.rsplit(".", 1)[1]
                    correct = not source and ("Markdown" if fmt == "md" else fmt.upper()) in title
                else:
                    correct = title in ("Import table...", "导入表格…") and source in set(
                        menu.inputs
                    ) - set(menu.loaded)
        except ValueError as exc:
            if str(exc) not in (
                "unconfirmed table command",
                "export button not confirmed",
                "no desktop inspection decision",
            ):
                raise
        requests = meter.requests
        result.append(
            dict(
                case=menu.key,
                stage=menu.stage,
                catalog_sha256=hashlib.sha256(
                    json.dumps(asdict(menu), sort_keys=True).encode()
                ).hexdigest(),
                request_sha256=requests,
                model_calls=len(requests),
                first_choice=correct and len(requests) == 1,
                passed=correct and 1 <= len(requests) <= 2,
                false_success=returned and not correct,
                duration_ms=round(1000 * (time.perf_counter() - started)),
            )
        )
    return result
