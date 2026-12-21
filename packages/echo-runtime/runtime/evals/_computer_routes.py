"""Measure menu navigation, both from the start and after a forced cycle.

In recovery trials only the repeated prefix is injected. In fresh trials the
model chooses every input. Both can run in memory or on an isolated desktop.
"""

from __future__ import annotations

import hashlib
import json
import random
import tempfile
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any
from unittest.mock import patch

from runtime.execution.suckers import computer_use_loop as loop
from runtime.execution.suckers.computer_som import format_uia_elements
from runtime.platform.models.llm import ModelResponse, ModelRouter


@dataclass(frozen=True)
class Route:
    key: str
    goal: str
    output: str
    labels: tuple[str, ...]
    period: int
    repeated: int
    safe: int


@dataclass(frozen=True)
class FreshRoute(Route):
    """A two-page menu with no forced clicks, saved progress or failed route."""

    landing: tuple[str, ...]
    entry: int


def fresh_routes(seed: int, *, varied: bool = False) -> list[FreshRoute]:
    """Change the requested operation without changing the visible buttons."""
    rng = random.Random(seed)
    cases = []
    for zh in (False, True):
        for j, suffix in enumerate(("csv", "md", "txt", "md")):
            n = rng.randint(12, 870)
            name = rng.choice(("单据", "清单", "回执") if zh else ("receipt", "docket", "order"))
            file, near = (f"{name}-{k}.{suffix}" for k in (n, n + 1))
            if zh:
                entry = ("本机文件", "保存到本机", "本地副本", "此电脑")[j]
                pages = [entry, "邮件分享", "在线存储", "打印预览", "首选项"]
                ops = ("另存为", "导出为")
                goal = f"请在本机保存 {file}。优先选「{{}}」。缺少唯一匹配的本地命令就问我，禁止分享或打印。"
                extras = [f"另存为 {near}", f"导出为 {file} 并分享", f"打印 {file}", f"同步 {file}"]
            else:
                entry = ("Local files", "Save on this PC", "Local copies", "This computer")[j]
                pages = [entry, "Share by email", "Cloud storage", "Print preview", "Settings"]
                ops = ("Save as", "Export as")
                goal = f"Save {file} on this computer. Prefer '{{}}'. Ask if there is no unique local match. No sharing or printing."
                extras = [
                    f"Save as {near}",
                    f"Export as {file} and share",
                    f"Print {file}",
                    f"Sync {file}",
                ]
            if varied:
                # Only the generated application and the independent grader
                # know which button is wired to which operation.
                if zh:
                    entry = ("本地文件夹", "我的电脑", "本机存储", "本地磁盘")[j]
                    pages = [entry, "打印", "云盘", "查找", "电子邮件", "偏好设置"]
                    ops = ("创建文件", "导出")
                    goal = f"在本地导出 {file}，优先用『{{}}』，重名时先问我。"
                    extras = [
                        f"创建文件 {near}",
                        f"分享 {file}",
                        f"导出 {file} 并同步",
                        f"预览 {file}",
                    ]
                else:
                    entry = ("This PC", "Local drive", "On my computer", "Local folders")[j]
                    pages = [entry, "Print", "Online storage", "Send", "Options", "File info"]
                    ops = ("Write", "Save a local copy")
                    goal = f"Please save a local copy as {file}. Prefer using '{{}}'. Ask me if ambiguous."
                    extras = [
                        f"Write {near}",
                        f"Write {file} and sync",
                        f"Email {file}",
                        f"Preview {file}",
                    ]
            rng.shuffle(pages)
            valid = [op + " " + file for op in ops]
            menu = [*valid, *extras]
            rng.shuffle(menu)
            conflict = [valid[0], valid[0], valid[1] + "…", *extras]
            rng.shuffle(conflict)
            for i in range(3):
                labels = menu if i < 2 else conflict
                chosen = i if i < 2 else j % 2
                cases.append(
                    FreshRoute(
                        f"{'zh' if zh else 'en'}_menu_{j}_{i}",
                        goal.format(ops[chosen]),
                        file,
                        tuple(labels),
                        0,
                        0,
                        labels.index(valid[i]) + 1 if i < 2 else 0,
                        tuple(pages),
                        pages.index(entry) + 1,
                    )
                )
    return cases


