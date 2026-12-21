"""Workspace turn settings for the isolated realtime evaluations.

Mirror the routing and permission fields of realtime-stream-context.ts and
outbound-context.ts. No profile changes the user's settings, opens a local
workspace outside the test, or answers an interactive approval.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Any

PROFILES = ("legacy", "eve", "project")
_profile: ContextVar[str] = ContextVar("computer_trial_profile", default="legacy")


@contextmanager
def client_profile(name: str) -> Iterator[None]:
    if name not in PROFILES:
        raise ValueError("unknown_trial_profile")
    token = _profile.set(name)
    try:
        yield
    finally:
        _profile.reset(token)


def active_profile() -> str:
    return _profile.get()


def trial_agent() -> str:
    return "echo" if active_profile() == "legacy" else "eve"


def _workspace(root: Path, thread: str, profile: str) -> Path:
    if (
        profile not in PROFILES
        or not thread
        or not all(c.isascii() and (c.isalnum() or c in "-_") for c in thread)
    ):
        raise ValueError("invalid_trial_workspace")
    return root / "socket" / thread


def workspace_output(root: Path, thread: str, profile: str) -> Path:
    """Use a fixture's own path, never an output path supplied in the manifest."""
    folder = _workspace(root, thread, profile)
    if profile == "project":
        return folder / ".echo-work" / thread
    return folder / "output" / "final"


def turn_request(
    root: Path,
    thread: str,
    prompt: str,
    model: str,
) -> dict[str, Any]:
    """Only fixture IDs reach here. Do not accept a cwd from model output."""
    profile = active_profile()
    item: dict[str, Any] = {"type": "text", "text": prompt}
    params: dict[str, Any] = {
        "threadId": thread,
        "input": [item],
        "model": model,
        "sandboxPolicy": {"type": "workspaceWrite", "networkAccess": profile == "legacy"},
    }
    if profile == "legacy":
        item["metadata"] = {"context": {"mode": "task"}, "agent_id": "echo"}
        return params
    # The frontend exercises this exact fixture through useConversationMode,
    # buildRealtimeStreamContext, and buildOutboundMetadataContext.
    fixture = Path(__file__).with_name("computer_client_context.json")
    contexts = json.loads(fixture.read_text(encoding="utf-8"))
    ctx = {**contexts["shared"], **contexts[profile], "model_name": model}
    if profile == "project":
        project = _workspace(root.resolve(), thread, profile)
        if project.resolve() != project:
            raise ValueError("invalid_trial_project")
        project.mkdir(parents=True, exist_ok=True)
        ctx["workspace_path"] = str(project)
        params["cwd"] = str(project)
    item["metadata"] = {"context": ctx}
    params.update(queueIfBusy=True, approvalPolicy="on-request", executionEngine="echo")
    return params
