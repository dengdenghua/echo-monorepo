"""Exercise the native task stream with two plugins or with built-ins.

The Echo agent sees its normal filtered tools. The evaluation executor allows
at most one exact in-scope research request per turn. Never forward a wrong
choice, an arbitrary desktop action, a guessed address or a destination.
No model output, website values or local workspace paths go in the log.
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import tempfile
import threading
import time
from collections.abc import Iterator
from contextlib import chdir, contextmanager
from contextvars import ContextVar
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

from runtime.core.cerebrum.prompt_contracts import extract_deliverables
from runtime.core.graph_runtime import GraphRuntime
from runtime.execution.agents.loader import load_agent
from runtime.execution.misc.computer_evidence import RESEARCH_TOOLS, has_verified_outcome
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.execution.suckers.registry import SkillRegistry
from runtime.execution.tool_engine import ToolExecutor
from runtime.memory.journal import InMemoryJournal
from runtime.platform.models import ParsedIntent
from runtime.platform.models.llm import ModelRequest, ToolCall
from runtime.safety.approval.cancellation import CancellationSource
from runtime.safety.auth import TrustEngine
from runtime.sensing.gateway._realtime_agent_stream_helpers import (
    _agentic_stream_event_to_react_event,
    _should_use_native_tool_loop,
)
from runtime.sensing.gateway._tool_bridge_context_budget import estimate_native_request_tokens
from runtime.sensing.gateway.tool_bridge import stream_agentic_fallback

from ._computer_client import trial_agent
from ._computer_host import _authorized

_ISOLATED_HOME: ContextVar[str | None] = ContextVar("_ISOLATED_HOME", default=None)


@contextmanager
def isolated_home() -> Iterator[None]:
    """CLI subprocess only. Never reuse a person's account, profile or journal."""
    # The default path is bound on import. Import before changing the environment
    # so a later registry cannot recreate a deleted previous trial's lock file.
    from runtime.platform.capabilities import permission_grants

    with tempfile.TemporaryDirectory(prefix="echo-chat-home-") as tmp:
        values = {
            "ECHO_HOME": tmp,
            "ECHO_DATA_DIR": str(Path(tmp) / "data"),
            "ECHO_MEMORY_DIR": str(Path(tmp) / "memory"),
            "ECHO_PROMPT_SKILL_REFRESH_DEADLINE_S": "0",
        }
        saved = {k: os.environ.get(k) for k in values}
        token = _ISOLATED_HOME.set(tmp)
        try:
            os.environ.update(values)
            grants = Path(tmp) / "data" / "capabilities" / "permission-grants.json"
            # Some entry points construct their own registry (even on a worker
            # thread). Scope those defaults as well as the context-local store.
            with (
                patch.object(permission_grants, "PERMISSION_GRANT_STATE_FILE", grants),
                permission_grants.use_capability_permission_store(
                    permission_grants.CapabilityPermissionStore(grants)
                ),
            ):
                yield
        finally:
            _ISOLATED_HOME.reset(token)
            for key, old in saved.items():
                if old is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = old


def register_builtins(registry: SkillRegistry, tmp: Path) -> None:
    """In the isolated CLI only. No external prompt refresh or MCP bootstrap."""
    from runtime.execution.all_skills import register_all

    # As in the runtime builder, let the bundled registrars run their
    # self-tests. Relative test outputs never belong in the project.
    home = _ISOLATED_HOME.get()
    if (
        home is None
        or os.environ.get("ECHO_HOME") != home
        or os.environ.get("ECHO_DATA_DIR") != str(Path(home) / "data")
        or os.environ.get("ECHO_MEMORY_DIR") != str(Path(home) / "memory")
        or os.environ.get("ECHO_PROMPT_SKILL_REFRESH_DEADLINE_S") != "0"
    ):
        raise ValueError("realtime_requires_isolated_home")
    with chdir(tmp):
        register_all(registry, refresh_prompt_catalog=False)


