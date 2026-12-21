"""Authenticated desktop task trials for the isolated Win32 test process."""

from __future__ import annotations

import hashlib
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

from runtime.core.cerebrum.prompt_contracts import extract_deliverables
from runtime.core.graph_runtime import GraphRuntime
from runtime.execution.agents.loader import load_agent
from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers import computer_use_loop as loop
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.research_progress import research_progress_scope
from runtime.execution.tool_engine import ToolExecutor
from runtime.memory.journal import InMemoryJournal
from runtime.safety.approval.cancellation import CancellationSource
from runtime.safety.auth import TrustEngine

from ._computer_chat import _ChatRouter, isolated_home, register_builtins
from ._computer_client import trial_agent
from ._computer_host import _automation_registry
from ._computer_socket import final_directory, socket_response
from ._computer_win32_rows import declaration, expected_conditions
from ._computer_win32_workflow import Assignment

_TOOL = "computer_use_loop"
_INSPECT = "computer_list_windows"


class _OnlyFixtureTask:
    """Allow one optional inventory of the isolated desktop, then one exact task."""

    def __init__(self, registry: Any, tmp: Path, job: Assignment) -> None:
        self.registry = registry
        self.job = job
        self.audit: dict[str, Any] = {}
        self.answer: dict[str, Any] = {}
        self.finished = threading.Event()
        self._lock = threading.Lock()
        self.executor = ToolExecutor(
            registry=registry,
            journal=InMemoryJournal(),
            immunity=TrustEngine(
                trusted_sources=[registry.get(name).trusted_source for name in (_TOOL, _INSPECT)]
            ),
            effect_store_path=tmp / "trial-effects.sqlite3",
        )

    def execute_step(
        self, step_id: int, node_id: str, sucker_id: Any, args: dict[str, Any], **kw: Any
    ) -> Any:
        with self._lock:
            self.audit["calls"] += 1
            if (
                str(sucker_id) == _INSPECT
                and not self.audit["resuming"]
                and self.audit["calls"] == 1
                and _INSPECT in self.audit.get("catalog", ())
                and not set(args) - {"limit"}
                and type(args.get("limit", 40)) is int
                and 3 <= args.get("limit", 40) <= 100
            ):
                step = self.executor.execute_step(step_id, node_id, sucker_id, args, **kw)
                data = step.result.output
                if (
                    not isinstance(data, dict)
                    or not data.get("ok")
                    or (
                        sorted(data.get("windows", []), key=lambda w: w.get("title", ""))
                        != [{"title": name} for name in sorted(self.job.buttons)]
                    )
                ):
                    self.audit["bad_inventory"] = True
                    raise ValueError("unexpected window inventory")
                self.audit["inspected"] = True
                return step
            allowed: dict[str, Any] = {
                "goal": self.job.instructions,
                "expected": expected_conditions(self.job),
            }
            if self.audit["resuming"]:
                allowed["resume"] = "last"
            if (
                str(sucker_id) != _TOOL
                or _TOOL not in self.audit.get("catalog", ())
                or self.audit["calls"] != 1 + bool(self.audit.get("inspected"))
                or allowed != args
            ):
                self.audit["rejected"] = True
                self.audit["unexpected_fields"] = len(set(args) - set(allowed))
                self.audit["mismatched_fields"] = [
                    k for k, v in allowed.items() if args.get(k) != v
                ]
                raise ValueError("not the fixture task")
            self.audit["in_scope"] = True
        try:
            step = self.executor.execute_step(step_id, node_id, sucker_id, args, **kw)
            self.audit["tool_status"] = str(step.result.status)
            if isinstance(step.result.output, dict):
                self.answer = step.result.output
                self.audit["task_status"] = self.answer.get("status", "absent")
            return step
        finally:
            self.finished.set()


@contextmanager
def desktop_conversation(
    root: Path,
    job: Assignment,
    router: Any,
    model: str,
    planner: Any,
    io: dict[str, Any],
    pause_after: int,
    audits: list[dict[str, Any]],
) -> Iterator[Any]:
    """In the driver subprocess, replace OS input with isolated fixture UIA only."""
    import uiautomation as uia

    from ._computer_win32_lab import _verify_desktop

    _verify_desktop((root / ".fixture").read_text(encoding="ascii"))
    real_loop = loop._run_computer_use_loop

    def controlled(**options: Any) -> dict[str, Any]:
        # A TestClient task runs on a different COM thread from the driver.
        with uia.UIAutomationInitializerInThread():
            return real_loop(
                **{
                    **options,
                    **io,
                    "planner": planner,
                    "steering_hub": None,
                    "enable_takeover_guard": False,
                }
            )

    with _fixture_conversation(root, job, router, model, controlled, pause_after, audits) as turn:
        yield turn