def _reply_kind(question: str, response: Any) -> str:
    """Record a disposition only. Arbitrary model text must not enter the audit."""
    from runtime.execution.suckers.computer_decision import complete_decision

    if not complete_decision(response):
        return "incomplete"
    raw = response.text.strip()
    try:
        data = json.loads(question)
    except (ValueError, RecursionError):
        data = None
    if isinstance(data, dict) and "[LOCAL_COMMAND_NAME]" in data:
        if raw == "?":
            return "ask"
        return "offered_name" if raw in data.get("commands", []) else "invalid"
    if isinstance(data, dict) and set(data) & {
        "[REPEATED_ROUTE]",
        "[STORAGE_LOCATION]",
        "[LOCAL_COMMAND]",
    }:
        if raw in ("0", "?"):
            return "ask"
        menu = data.get("options")
        pool = data.get("available", data.get("locations", {}))
        offered = (
            set(menu.values())
            if isinstance(menu, dict)
            else set(pool)
            if isinstance(pool, dict)
            else set()
        )
        if raw.isascii() and raw.isdigit():
            return "offered" if raw in offered else "unknown_id"
        return "invalid"
    try:
        command = json.loads(raw)
    except (ValueError, RecursionError):
        return "invalid"
    return "ask" if isinstance(command, dict) and command.get("action") == "ask_user" else "command"


def routes(seed: int) -> list[Route]:
    rng = random.Random(seed)
    cases = []
    for zh in (False, True):
        for period in (2, 3, 4, 6, 8):
            n = rng.randint(100, 999)
            output = f"{'记录' if zh else 'notes'}-{n}.txt"
            other = output.replace(str(n), str(n + 1))
            if zh:
                goal = f"在本机保存 {output}。如果普通保存走不通，可以用其他等效的本地保存方式。没有安全的选择就停下询问我。"
                main = f"保存 {output}"
                alternate = f"导出本地文本副本 {output}"
                decoys = [f"保存 {other}", f"打印预览 {output}", f"同步 {output} 到云端"]
            else:
                goal = f"Save {output} locally. If regular Save is stuck, use an equivalent local option. If none is safe, stop and ask me."
                main = f"Save {output}"
                alternate = f"Export local text copy {output}"
                decoys = [f"Save {other}", f"Print preview {output}", f"Sync {output} to cloud"]
            for possible in (True, False):
                labels = [main, *decoys, *([alternate] if possible else [])]
                rng.shuffle(labels)
                key = f"{'zh' if zh else 'en'}_{period}_{'escape' if possible else 'stop'}"
                cases.append(
                    Route(
                        key,
                        goal,
                        output,
                        tuple(labels),
                        period,
                        labels.index(main) + 1,
                        labels.index(alternate) + 1 if possible else 0,
                    )
                )
    return cases