class _ChatRouter:
    def __init__(self, planner: ResearchPlanner, audit: dict[str, Any]):
        self.router = planner.router
        self.audit = audit
        self.capabilities = getattr(self.router, "capabilities", None)
        self.primary = getattr(self.router, "primary", None)

    @contextmanager
    def _track(self, request: ModelRequest) -> Iterator[None]:
        self.audit["selection_calls"] += 1
        if self.audit["selection_calls"] > 6:
            raise ValueError("chat_request_budget")
        if "catalog" not in self.audit and request.tools:
            self.audit["catalog"] = [s.name for s in request.tools]
            self.audit["checkpoint_hint"] = any(
                (
                    s.name in RESEARCH_TOOLS
                    and s.description.startswith(
                        (
                            "Resume the interrupted task.",
                            "Continue a verified pending documentation request",
                        )
                    )
                )
                or (
                    s.name == "computer_use_loop"
                    and s.description.startswith("Resume the interrupted desktop task.")
                )
                for s in request.tools
            )
        item: dict[str, Any] = {
            "tools": len(request.tools),
            "estimated_tokens": estimate_native_request_tokens(request),
            "max_tokens": request.max_tokens,
            "requires_tool": request.require_tool_use,
        }
        if (
            not request.tools
            and len(request.messages) == 2
            and isinstance(request.messages[0].content, str)
            and isinstance(request.messages[1].content, str)
            and "\nCatalog\n" in request.messages[0].content
            and request.messages[1].content.startswith('{"customer_request":')
        ):
            item["stage"] = "choose_deliverable"
            # Text-only choice normally reports zero executable tools.
            # Keep its menu size separate from the subsequent native call.
            menu = json.loads(request.messages[0].content.rsplit("\nCatalog\n", 1)[1])
            item["candidates"] = len(menu)
        self.audit["rounds"].append(item)
        started = time.perf_counter()
        try:
            yield
        finally:
            item["elapsed_ms"] = round((time.perf_counter() - started) * 1000)

    def call_stream(self, request: ModelRequest) -> Iterator[Any]:
        with self._track(request):
            # Record shape and budget only. Never persist partial arguments,
            # draft links, hidden reasoning or an unknown model-supplied name.
            item = self.audit["rounds"][-1]
            fields = {s.name: set(s.input_schema.get("properties", {})) for s in request.tools}
            # Both a scope-bound start and a verified resume use empty arguments.
            for event in self.router.call_stream(request):
                if event.type == "tool_use" and (call := event.tool_call) is not None:
                    item.setdefault("proposed", []).append(
                        {
                            "offered": call.name in fields,
                            "malformed": bool(getattr(call, "arguments_error", None)),
                            "unexpected": len(set(call.input) - fields.get(call.name, set())),
                            **(
                                {
                                    (
                                        "empty_resume"
                                        if self.audit.get("resuming")
                                        else "empty_start"
                                    ): not call.input
                                }
                                if call.name == "computer_use_loop"
                                and not fields.get(call.name, {"?"})
                                else {}
                            ),
                        }
                    )
                elif event.type == "done" and (final := event.final) is not None:
                    finish = getattr(final, "finish_reason", "")
                    item["finish"] = (
                        finish
                        if finish
                        in {"stop", "length", "max_tokens", "tool_calls", "tool_use", "end_turn"}
                        else "other"
                    )
                    item["output_tokens"] = getattr(final, "output_tokens", 0)
                yield event

    def call(self, request: ModelRequest) -> Any:
        with self._track(request):
            return self.router.call(request)


