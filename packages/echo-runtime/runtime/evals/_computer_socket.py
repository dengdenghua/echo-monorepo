"""Exercise the authenticated realtime gateway through its public ASGI endpoint.

Only an isolated self-contained test workspace and a temporary test identity.
Reconnection uses the same thread log and live plugin instance. No client-supplied
history, fabricated pause message, direct skill call or direct cancellation of the
gateway worker. Reject all interactive approval requests in this unattended test.
"""

from __future__ import annotations

import secrets
import threading
import time
from collections import defaultdict
from contextlib import chdir
from pathlib import Path
from typing import Any

from runtime.execution.suckers.research_progress import _format_progress
from runtime.safety.approval.cancellation import CancellationSource, current_cancellation_token

from ._computer_browser_client import active_browser, browser_socket
from ._computer_chat import _ISOLATED_HOME
from ._computer_client import active_profile, turn_request, workspace_output


def final_directory(root: Path, thread: str) -> Path:
    """Use only a known, compiled-in challenge id as the workspace name."""
    return workspace_output(root, thread, active_profile())


def _exchange(
    ws: Any, params: dict[str, Any], audit: dict[str, Any], cancel: CancellationSource | None
) -> dict[str, Any]:
    turn_id = ""
    audit.update(interrupt_sent=False, interrupt_ack=False, protocol_rejections=0)

    def stop(_: str) -> None:
        # Called synchronously on a real research milestone, or from the
        # interrupted planner. Wait at this boundary for the *gateway* token
        # to change. The test cancellation source cannot stop tool execution.
        if not turn_id or audit["interrupt_sent"]:
            return
        event = threading.Event()
        unsubscribe = current_cancellation_token().on_cancelled(lambda _: event.set())
        try:
            audit["interrupt_sent"] = True
            ws.send_json(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "turn/interrupt",
                    "params": {"threadId": params["threadId"], "turnId": turn_id},
                }
            )
            audit["interrupt_observed"] = event.wait(timeout=4.0)
        finally:
            unsubscribe()

    remove = cancel.token.on_cancelled(stop) if cancel else None
    chunks: dict[str, list[str]] = defaultdict(list)
    running: set[str] = set()
    streamed_during_tool: set[str] = set()
    completed: dict[str, dict[str, Any]] = {}
    announced = None
    start = time.perf_counter()
    first_command: float | None = None
    finished: dict[str, float] = {}
    delivered: dict[str, float] = {}
    try:
        ws.send_json({"jsonrpc": "2.0", "id": 1, "method": "turn/start", "params": params})
        for _ in range(12000):
            frame = ws.receive_json()
            method = frame.get("method")
            if method and "id" in frame:
                audit["protocol_rejections"] += 1
                ws.send_json({"jsonrpc": "2.0", "id": frame["id"], "result": {"action": "decline"}})
            elif method:
                data = frame.get("params") or {}
                if method == "turn/started":
                    turn_id = data["turn"]["id"]
                elif method == "item/started" and data.get("turnId") == turn_id:
                    if data["item"]["type"] == "commandExecution":
                        if first_command is None:
                            first_command = time.perf_counter()
                        running.add(data["item"]["id"])
                elif method == "item/agentMessage/delta" and data.get("turnId") == turn_id:
                    delivered[data["itemId"]] = time.perf_counter()
                    chunks[data["itemId"]].append(data["delta"])
                    if running:
                        streamed_during_tool.add(data["itemId"])
                elif method == "item/completed" and data.get("turnId") == turn_id:
                    item = data["item"]
                    running.discard(item["id"])
                    if item["id"] in completed:
                        raise ValueError("duplicate_terminal_item")
                    completed[item["id"]] = item
                    finished[item["id"]] = time.perf_counter()
                elif method == "turn/completed":
                    announced = data.get("turn")
            elif frame.get("id") == 2:
                audit["interrupt_ack"] = (frame.get("result") or {}).get("interrupted") is True
            elif frame.get("id") == 1:
                turn = (frame.get("result") or {}).get("turn")
                if (
                    not turn
                    or not turn_id
                    or turn["id"] != turn_id
                    or turn["threadId"] != params["threadId"]
                ):
                    raise ValueError("gateway_turn_unverified")
                break
        else:
            raise ValueError("gateway_event_limit")
    finally:
        if remove:
            remove()

    items = turn["items"]
    inputs = [i for i in items if i["type"] == "userMessage"]
    messages = [i for i in items if i["type"] == "agentMessage"]
    answers = [i for i in messages if i.get("messageKind") == "answer"]
    commands = [i for i in items if i["type"] == "commandExecution"]
    audit["turn_status"] = turn["status"]
    audit["turn_observed"] = bool(
        announced
        and announced.get("id") == turn_id
        and announced.get("status") == turn["status"]
        and len(inputs) == 1
        and inputs[0]["text"] == params["input"][0]["text"]
    )
    audit["proposals"] = [
        i["command"] if i["command"] in audit.get("catalog", []) else "outside_catalog"
        for i in commands
    ]
    audit["progress_updates"] = sum(i.get("messageKind") == "commentary" for i in messages)
    # A planning notice may be much earlier than the first actual
    # operation. Never count it as proof of a running tool or response.
    if first_command is not None:
        from runtime.sensing.gateway._collection_choice import selection_notice

        audit["first_command_ms"] = round((first_command - start) * 1000)
        goal = params["input"][0]["text"]
        selected = audit.get("selected")
        note = selection_notice(selected, goal) if isinstance(selected, str) else ""
        for item in messages:
            ident = item["id"]
            if (
                note
                and item.get("messageKind") == "commentary"
                and item.get("text") == note
                and "".join(chunks[ident]) == note
                and completed.get(ident, {}).get("text") == note
                and delivered.get(ident, first_command) < first_command
                and delivered[ident] <= finished[ident] <= first_command
            ):
                # A commentary item often seals when the first tool starts.
                # Record separately when all its visible deltas arrived.
                audit["selection_notice_ms"] = round((delivered[ident] - start) * 1000)
                audit["selection_sealed_ms"] = round((finished[ident] - start) * 1000)
                break
    # Count only messages actually received while a command was running,
    # whose public text and counters match an observed server milestone.
    # Never inspect or copy private reasoning into a progress report.
    allowed = {
        formatted[0]: step["action"]
        for step in audit.get("milestones", ())
        if (formatted := _format_progress(step["action"], step))
    }
    audit["live_status"] = [
        allowed[i["text"]]
        for i in messages
        if i.get("messageKind") == "commentary"
        and i["id"] in streamed_during_tool
        and i.get("text") in allowed
        and "".join(chunks[i["id"]]) == i["text"]
        and completed.get(i["id"], {}).get("text") == i["text"]
    ]
    audit["progress_items"] = len(audit["live_status"])
    audit["answer_items"] = len(answers)
    visible = "".join("".join(chunks[i["id"]]) for i in answers)
    audit["response_chars"] = len(visible)
    audit["message_checked"] = bool(
        audit["turn_observed"]
        and turn["status"] == "completed"
        and len(answers) == 1
        and visible
        and answers[0]["status"] == "completed"
        and answers[0]["text"] == visible
        and completed.get(answers[0]["id"], {}).get("text") == visible
        and not audit["protocol_rejections"]
    )
    # A clarification can precede the first milestone. Successful trials
    # still require at least one matching live update during tool execution.
    audit["stream_checked"] = audit["message_checked"] and audit["progress_items"] > 0
    successful = [
        i["command"]
        for i in commands
        if i["status"] == "completed"
        and completed.get(i["id"], {}).get("status") == "completed"
        and completed[i["id"]].get("command") == i["command"]
    ]
    result: dict[str, Any] = {"visible": visible, "successful": successful}
    if (
        active_browser()
        and len(commands) == 1
        and any(
            field in (commands[0].get("aggregatedOutput") or "")[:200]
            for field in ('"research_menu"', '"heading_edit_sha256"')
        )
    ):
        # Never persist this transient view. Only the isolated test client's
        # menu adapter can consume the same turn after the socket is closed.
        result["choice_turn"] = turn
    return result


