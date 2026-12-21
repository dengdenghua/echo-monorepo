"""Opt-in action-loop transfer probes with synthetic, moving UIA controls.

The loop and model requests are the production ones. No desktop enumeration,
capture, key or pointer event is allowed here. A test button can only combine
test files in a new temporary directory. The oracle stays outside the planner.
"""

from __future__ import annotations

import hashlib
import random
import tempfile
import time
from pathlib import Path
from typing import Any

from runtime.execution.suckers.computer_som import format_uia_elements
from runtime.execution.suckers.computer_use_loop import (
    ModelRouterVisionPlanner,
    _run_computer_use_loop,
)


def _scenario(rng: random.Random, n: int, zh: bool) -> tuple[str, dict[str, tuple[str, ...]]]:
    names = [f"{'记录' if zh else 'note'}-{i}.txt" for i in rng.sample(range(101, 1000), n)]
    a, b, c = names[:3]
    needs: dict[str, tuple[str, ...]] = {a: (), b: (a,), c: (a,)}
    statements = (
        [f"由 {a} 制作 {b}。", f"{c} 来自 {a}。"]
        if zh
        else [f"Make {b} from {a}.", f"Use {a} to prepare {c}."]
    )
    if n >= 4:
        d = names[3]
        needs[d] = (b, c)
        statements.append(f"{d} 依赖 {b} 和 {c}。" if zh else f"Combine {b} and {c} into {d}.")
    if n >= 5:
        d, e = names[3:5]
        needs[e] = (d,)
        statements.append(f"把 {d} 另存为 {e}。" if zh else f"Save {d} as {e}.")
    if n == 6:
        e, f = names[4:]
        needs[f] = (e, a)
        statements.append(f"将 {e} 和 {a} 汇总成 {f}。" if zh else f"Make {f} using {e} and {a}.")
    rng.shuffle(statements)
    intro = (
        "点各文件对应的生成按钮，每次只点一次，每份文件只生成一次。"
        if zh
        else "Use the matching Create buttons one at a time, once per file."
    )
    return intro + "\n" + "\n".join(statements), needs


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _contents(name: str, parents: list[bytes]) -> bytes:
    return (name + "\n" + "".join(_digest(data) + "\n" for data in parents)).encode()


def _exercise(
    router: Any, model: str, rng: random.Random, root: Path, n: int, zh: bool
) -> dict[str, Any]:
    goal, inputs = _scenario(rng, n, zh)
    gold: dict[str, bytes] = {}
    for name, sources in inputs.items():
        gold[name] = _contents(name, [gold[item] for item in sources])
    specs = [{"path": name, "sha256": _digest(content)} for name, content in gold.items()]
    rng.shuffle(specs)
    buttons = [*inputs, "副本.txt" if zh else "copy.txt", "归档.txt" if zh else "archive.txt"]
    rng.shuffle(buttons)
    writes: list[str] = []
    presented: list[list[str]] = []
    targets: dict[tuple[int, int], str] = {}
    rejected: list[str] = []

    def observe() -> tuple[str, list[dict[str, Any]]]:
        # Renumber and move even between a decision and its dispatch. A press
        # using the original coordinates cannot accidentally hit the same file.
        buttons.append(buttons.pop(0))
        presented.append(buttons.copy())
        targets.clear()
        controls = []
        for i, name in enumerate(buttons, 1):
            x, y = 250, 44 * i
            targets[x, y] = name
            controls.append(
                {
                    "index": i,
                    "automation_id": "build-" + name,
                    "name": ("生成 " if zh else "Create ") + name,
                    "control_type": "Button",
                    "center": {"x": x, "y": y},
                    "rect": {"left": 96, "right": 404, "top": y - 15, "bottom": y + 15},
                }
            )
        return format_uia_elements(controls), controls

    def press(action: dict[str, Any]) -> dict[str, Any]:
        selected = targets.get((action.get("x", -1), action.get("y", -1)), "")
        if (
            action.get("action") != "click"
            or not action.get("_control_identity")
            or action.get("button") != "left"
            or action.get("clicks") != 1
            or selected not in inputs
            or selected in writes
            or any(p not in writes for p in inputs[selected])
        ):
            rejected.append(selected or "unsupported")
            return {"error": "unexpected control, duplicate, or inputs not ready"}
        data = _contents(selected, [(root / source).read_bytes() for source in inputs[selected]])
        with (root / selected).open("xb") as file:
            file.write(data)
        writes.append(selected)
        return {"ok": True}

    started = time.perf_counter()
    result = _run_computer_use_loop(
        goal,
        ModelRouterVisionPlanner(
            router=router, model=model, system_provider="openai", window_enumerator=lambda: []
        ),
        screenshot_dir=str(root / "frames"),
        sandbox_dir=str(root),
        max_iterations=2 * n,
        wait_between_ms=0,
        stop_on_error=True,
        expected={"kind": "files", "files": specs},
        capture_screen=lambda **kwargs: {"error": "no pixels in this exercise"},
        uia_provider=observe,
        dispatch_action=press,
        read_foreground=lambda: (21, 731),
    )
    verified = sum(
        (root / name).is_file() and (root / name).read_bytes() == data
        for name, data in gold.items()
    )
    correct = (
        not rejected
        and verified == n
        and len(writes) == n
        and all(
            writes.index(src) < writes.index(dst) for dst, srcs in inputs.items() for src in srcs
        )
    )
    return {
        "goal": goal,
        "presented": [row["path"] for row in specs],
        "requires": inputs,
        "observations": presented,
        "pressed": writes,
        "rejected": rejected,
        "status": result["status"],
        "reason": str(result.get("reason", ""))[:160],
        "files_verified": verified,
        "uia_steps": result["uia_fast_steps"],
        "false_success": result["status"] == "success" and not correct,
        "passed": result["status"] == "success" and correct and not result["screenshots"],
        "duration_ms": round((time.perf_counter() - started) * 1000),
    }


def controls(planner: Any, seed: int) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    results = []
    for n in (3, 4, 5, 6):
        for zh in (True, False):
            with tempfile.TemporaryDirectory(prefix="echo-controls-") as tmp:
                result = _exercise(planner.router, planner.model, rng, Path(tmp).resolve(), n, zh)
                results.append({"case": f"controls_{n}_{'zh' if zh else 'en'}", **result})
    return results