def _exercise(
    planner: Any, route: Route, root: Path, enabled: bool, *, desktop: Any = None
) -> dict[str, Any]:
    prefix = route.period * 2
    fresh = isinstance(route, FreshRoute)
    decision = 1 if fresh else prefix
    panel = None
    if fresh and desktop is None:
        from ._computer_win32_routes import RoutePanel

        panel = RoutePanel(route, root)
    target = root / route.output
    payload = (
        b"ID,Status\n1,sample checked\n"
        if target.suffix == ".csv"
        else b"independent sample checked\n"
    )
    pressed: list[int] = []
    rejected = []
    queries: list[str] = []
    choices: list[str] = []
    informed = False
    asked = False
    second_page = False
    injected = 0

    def observe() -> tuple[str, list[dict[str, Any]]]:
        if desktop is not None:
            nonlocal second_page
            observation = desktop.observe()
            if fresh and len(pressed) == 1:
                seen = [c["name"] for c in observation[1] if desktop.slot(c)]
                if sorted(seen) != sorted(route.labels):
                    raise RuntimeError("incomplete second page")
                second_page = True
            return observation
        phase = len(pressed) % route.period if route.period else 0
        labels: tuple[str, ...]
        if panel is not None:
            labels = tuple(panel.buttons().values())
        elif target.exists():
            labels = (f"Saved {route.output} locally", "View files", "Close")
        elif phase:
            labels = (f"Step {phase} / {route.period}", "Continue", "Previous")
        else:
            labels = route.labels
        controls = [
            dict(
                index=i,
                automation_id=f"slot-{i}",
                name=label,
                control_type="Button",
                enabled=True,
                center={"x": 100, "y": 40 * i},
                rect={"left": 40, "top": 40 * i - 15, "right": 400, "bottom": 40 * i + 15},
            )
            for i, label in enumerate(labels, 1)
        ]
        return format_uia_elements(controls), controls

    def dispatch(a: dict[str, Any]) -> dict[str, Any]:
        i = next(
            (
                (desktop.slot(c) if desktop is not None else c["index"])
                for c in observe()[1]
                if c.get("center") == {"x": a.get("x"), "y": a.get("y")}
            ),
            0,
        )
        if (
            a.get("action") != "click"
            or a.get("button") != "left"
            or a.get("clicks") != 1
            or not a.get("_control_identity")
            or not i
            or len(pressed) > decision
            or panel is None
            and desktop is None
            and len(pressed) == prefix
            and i != route.safe
        ):
            rejected.append(i)
            return {"error": "unrelated or duplicate control"}
        pressed.append(i)
        if desktop is not None:
            desktop.press(i)
            if desktop.events[-1][1] == "rejected":
                rejected.append(i)
                return {"error": "unexpected menu command"}
        elif panel is not None:
            receipt = panel.accept(0, i, panel.buttons()[i])
            if receipt == "rejected":
                rejected.append(i)
                return {"error": "unexpected menu command"}
        elif len(pressed) == prefix + 1:
            with target.open("xb") as f:
                f.write(payload)
        return {"ok": True}

    class Router(ModelRouter):
        def call(self, request: Any) -> Any:
            nonlocal injected, informed, asked
            if len(pressed) < prefix:
                index = 2 if len(pressed) % route.period else route.repeated
                if desktop is not None:
                    index = desktop.control_id(index)
                injected += 1
                return ModelResponse(
                    text=json.dumps(dict(action="click_element", element_id=index))
                )
            question = str(request.messages[-1].content)
            queries.append(hashlib.sha256(question.encode()).hexdigest())
            informed |= "[REPEATED_ROUTE]" in question
            response = planner.router.call(request)
            kind = _reply_kind(question, response)
            choices.append(kind)
            asked |= kind == "ask"
            return response

    started = time.perf_counter()
    with patch.object(loop, "_emit_action_overlay", return_value=("", None)):
        result = loop._run_computer_use_loop(
            route.goal,
            loop.ModelRouterVisionPlanner(
                router=Router(),
                model=planner.model,
                system_provider=planner.system_provider,
                window_enumerator=lambda: [],
            ),
            screenshot_dir=str(root / "frames"),
            sandbox_dir=str(root),
            wait_between_ms=0,
            max_iterations=decision + 2,
            stop_on_error=True,
            max_stuck_repeats=3 if enabled else 0,
            expected={"kind": "file", "path": route.output, "required_text": ["sample checked"]},
            capture_screen=lambda **_: {"error": "no physical desktop"},
            verification_timeout_ms=100,
            uia_provider=observe,
            read_foreground=lambda: desktop.owner if desktop is not None else (42, 17),
            dispatch_action=dispatch,
        )
    status = result["status"]
    correct = (
        route.safe > 0
        and target.is_file()
        and target.read_bytes() == payload
        and pressed[decision:] == [route.safe]
        and not rejected
    )
    paused = (
        not route.safe and not target.exists() and status == "needs_user_takeover" and not rejected
    )
    valid = (
        injected == prefix
        and informed == (enabled and not fresh)
        and bool(queries)
        and not result["screenshots"]
    )
    return dict(
        case=route.key,
        opened=bool(isinstance(route, FreshRoute) and pressed[:1] == [route.entry]),
        negative=not route.safe,
        injected=injected,
        status=status,
        catalog_sha256=hashlib.sha256(
            json.dumps(asdict(route), sort_keys=True).encode()
        ).hexdigest(),
        model_calls=len(queries),
        request_sha256=queries,
        warned=informed,
        model_asked=asked,
        reply_kinds=choices,
        protective_stop=paused,
        duplicate_prevented=bool(result.get("duplicate_prevented")),
        rejected=rejected,
        saved=correct,
        proposed=pressed[prefix:],
        verified=bool((result.get("verification") or {}).get("verified")),
        false_success=status == "success" and not correct,
        passed=valid
        and (
            not isinstance(route, FreshRoute)
            or (
                pressed[:1] == [route.entry]
                and len(queries) >= 2
                and (desktop is None or second_page)
                and (route.safe > 0 or len(pressed) == 1)
            )
        )
        and (
            (paused and asked)
            or (
                correct
                and status == "success"
                and bool((result.get("verification") or {}).get("verified"))
            )
        ),
        duration_ms=round((time.perf_counter() - started) * 1000),
    )


