"""Reconcile official local CLI receipts with completed turns in one Echo installation.

Run with the same ECHO_HOME as the gateway:
    python -m runtime.execution.codebuddy_usage_recovery
"""

from __future__ import annotations

import json
import logging
import os
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from runtime.execution.codebuddy_events import reported_credits
from runtime.memory.journal._journal_models import TokenUsageEvent
from runtime.memory.journal.codebuddy_usage import CodeBuddyUsageStore, usage_task_uuid
from runtime.memory.threads.event_log import EventLog, thread_log_path, validate_thread_id
from runtime.platform.process.paths import app_paths
from runtime.protocol.items import AgentMessageItem, Turn


@dataclass
class _Request:
    thread: str
    text: str
    start_ms: int
    calls: dict[str, tuple[int, int]] = field(default_factory=dict)
    charges: dict[str, float] = field(default_factory=dict)
    reply: str = ""
    end_ms: int = 0
    complete: bool = True


def _text(row: dict, kind: str) -> str:
    return "".join(
        part["text"]
        for part in row.get("content", [])
        if isinstance(part, dict) and part.get("type") == kind and isinstance(part.get("text"), str)
    )


def _requests(path: Path, data: Path) -> dict[str, _Request]:
    requests: dict[str, _Request] = {}
    with path.open(encoding="utf-8") as lines:
        for line in lines:
            row = json.loads(line)
            if row.get("type") != "message" or row.get("sessionId") != path.stem:
                continue
            provider = row.get("providerData") or {}
            req = provider.get("conversationRequestId")
            ts = row.get("timestamp")
            if not isinstance(req, str) or not req or type(ts) is not int:
                continue
            if row.get("role") == "user" and provider.get("startsNewUserRequest"):
                prompt, sep, output = _text(row, "input_text").rpartition(
                    "\n\n[本轮文件产物输出目录："
                )
                if not sep or not output.endswith("]"):
                    continue
                dest = Path(output[:-1])
                thread = dest.parent.parent.name
                if dest != data / "workspaces" / thread / "output" / "final":
                    continue
                validate_thread_id(thread)
                text = prompt.rsplit("\n\nLatest user request:\n", 1)[-1]
                requests[req] = _Request(thread, text, ts)
            elif row.get("role") == "assistant" and req in requests:
                record = requests[req]
                usage = (row.get("message") or {}).get("usage") or {}
                counts = usage.get("input_tokens"), usage.get("output_tokens")
                mid = provider.get("messageId") or row.get("id")
                if (
                    not mid
                    or any(type(n) is not int or n < 0 for n in counts)
                    or (mid in record.calls and record.calls[mid] != counts)
                ):
                    record.complete = False
                    continue
                record.calls[mid] = counts
                credit = reported_credits(provider.get("rawUsage"))
                if credit is not None:
                    record.charges[mid] = credit
                if ts >= record.end_ms:
                    record.end_ms = ts
                    record.reply = _text(row, "output_text")
    return requests


def _matches(turn: Turn, request: _Request) -> bool:
    if (
        turn.status != "completed"
        or not turn.params
        or not turn.completed_at
        or not turn.execution
        or turn.execution.engine != "codebuddy"
    ):
        return False
    if not (
        turn.started_at.timestamp() * 1000 - 1
        <= request.start_ms
        <= request.end_ms
        <= turn.completed_at.timestamp() * 1000 + 1
    ):
        return False
    inputs = [p.get("text") for p in turn.params.input if p.get("type") == "text"]
    outputs = [i.text for i in turn.items if isinstance(i, AgentMessageItem)]
    return inputs == [request.text] and bool(outputs) and outputs[-1] == request.reply


def recover(data: Path, projects: Path) -> dict[str, int]:
    store = CodeBuddyUsageStore(data)
    threads: dict[str, list[Turn]] = {}
    candidates = defaultdict(dict)
    rejected = 0
    for path in projects.glob("*echo-codebuddy-*/*.jsonl"):
        try:
            requests = _requests(path, data)
        except (ValueError, OSError, TypeError, AttributeError):
            rejected += 1
            continue
        for req, record in requests.items():
            if not record.complete or not record.calls or not record.reply:
                rejected += 1
                continue
            if record.thread not in threads:
                log_path = thread_log_path(data / "threads", record.thread)
                threads[record.thread] = EventLog(log_path).replay() if log_path.is_file() else []
            matches = [t for t in threads[record.thread] if _matches(t, record)]
            if len(matches) == 1:
                candidates[record.thread, matches[0].id][req] = (matches[0], record)
            else:
                rejected += 1
    inserted = tokens = existing = 0
    for matches in candidates.values():
        if len(matches) != 1:
            rejected += len(matches)
            continue
        req, (turn, record) = next(iter(matches.items()))
        # Realtime stamps identity into the persisted input blocks before execution.
        metadata = turn.params.input[0].get("metadata") or {}
        tenant, owner = metadata.get("tenant_id"), metadata.get("owner_actor_id")
        if not tenant or not owner:
            rejected += 1
            continue
        model = (turn.params.model or "auto").removeprefix("codebuddy/")
        event = TokenUsageEvent(
            ts=turn.completed_at,
            iteration=1,
            model=f"codebuddy/{model}",
            tenant_id=tenant,
            owner_actor_id=owner,
            session_id=turn.thread_id,
            conversation_id=turn.thread_id,
            task_id=usage_task_uuid(turn.task_id or turn.id),
            input_tokens=sum(x for x, _ in record.calls.values()),
            output_tokens=sum(y for _, y in record.calls.values()),
            charged_credits=(
                sum(record.charges.values())
                if record.calls.keys() == record.charges.keys()
                else None
            ),
        )
        try:
            stored = store.record(event, turn_id=turn.id, started=turn.started_at, request_id=req)
        except ValueError:
            rejected += 1
            continue
        if stored:
            inserted += 1
            tokens += event.input_tokens + event.output_tokens
        else:
            existing += 1
    return dict(inserted=inserted, inserted_tokens=tokens, existing=existing, unmatched=rejected)


def official_projects() -> Path:
    config = Path(os.environ.get("CODEBUDDY_CONFIG_DIR") or Path.home() / ".codebuddy")
    return config / "projects"


def recover_on_upgrade(data: Path) -> None:
    projects = official_projects()
    if not projects.is_dir() or not (data / "threads").is_dir():
        return
    store = CodeBuddyUsageStore(data)
    if store.recovered_legacy_receipts():
        return
    result = recover(data.resolve(), projects)
    if not result["unmatched"]:
        store.finish_legacy_recovery()
    logging.getLogger(__name__).info("CodeBuddy receipt recovery: %s", result)


if __name__ == "__main__":
    print(json.dumps(recover(app_paths().data_dir.resolve(), official_projects())))