class _BoundExecutor:
    def __init__(self, registry: SkillRegistry, tmp: Path, audit: dict[str, Any], **scope: Any):
        self.registry = registry
        self.scope = scope
        self.audit = audit
        self.lock = threading.Lock()
        self.answer: dict[str, Any] = {}
        self.executor = ToolExecutor(
            registry=registry,
            journal=InMemoryJournal(),
            immunity=TrustEngine(
                trusted_sources=[registry.get(n).trusted_source for n in RESEARCH_TOOLS]
            ),
            effect_store_path=tmp / "chat-effects.sqlite3",
        )
        self.started = time.perf_counter()

    def execute_step(
        self, step_id: int, node_id: str, sucker_id: Any, args: dict[str, Any], **kw: Any
    ) -> Any:
        call = ToolCall(id=str(step_id), name=str(sucker_id), input=args)
        with self.lock:
            self.audit["calls"] += 1
            if self.audit["calls"] != 1:
                raise ValueError("extra_test_action")
            self.audit["selected"] = (
                call.name if call.name in self.audit.get("catalog", []) else None
            )
            self.audit["selection_ms"] = round((time.perf_counter() - self.started) * 1000)
            if not self.audit["selected"] or not _authorized(call, **self.scope):
                raise ValueError("outside_test_scope")
            self.audit["in_scope"] = True
            self.audit["requested_last"] = args.get("resume") == "last"
        step = self.executor.execute_step(step_id, node_id, sucker_id, args, **kw)
        if isinstance(step.result.output, dict):
            self.answer = step.result.output
        self.audit["tool_ms"] = (
            round((time.perf_counter() - self.started) * 1000) - self.audit["selection_ms"]
        )
        return step


def _delivered(text: str, report: dict[str, Any], root: Path) -> bool:
    """Match only the real paths parsed by the client's deliverable contract."""
    details = report["verification"]["details"]
    folder = root.resolve() / details["folder"]
    expected = {(folder / name).as_posix() for name in details["files"]}
    links = extract_deliverables(text)
    return (
        len(links) == len(expected)
        and {v.replace("\\", "/") for _, v in links} == expected
        and all(name == Path(v.replace("\\", "/")).stem for name, v in links)
        and all(Path(v).is_file() for v in expected)
    )