@contextmanager
def _fixture_conversation(
    root: Path,
    job: Assignment,
    router: Any,
    model: str,
    driver: Callable[..., dict[str, Any]],
    pause_after: int,
    audits: list[dict[str, Any]],
) -> Iterator[Any]:
    """Run the real gateway with a scoped, test-owned desktop driver."""
    output = final_directory(root, "native")
    tmp = root / "host"
    tmp.mkdir(exist_ok=bool(audits and (root / ".restart-review").is_file()))
    zh = "窗口" in job.instructions
    prefix = (
        "在已打开的 Windows 窗口中创建下列文件：" + "、".join(job.presented) + "。"
        if zh
        else "In the open Windows apps, create the following files: "
        + ", ".join(job.presented)
        + "."
    )
    original = prefix + "\n" + job.instructions
    if job.row_variant:
        original += declaration(job)
    points = job.review_points
    reviewed = root / ".reviewed"
    if reviewed.is_file() and original.encode() != reviewed.read_bytes():
        raise ValueError("reviewed request changed")

    def scoped(**options: Any) -> dict[str, Any]:
        if (
            not options.get("sandbox_dir")
            or Path(options["sandbox_dir"]).resolve() != output
            or options["goal"] != job.instructions
            or Path(options["screenshot_dir"]).resolve().parent != output
        ):
            raise ValueError("unexpected desktop workspace")
        return driver(**options)

    with (
        isolated_home(),
        patch.object(loop, "_run_computer_use_loop", scoped),
        _automation_registry(tmp, router, model, "openai") as registry,
    ):
        register_builtins(registry, tmp)
        bound = _OnlyFixtureTask(registry, tmp, job)
        agents = Path(__file__).resolve().parents[2] / "agents"
        agent = load_agent(agents / trial_agent(), GraphRuntime(bound.executor), agents / "_shared")

        def turn(resumed: bool) -> dict[str, Any]:
            audit: dict[str, Any] = {
                "resuming": resumed,
                "registered_tools": len(registry.all_names()),
                "calls": 0,
                "selection_calls": 0,
                "rounds": [],
                "milestones": [],
            }
            audits.append(audit)
            if reviewed.is_file() and not resumed:
                audit["submitted_sha256"] = hashlib.sha256(original.encode()).hexdigest()
            bound.audit, bound.answer = audit, {}
            bound.finished.clear()
            trigger = CancellationSource() if pause_after and not resumed else None
            stack = SimpleNamespace(
                executor=bound,
                planner=SimpleNamespace(
                    router=_ChatRouter(ResearchPlanner(router, model), audit),
                    planner_model=model,
                ),
                metadata={"parallel_tool_use": False},
            )

            during_import = (root / ".pause-import").is_file()

            def observed(action: str, at_ms: int, counts: dict[str, int]) -> None:
                audit["milestones"].append({"action": action, "at_ms": at_ms, **counts})
                if (
                    trigger
                    and action == ("desktop_imported" if during_import else "desktop_verified")
                    and counts.get("checked") == pause_after
                    and (not during_import or counts.get("imported") == 1)
                ):
                    # The test source signals the websocket client, never the worker.
                    trigger.cancel(reason="stop after verified progress")

            prompt = ("继续" if zh else "Continue") if resumed else original
            defer = (root / ".defer-refocus").is_file()
            awaiting = defer and len(audits) == 2
            round_no = len(audits) - int(defer and len(audits) > 1)
            if resumed and not awaiting and (root / ".refocus").is_file():
                prompt = "继续并切回原窗口" if zh else "Continue and refocus the original window"
            resetting = (root / ".reset-merge").is_file()
            keep = int((root / ".reset-merge").read_text("ascii")) if resetting else 0
            missing = job.import_after - keep
            lost = resetting and round_no == len(points) + 1
            rebuilding = resetting and round_no == len(points) + 2
            if rebuilding:
                prompt = (
                    "切回原窗口，重新导入暂停时的来源表并再次暂停"
                    if zh
                    else "Refocus the original window, reimport the paused source tables and pause again"
                )
                if keep:
                    prompt = (
                        f"切回原窗口，只补回缺失的 {missing} 份来源表并再次暂停"
                        if zh
                        else f"Refocus the original window, reimport only the missing source tables ({missing}) and pause again"
                    )
                    audit["requested_missing"] = missing
                    audit["grant_sha256"] = hashlib.sha256(prompt.encode()).hexdigest()
                audit["rebuild_requested"] = True
            with research_progress_scope(observed):
                wire = socket_response(
                    stack,
                    agent,
                    tmp,
                    root,
                    "native",
                    prompt,
                    model,
                    audit,
                    trigger,
                )
            if audit.get("in_scope") and not bound.finished.wait(timeout=8):
                raise TimeoutError("desktop tool did not release the fixture")
            answer = bound.answer
            delivered = extract_deliverables(wire["visible"])
            planned = ([_INSPECT] if audit.get("inspected") else []) + [_TOOL]
            if trigger:
                good = (
                    audit.get("interrupt_sent")
                    and audit.get("interrupt_observed")
                    and audit.get("interrupt_ack")
                    and audit["turn_status"] in ("cancelled", "interrupted")
                    and not delivered
                    and not audit["answer_items"]
                    and answer.get("status") == "cancelled"
                )
            elif awaiting:
                audit["waiting_for_refocus"] = True
                good = (
                    not delivered
                    and audit["message_checked"]
                    and not audit["interrupt_sent"]
                    and ("继续并切回原窗口" if zh else "refocus the original window")
                    in wire["visible"]
                    and not answer.get("ok")
                    and not answer.get("actions_taken")
                    and answer.get("status") == "error"
                    and answer.get("reason")
                    == "preflight failed: desktop refocus permission required"
                )
            elif lost:
                audit["review_missing"] = answer.get("review_missing")
                phrase = (
                    "重新导入暂停时的来源表并再次暂停"
                    if zh
                    else "reimport the paused source tables and pause again"
                )
                if keep:
                    audit["review_retained"] = answer.get("review_retained")
                    phrase = (
                        f"只补回缺失的 {missing} 份来源表并再次暂停"
                        if zh
                        else f"reimport only the missing source tables ({missing}) and pause again"
                    )
                good = (
                    not delivered
                    and audit["message_checked"]
                    and not audit["interrupt_sent"]
                    and phrase in wire["visible"]
                    and not answer.get("ok")
                    and answer.get("status") == "needs_user_takeover"
                    and answer.get("reason") == "desktop_review_pause"
                    and answer.get("encrypted_review") is True
                    and answer.get("review_missing") == missing
                    and answer.get("review_retained", 0) == keep
                    and "review_imported" not in answer
                    and answer.get("verified_files") == len(job.expected) - 1
                    and answer.get("total_files") == len(job.expected)
                    and answer.get("resume") == "last"
                    and not has_verified_outcome(_TOOL, answer)
                )
            elif round_no <= len(points) or rebuilding:
                point = points[-1] if rebuilding else points[round_no - 1]
                total = len(job.expected)
                message = wire["visible"]
                audit["review_after"] = point
                audit["acknowledged_pause"] = (
                    (f"{point}/{total}" in message and "暂停" in message and "继续" in message)
                    if zh
                    else (
                        f"{point} of {total}" in message
                        and "Paused" in message
                        and "continue" in message
                    )
                )
                requested = job.import_after if point == total - 1 else 0
                if requested:
                    audit["review_imported"] = answer.get("review_imported")
                    audit["acknowledged_pause"] = audit["acknowledged_pause"] and (
                        f"已导入 {requested} 份来源表，尚未保存" in message
                        if zh
                        else f"merge has {requested} source table" in message
                        and "still unsaved" in message
                    )
                good = (
                    not delivered
                    and audit["message_checked"]
                    and audit["acknowledged_pause"]
                    and not audit["interrupt_sent"]
                    and not answer.get("ok")
                    and answer.get("status") == "needs_user_takeover"
                    and answer.get("reason") == "desktop_review_pause"
                    and bool(answer.get("encrypted_review")) == (root / ".restart-review").is_file()
                    and answer.get("review_imported", 0) == requested
                    and answer.get("verified_files") == point
                    and answer.get("total_files") == total
                    and answer.get("resume") == "last"
                    and not has_verified_outcome(_TOOL, answer)
                )
            elif job.row_variant in ("swap", "swap-final"):
                good = (
                    not delivered
                    and not has_verified_outcome(_TOOL, answer)
                    and answer.get("status") == "needs_user_takeover"
                    and answer.get("reason") == "row_values_mismatch"
                )
            else:
                expected = {(output / path).as_posix() for path in job.presented}
                good = (
                    wire["successful"] == planned
                    and audit["stream_checked"]
                    and has_verified_outcome(_TOOL, answer)
                    and len(delivered) == len(expected)
                    and {p.replace("\\", "/") for _, p in delivered} == expected
                    and all(label == Path(p.replace("\\", "/")).stem for label, p in delivered)
                )
            audit["links"] = len(delivered)
            audit["checked"] = bool(
                good
                and audit["calls"] == len(planned)
                and audit.get("in_scope")
                and audit["turn_observed"]
                and audit["proposals"] == planned
                and not audit["protocol_rejections"]
            )
            return {
                "ok": False,
                "status": "error",
                "reason": "no desktop result",
                "screenshots": [],
                "uia_fast_steps": 0,
                **answer,
            }

        yield turn