def socket_response(
    stack: Any,
    agent: Any,
    tmp: Path,
    root: Path,
    thread: str,
    prompt: str,
    model: str,
    audit: dict[str, Any],
    cancel: CancellationSource | None,
) -> dict[str, Any]:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.safety.auth import Identity, IdentityStore
    from runtime.sensing.gateway.realtime_cerebrum import CerebrumRuntime
    from runtime.sensing.gateway.realtime_gateway import RealtimeGateway

    if not _ISOLATED_HOME.get():
        raise ValueError("realtime_requires_isolated_home")
    root = root.resolve()
    params = turn_request(root, thread, prompt, model)
    audit.update(
        client=active_profile(), sandbox_network_access=params["sandboxPolicy"]["networkAccess"]
    )
    key = secrets.token_urlsafe(32)
    store = IdentityStore()
    store.add(Identity(actor_id="research-trial"), api_key_plaintext=key)
    with chdir(tmp):
        host = CerebrumRuntime(
            stack,
            agent=agent,
            logs_root=str(tmp / "logs"),
            workspace_root=root / "socket",
            allow_local_workspace_access=True,
        )
        gateway = RealtimeGateway(
            runtime=host,
            approval_timeout=5.0,
            identity_store=store,
            require_auth=True,
            allow_local_workspace_access=True,
        )
        app = FastAPI()
        app.include_router(gateway.router)
        if active_browser():
            with browser_socket(app, key, audit) as peer:
                return _exchange(peer, params, audit, cancel)
        with (
            TestClient(app) as client,
            client.websocket_connect(
                "/api/realtime", headers={"Authorization": "Bearer " + key}
            ) as ws,
        ):
            return _exchange(ws, params, audit, cancel)