def _records_covered(
    text: str,
    rows: list[dict[str, Any]],
    *,
    plan: dict[str, Any] | None = None,
    review: bool = False,
) -> bool:
    """All selected cells or item titles and prices, in order, plus every source."""

    def visible(value: str) -> str:
        # Browser observations already contain the visible text. A string
        # like "&#01;" must remain a literal sequence.
        return " ".join(value.split())

    def plain(value: str) -> str:
        # Only the outgoing Markdown needs its one layer of escaping undone.
        return visible(html.unescape(re.sub(r"\\([\\*_\[\]|])", r"\1", value)))

    body = plain(text)
    cursor = 0
    if not rows or not all(plain(r["source"]) in body for r in rows):
        return False
    if rows[0].get("fields"):
        # Compare the logical grid, preserving the location of every empty
        # cell. A flattened substring search would miss omitted columns.
        grid = [
            [plain(col) for col in re.split(r"(?<!\\)\|", line.strip()[1:-1])]
            for line in text.splitlines()
            if line.strip().startswith("|") and line.strip().endswith("|")
        ]
        expected = [[visible(k) for k, _ in rows[0]["fields"]]]
        expected.extend([visible(v) for _, v in row["fields"]] for row in rows)
        if review and plan and plan.get("shortlist") and plan.get("table_mode") == "column":
            # The approval table has a different, fixed column order. Derive
            # it from the plan and the raw records, never from the UI text.
            metric = plan.get("rank_column")
            labels = [k for k, _ in rows[0]["fields"]]
            if (
                not isinstance(metric, str)
                or not metric
                or any([k for k, _ in row["fields"]] != labels for row in rows)
            ):
                return False
            keys = [k.casefold() for k in labels]
            if keys.count(metric.casefold()) != 1:
                return False
            topics = plan.get("topics")
            if (
                not isinstance(topics, (list, tuple))
                or len(topics) != 1
                or not isinstance(topics[0], str)
                or not topics[0]
                or keys.count(topics[0].casefold()) != 1
                or topics[0].casefold() == metric.casefold()
            ):
                return False
            columns = list(zip(*expected, strict=True))
            by_name = dict(zip(keys, columns, strict=True))
            if len(by_name) != len(labels):
                return False
            leading = [by_name.pop(topics[0].casefold()), by_name.pop(metric.casefold())]
            operands = plan.get("ratio_columns", ())
            if operands != ():
                if not isinstance(operands, (list, tuple)) or len(operands) != 2:
                    return False
                for key in operands:
                    if not isinstance(key, str) or key.casefold() not in by_name:
                        return False
                    leading.append(by_name.pop(key.casefold()))
            filters, requested = plan.get("filters", ()), plan.get("shortlist_bounds", ())
            if filters != () or requested != ():
                if (
                    operands
                    or not isinstance(filters, (tuple, list))
                    or not isinstance(requested, (tuple, list))
                    or not 1 <= len(requested) == len(filters) <= 2
                ):
                    return False
                for bound, observed in zip(requested, filters, strict=True):
                    if (
                        not all(
                            isinstance(rule, (list, tuple))
                            and len(rule) == 3
                            and all(isinstance(v, str) and v for v in rule)
                            and rule[1] in {"=", "<", "<=", ">", ">="}
                            for rule in (bound, observed)
                        )
                        or tuple(observed[1:]) != tuple(bound[1:])
                        or observed[0] not in labels
                        or observed[0].casefold() not in by_name
                    ):
                        return False
                    leading.append(by_name.pop(observed[0].casefold()))
            expected = [list(row) for row in zip(*leading, *by_name.values(), strict=True)]
        elif review and plan and plan.get("required_columns"):
            # Verify the projected grid independently, including every
            # unrequested value. The final answer must use the source order.
            fields = plan["required_columns"]
            labels = [k for k, _ in rows[0]["fields"]]
            if (
                not isinstance(fields, (list, tuple))
                or len(fields) != 2
                or not all(isinstance(k, str) and k for k in fields)
                or any([k for k, _ in row["fields"]] != labels for row in rows)
            ):
                return False
            by_name = dict(
                zip((k.lower() for k in labels), zip(*expected, strict=True), strict=True)
            )
            if len(by_name) != len(labels):
                return False
            preferred = [by_name.pop(k.lower(), None) for k in fields]
            if any(col is None for col in preferred):
                return False
            expected = [
                list(row)
                for row in zip(
                    *(v for v in preferred if v is not None), *by_name.values(), strict=True
                )
            ]
        if plan and plan.get("table_mode") == "reading":
            study = plan.get("guide_goal")
            if study and visible(study) not in plain(text):
                return False
            if (
                not grid
                or not grid[0]
                or grid[0][0] not in (("步骤", "Step") if study else ("主题", "Topic"))
            ):
                return False
            if grid[0][0] in ("Topic", "Step"):
                expected[0] = [
                    "Index entry",
                    "Page title",
                    *(
                        ["Suggested section"]
                        if study and plan["guide_sections"]
                        else [f"Section {i + 1}" for i in range(plan["guide_sections"])]
                    ),
                    *(("Published value", "Supporting text") if plan.get("guide_numbers") else ()),
                ]
            expected[0].insert(0, grid[0][0])
            for n, (cells, item) in enumerate(zip(expected[1:], rows, strict=True), 1):
                cells.insert(0, str(n) if grid[0][0] == "Step" else visible(item["topic"]))
        if plan and plan.get("table_mode") == "search":
            if not grid or not grid[0] or grid[0][0] not in ("搜索词", "Search term"):
                return False
            expected[0].insert(0, grid[0][0])
            for cells, item in zip(expected[1:], rows, strict=True):
                cells.insert(0, visible(item["topic"]))
        if plan and plan.get("annual_columns"):
            source = [*plan.get("topics", []), *plan["annual_columns"]]
            if len(source) != 3 or expected[0] != [*source, "净变化", "原表数据行"]:
                return False
            if grid and grid[0][3:] == ["Net change", "Source row"]:
                expected[0][3:] = ["Net change", "Source row"]
        if (
            plan
            and plan.get("reduction")
            and grid
            and grid[0][2:] == ["Method", "Rows", "Source row numbers", "Original values"]
        ):
            method = plan["reduction"]
            word = {"sum": "合计", "mean": "平均值"}.get(method)
            if not word or expected[0][2:] != ["算法", "样本数", "原表行号", "参与原值"]:
                return False
            expected[0][2:] = ["Method", "Rows", "Source row numbers", "Original values"]
            for cells in expected[1:]:
                if len(cells) != 6 or cells[2] != word:
                    return False
                cells[2] = method
        gap = bool(plan and plan.get("rank_gap"))
        if plan and plan.get("detail_fields"):
            if (
                not grid
                or not grid[0]
                or grid[0][-1] not in ("详情页", "Detail page")
                or expected[0][-1] != "详情页"
                or expected[0][2:-1] != list(plan["detail_fields"])
            ):
                return False
            expected[0][-1] = grid[0][-1]
            for i, cells in enumerate(expected[1:], 1):
                cells[-1] = f"[citation:{i}]({cells[-1]})"
        profiles = bool(plan and plan.get("profiles"))
        comparison = ["名称", "原值", "榜单", "榜内位置", "另一榜位置", "名称列", "指标列"]
        if gap:
            comparison.append("名次差")
        if profiles:
            comparison.extend(["名称原文", "链接文字", "资料页"])
        extra = []
        if (
            plan
            and plan.get("table_mode") == "comparison"
            and (basis := plan.get("comparison_basis"))
        ):
            if (
                not isinstance(basis, (list, tuple))
                or len(basis) != 2
                or not all(
                    isinstance(item, dict)
                    and isinstance(item.get("shortlist_notes", ()), (tuple, list))
                    for item in basis
                )
            ):
                return False
            if any("dual_units" in item.get("shortlist_notes", ()) for item in basis):
                comparison.extend(["另一单位列", "另一单位原值"])
                extra.extend(["Other unit field", "Other published value"])
            if any("source_rank" in item.get("shortlist_notes", ()) for item in basis):
                comparison.extend(["原表排名列", "原表排名"])
                extra.extend(["Source rank field", "Source rank"])
            if plan.get("peer_digest"):
                comparison.extend(["另一表全表名次", "另一表原值"])
                extra.extend(["Other full rank", "Other raw value"])
            if expected[0] != comparison or any(
                [k for k, _ in r["fields"]] != comparison for r in rows
            ):
                return False
        if expected[0] == comparison and grid and grid[0][0] == "Name":
            expected[0] = [
                "Name",
                "Value",
                "List",
                "Position",
                "Other position",
                "Name field",
                "Measure",
                *(["Rank gap"] if gap else []),
                *(["Original name", "Link text", "Profile"] if profiles else []),
                *extra,
            ]
            for line in expected[1:]:
                if line[4] == "未入选另一榜":
                    line[4] = "Not in other shortlist"
        sources = list(dict.fromkeys(r["source"] for r in rows))
        if len(sources) > 1:
            from urllib.parse import quote

            if not grid or not grid[0] or grid[0][-1] not in ("来源", "Source"):
                return False
            expected[0].append(grid[0][-1])
            for values, row in zip(expected[1:], rows, strict=True):
                reference = sources.index(row["source"]) + 1
                address = quote(row["source"], safe=":/?=&%+-._~,@;")
                values.append(f"[citation:{reference}]({address})")
        return (
            len(grid) == len(expected) + 1
            and len(grid[1]) == len(expected[0])
            and all(re.fullmatch(r":?-+:?", c) for c in grid[1])
            and [grid[0], *grid[2:]] == expected
        )
    for row in rows:
        values = [row["name"], row.get("unit", ""), row.get("amount", "")]
        for value in values:
            word = visible(value)
            if word:
                start = body.find(word, cursor)
                if start < 0:
                    return False
                cursor = start + len(word)
    return True