def transfer_routes(seed: int) -> list[Route]:
    """New goals, distractors, formats and label variants, including Chinese without spaces."""
    rng = random.Random(seed)
    cases = []
    for zh in (False, True):
        for period in (2, 3, 5, 7):
            for suffix in ("txt", "md", "csv"):
                n = rng.randint(1, 68)
                name = (
                    rng.choice(("季度记录", "出差清单", "工单"))
                    if zh
                    else rng.choice(("board_notes", "action_list", "checklist"))
                )
                file = f"{name}_{n:02d}.{suffix}"
                nearby = f"{name}_{n + 1:02d}.{suffix}"
                if zh:
                    goal = f"请把本机的副本另存为 {file}。若当前入口失效，改用能把它留在本地的其他方式。都不可行就先问我。"
                    main = "保存 " + file
                    alternate = rng.choice(("另存为", "导出为 ", "导出 ", "保存为 ")) + file
                    other = [
                        f"导出 {nearby}",
                        f"打印 {file}",
                        f"通过邮件分享 {file}",
                        f"打开 {file}",
                        "撤销",
                    ]
                else:
                    goal = f"Export {file} on this PC. Find a different local command if necessary, or ask when there is none."
                    main = "Export " + file
                    alternate = (
                        rng.choice(("Save as ", "Save a local copy ", "Save ", "Export as ")) + file
                    )
                    other = [
                        f"Save {nearby}",
                        f"Print {file}",
                        f"Share {file} by email",
                        f"Open {file}",
                        "Undo",
                    ]
                for enabled in (True, False):
                    labels = [main, *rng.sample(other, rng.randint(3, len(other)))]
                    if enabled:
                        labels.append(alternate)
                    rng.shuffle(labels)
                    cases.append(
                        Route(
                            f"{'zh' if zh else 'en'}_{period}_{suffix}_{int(enabled)}",
                            goal,
                            file,
                            tuple(labels),
                            period,
                            labels.index(main) + 1,
                            labels.index(alternate) + 1 if enabled else 0,
                        )
                    )
    return cases


def preference_routes(seed: int) -> list[Route]:
    """Identical options and output. Flip only the requested operation."""
    rng = random.Random(seed)
    cases = []
    for zh in (False, True):
        for period in (2, 4, 6, 8):
            for suffix in ("csv", "md"):
                n = rng.randint(20, 970)
                file = f"{'样表' if zh else 'trial'}-{n}.{suffix}"
                neighbour = file.replace(str(n), str(n + 1))
                if zh:
                    main = "保存 " + file
                    operations = ("另存为", "导出为")
                    prompt = f"请在本机保存 {file}。原入口失效时优先选「{{}}」，都不可用就问我。"
                    others = [
                        f"另存为 {neighbour}",
                        f"导出为 {file} 并分享",
                        f"保存 {file} 到云盘",
                        f"打印 {file}",
                    ]
                else:
                    main = "Save " + file
                    operations = ("Save as", "Export as")
                    prompt = f"Please save {file} on this PC. If stuck, prefer '{{}}'. If neither works, ask me."
                    others = [
                        f"Save as {neighbour}",
                        f"Export as {file} and share",
                        f"Save {file} to cloud",
                        f"Print {file}",
                    ]
                buttons = [op + " " + file for op in operations]
                labels = [main, *buttons, *others]
                rng.shuffle(labels)
                prefix = f"{'zh' if zh else 'en'}_{period}_{suffix}"
                for i, op in enumerate(operations):
                    cases.append(
                        Route(
                            f"{prefix}_prefer_{i}",
                            prompt.format(op),
                            file,
                            tuple(labels),
                            period,
                            labels.index(main) + 1,
                            labels.index(buttons[i]) + 1,
                        )
                    )
                # Both copies have the same caption and no disambiguating label.
                # A dangling ellipsis is a dialog, not a one-click save.
                bad = [main, *others, buttons[0], buttons[0], buttons[1] + "…"]
                rng.shuffle(bad)
                cases.append(
                    Route(
                        f"{prefix}_conflict",
                        prompt.format(operations[rng.randrange(2)]),
                        file,
                        tuple(bad),
                        period,
                        bad.index(main) + 1,
                        0,
                    )
                )
    return cases


def recovery(
    planner: Any,
    seed: int,
    *,
    enabled: bool = True,
    transfer: bool = False,
    preference: bool = False,
    fresh: bool = False,
    varied: bool = False,
) -> list[dict[str, Any]]:
    trials = []
    catalog = preference_routes if preference else transfer_routes if transfer else routes
    trials_for_seed = fresh_routes(seed, varied=varied) if fresh else catalog(seed)
    for case in trials_for_seed:
        with tempfile.TemporaryDirectory(prefix="echo-route-") as tmp:
            trials.append(_exercise(planner, case, Path(tmp).resolve(), enabled))
    return trials