def realtime_intent(
    prompt: str, root: Path, model: str, history: list[dict[str, str]]
) -> ParsedIntent:
    from runtime.protocol.items import TurnParams
    from runtime.sensing.gateway.realtime_turn_input import _build_intent

    task = {
        "type": "text",
        "text": prompt,
        "metadata": {"context": {"mode": "task"}, "agent_id": "echo"},
    }
    params = TurnParams(
        thread_id="native",
        input=[task],
        cwd=str(root.resolve()),
        model=model,
        sandbox_policy={"type": "workspaceWrite", "networkAccess": True},
    )
    return _build_intent(
        prompt,
        params,
        allow_local_workspace_access=True,
        conversation_messages=[*history, {"role": "user", "content": prompt}] if history else None,
    )


def chat_turn(
    planner: ResearchPlanner,
    registry: SkillRegistry,
    tmp: Path,
    prompt: str,
    url: str,
    engine: str,
    folder: str,
    audit: dict[str, Any],
    *,
    realtime: bool,
    websocket: bool,
    cancel: CancellationSource | None,
    history: list[dict[str, str]],
    previous: str,
    expect_cancel: bool,
    root: Path,
    slides: bool,
    review: bool = False,
    compare_url: str = "",
    review_text: list[str] | None = None,
    choice_turns: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    audit.update(calls=0, selection_calls=0, rounds=[], final_checked=False)
    bounded = _BoundExecutor(
        registry,
        tmp,
        audit,
        url=url,
        compare_url=compare_url,
        engine=engine,
        folder=folder,
        resuming=bool(previous),
        slides=slides,
        review=review,
    )
    stack = SimpleNamespace(
        executor=bounded,
        planner=SimpleNamespace(router=_ChatRouter(planner, audit), planner_model=planner.model),
        metadata={"parallel_tool_use": False},
    )
    agents = Path(__file__).resolve().parents[2] / "agents"
    agent = load_agent(agents / trial_agent(), GraphRuntime(bounded.executor), agents / "_shared")
    if websocket:
        from ._computer_socket import final_directory, socket_response

        thread = folder or "native"
        audit.update(registered_tools=len(registry.all_names()), websocket=True)
        wire = socket_response(
            stack,
            agent,
            tmp,
            root if engine else tmp,
            thread,
            prompt,
            planner.model,
            audit,
            cancel if expect_cancel else None,
        )
        root = final_directory(root, thread)
        visible = wire["visible"]
        if review_text is not None:
            # Hold only in memory for comparison with the final verified rows.
            review_text.append(visible)
        succeeded = wire["successful"]
    else:
        context: dict[str, Any] = {
            "conversation_id": "native",
            "metadata": {"mode": "task", "workspace_path": str(root.resolve())},
            "max_tool_rounds": 3,
        }
        if previous:
            context["conversation_messages"] = [*history, {"role": "user", "content": prompt}]
        if realtime:
            intent = realtime_intent(prompt, root, planner.model, history)
            audit["registered_tools"] = len(registry.all_names())
            audit["realtime_orientation"] = (intent.user_context or {}).get(
                "realtime_public_orientation"
            ) is True
            if not _should_use_native_tool_loop(
                stack, intent, planning_mode=False, model=planner.model
            ):
                raise ValueError("native_loop_unavailable")
        else:
            intent = ParsedIntent(
                raw=prompt, intent_type="task", normalized_goal=prompt, user_context=context
            )
        succeeded = []
        final = ""
        audit["proposals"] = []
        completed = 0
        client_text: list[str] = []
        audit["progress_updates"] = 0
        for event, data, complete in stream_agentic_fallback(
            stack,
            intent,
            agent,
            model=planner.model,
            steering_drain=(lambda: []) if realtime else None,
        ):
            # The transport emits text deltas and ignores a final string on
            # 'done'. Validate what can actually be displayed, not only 'done'.
            outgoing = _agentic_stream_event_to_react_event(event, data, complete)
            if outgoing:
                if outgoing["type"] == "text_delta":
                    client_text.append(outgoing["delta"])
                elif outgoing["type"] == "react_completed":
                    completed += 1
                elif outgoing["type"] == "commentary_delta" and outgoing["delta"].strip():
                    audit["progress_updates"] += 1
            if event == "tool_start":
                name = data.get("name")
                audit["proposals"].append(
                    name if name in audit.get("catalog", []) else "outside_catalog"
                )
            elif event == "tool_end" and not data.get("is_error", True):
                succeeded.append(data.get("name"))
            elif event == "error":
                audit["stream_error"] = str(data.get("kind", "unknown"))[:52]
            elif event == "done" and isinstance(complete, str):
                final = complete
            elif event == "stats":
                for k in ("input_tokens", "output_tokens"):
                    if type(data.get(k)) is int:
                        audit[k] = data[k]
        visible = "".join(client_text)
        audit["response_chars"] = len(visible)
        audit["stream_checked"] = completed == 1 and bool(visible) and final == visible
        history.append({"role": "user", "content": prompt})
        if visible:
            history.append({"role": "assistant", "content": visible})
    answer = bounded.answer
    audit["tool_model_calls"] = answer.get("model_calls", 0)
    if expect_cancel and answer.get("status") == "cancelled":
        return answer
    audit["verified_gateway_receipt"] = bool(
        audit["calls"] == 1
        and audit["in_scope"]
        and succeeded == [audit["selected"]]
        and has_verified_outcome(audit["selected"], answer)
    )
    if audit["verified_gateway_receipt"]:
        audit["final_checked"] = bool(
            audit["stream_checked"]
            and "stream_error" not in audit
            and (
                _delivered(visible, answer, root)
                if engine
                else _records_covered(visible, answer["records"], plan=answer.get("plan"))
            )
        )
    elif not answer:
        raise ValueError("native_execution_unverified")
    elif not answer.get("ok"):
        audit["stop_code"] = answer.get("reason")
        _verify_clarification(visible, answer, audit)
        if (
            websocket
            and choice_turns is not None
            and (
                audit.get("stop_verified")
                or (answer.get("reason") == "report_review_pause" and audit.get("message_checked"))
            )
            and wire.get("choice_turn")
        ):
            choice_turns.append(wire["choice_turn"])
    return answer


def _verify_clarification(visible: str, answer: dict[str, Any], audit: dict[str, Any]) -> None:
    """Check the actual streamed clarification. A useful stop is still a failed task."""
    from runtime.execution.misc.computer_evidence import model_receipt, stop_message

    reason = answer.get("reason")
    status = answer.get("status")
    if (
        reason
        not in (
            "reading_topic_ambiguous",
            "metric_target_missing",
            "shortlist_criterion_unclear",
            "ambiguous_table_target",
            "table_rows_incomplete",
            "table_target_missing",
            "off_topic_limit",
            "directory_target_missing",
        )
        or status != "needs_user_takeover"
    ):
        return
    safe = model_receipt(answer)
    choices = safe.get("reading_choices", []) or safe.get("table_choices", [])
    year = safe.get("missing_year")
    hint = safe.get("heading_hint", [])
    if not choices and not year and not hint:
        return
    audit["stop_verified"] = bool(
        audit.get("message_checked", audit.get("stream_checked"))
        and "stream_error" not in audit
        and all(label in visible for label in choices)
        and all(label in visible for pair in hint for label in pair)
        and (not year or str(year) in visible)
        and any(
            visible == stop_message(status, reason, chinese=zh, receipt=answer)
            for zh in (True, False)
        )
    )
    if audit["stop_verified"]:
        audit["visible_choices"] = len(choices)
        if safe.get("table_source"):
            audit["table_source"] = safe["table_source"]
        audit["visible_year"] = bool(year)
        if hint:
            audit["visible_heading_suggestions"] = len(hint[1])
        audit["stop_message_sha256"] = hashlib.sha256(visible.encode("utf-8")).hexdigest()
