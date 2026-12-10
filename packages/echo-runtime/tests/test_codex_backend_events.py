from __future__ import annotations

import pytest

from runtime.execution.codex_backend.events import (
    CodexEventState,
    translate_notification,
)
from runtime.execution.codex_backend.types import Notification
from runtime.platform.models.provider_errors import (
    MODEL_UNAVAILABLE_MESSAGE,
    OPENCODE_REQUIRED_MESSAGE,
)


def _notification(method: str, **params: object) -> Notification:
    return Notification(method=method, params=params)  # type: ignore[arg-type]


def test_streamed_agent_message_is_not_duplicated_on_completion() -> None:
    state = CodexEventState()

    assert translate_notification(
        _notification(
            "item/agentMessage/delta",
            threadId="thread-1",
            turnId="turn-1",
            itemId="message-1",
            delta="hello",
        ),
        state,
    ) == [{"type": "text_delta", "delta": "hello"}]
    assert translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={"id": "message-1", "type": "agentMessage", "text": "hello"},
        ),
        state,
    ) == [{"type": "react_step_complete"}]


def test_completed_agent_message_recovers_when_delta_was_not_observed() -> None:
    state = CodexEventState()

    assert translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={"id": "message-1", "type": "agentMessage", "text": "final answer"},
        ),
        state,
    ) == [
        {"type": "text_delta", "delta": "final answer"},
        {"type": "react_step_complete"},
    ]


def test_agent_message_phase_routes_commentary_from_first_delta() -> None:
    state = CodexEventState()

    assert (
        translate_notification(
            _notification(
                "item/started",
                threadId="thread-1",
                turnId="turn-1",
                item={
                    "id": "message-1",
                    "type": "agentMessage",
                    "text": "",
                    "phase": "commentary",
                },
            ),
            state,
        )
        == []
    )
    assert (
        translate_notification(
            _notification(
                "item/agentMessage/delta",
                threadId="thread-1",
                turnId="turn-1",
                itemId="message-1",
                delta="",
            ),
            state,
        )
        == []
    )
    assert translate_notification(
        _notification(
            "item/agentMessage/delta",
            threadId="thread-1",
            turnId="turn-1",
            itemId="message-1",
            delta="先检查入口",
        ),
        state,
    ) == [
        {
            "type": "commentary_delta",
            "delta": "先检查入口",
            "public_status": True,
            "start_new_segment": True,
        }
    ]
    assert translate_notification(
        _notification(
            "item/agentMessage/delta",
            threadId="thread-1",
            turnId="turn-1",
            itemId="message-1",
            delta="，再调用工具。",
        ),
        state,
    ) == [
        {
            "type": "commentary_delta",
            "delta": "，再调用工具。",
            "public_status": True,
            "start_new_segment": False,
        }
    ]
    assert translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={
                "id": "message-1",
                "type": "agentMessage",
                "text": "先检查入口，再调用工具。",
                "phase": "commentary",
            },
        ),
        state,
    ) == [{"type": "react_step_complete"}]


def test_agent_message_phase_keeps_final_answer_in_answer_lane() -> None:
    state = CodexEventState()

    assert (
        translate_notification(
            _notification(
                "item/started",
                threadId="thread-1",
                turnId="turn-1",
                item={
                    "id": "message-final",
                    "type": "agentMessage",
                    "text": "",
                    "phase": "final_answer",
                },
            ),
            state,
        )
        == []
    )
    assert translate_notification(
        _notification(
            "item/agentMessage/delta",
            threadId="thread-1",
            turnId="turn-1",
            itemId="message-final",
            delta="最终结论",
        ),
        state,
    ) == [{"type": "text_delta", "delta": "最终结论"}]


def test_completed_commentary_recovers_phase_when_start_and_delta_were_missed() -> None:
    state = CodexEventState()

    assert translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={
                "id": "message-1",
                "type": "agentMessage",
                "text": "继续核对证据。",
                "phase": "commentary",
            },
        ),
        state,
    ) == [
        {
            "type": "commentary_delta",
            "delta": "继续核对证据。",
            "public_status": True,
            "start_new_segment": True,
        },
        {"type": "react_step_complete"},
    ]


def test_command_execution_projects_to_native_tool_lifecycle() -> None:
    state = CodexEventState()
    started = _notification(
        "item/started",
        threadId="thread-1",
        turnId="turn-1",
        item={
            "id": "command-1",
            "type": "commandExecution",
            "command": "pytest -q",
            "cwd": "/workspace",
            "commandActions": [],
            "status": "inProgress",
        },
    )
    completed = _notification(
        "item/completed",
        threadId="thread-1",
        turnId="turn-1",
        item={
            "id": "command-1",
            "type": "commandExecution",
            "command": "pytest -q",
            "cwd": "/workspace",
            "commandActions": [],
            "status": "completed",
            "aggregatedOutput": "12 passed",
            "exitCode": 0,
            "durationMs": 125,
        },
    )

    assert translate_notification(started, state) == [
        {
            "type": "tool_start",
            "tool_name": "exec_shell",
            "tool_call_id": "command-1",
            "input_preview": {
                "command": "pytest -q",
                "cwd": "/workspace",
                "actions": [],
                "process_id": "",
            },
            "public_description": "",
        }
    ]
    assert translate_notification(completed, state) == [
        {
            "type": "tool_end",
            "tool_name": "exec_shell",
            "tool_call_id": "command-1",
            "status": "success",
            "output_preview": "12 passed",
            "duration_ms": 125,
            "exit_code": 0,
        }
    ]


def test_file_change_completion_preserves_paths_diffs_and_operations() -> None:
    state = CodexEventState()

    events = translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={
                "id": "patch-1",
                "type": "fileChange",
                "status": "completed",
                "changes": [
                    {
                        "path": "/workspace/new.py",
                        "kind": {"type": "add"},
                        "diff": "+print('ok')",
                    },
                    {
                        "path": "/workspace/old.py",
                        "kind": {"type": "delete"},
                        "diff": "-pass",
                    },
                ],
            },
        ),
        state,
    )

    assert events[0]["type"] == "tool_start"
    assert events[1]["type"] == "tool_end"
    assert events[1]["file_changes"] == [
        {"path": "/workspace/new.py", "op": "create", "diff": "+print('ok')"},
        {"path": "/workspace/old.py", "op": "delete", "diff": "-pass"},
    ]


def test_turn_and_usage_notifications_preserve_terminal_semantics() -> None:
    state = CodexEventState()

    assert translate_notification(
        _notification(
            "thread/tokenUsage/updated",
            threadId="thread-1",
            turnId="turn-1",
            tokenUsage={"total": {"totalTokens": 42}},
        ),
        state,
    ) == [{"type": "throughput", "usage": {"total": {"totalTokens": 42}}}]
    assert translate_notification(
        _notification(
            "turn/completed",
            threadId="thread-1",
            turn={"id": "turn-1", "status": "interrupted"},
        ),
        state,
    ) == [{"type": "react_cancelled", "reason": "interrupted"}]


def test_unknown_notification_is_ignored_at_protocol_boundary() -> None:
    assert (
        translate_notification(
            _notification("account/rateLimits/updated", opaque={"secret": "not exposed"}),
            CodexEventState(),
        )
        == []
    )


def test_retryable_error_is_status_only_but_terminal_error_fails() -> None:
    state = CodexEventState()

    assert translate_notification(
        _notification(
            "error",
            threadId="thread-1",
            turnId="turn-1",
            message="temporary upstream reset",
            willRetry=True,
        ),
        state,
    ) == [
        {
            "type": "commentary_delta",
            "delta": "当前模型服务遇到暂时性错误，正在自动重试。",
            "public_status": True,
            "start_new_segment": True,
        }
    ]


def test_terminal_error_fails_without_retry() -> None:
    assert translate_notification(
        _notification("error", message="permanent failure", willRetry=False),
        CodexEventState(),
    ) == [
        {
            "type": "react_error",
            "kind": "codex_app_server_error",
            "message": "permanent failure",
        }
    ]


def test_revoked_routing_auth_has_actionable_status_and_terminal_message() -> None:
    error = {"codexErrorInfo": "other", "message": "workspace routing discovery unauthorized (401)"}
    state = CodexEventState()
    pending = translate_notification(_notification("error", error=error, willRetry=True), state)
    assert pending[0]["type"] == "commentary_delta"
    assert "重新授权" in pending[0]["delta"]
    failed = translate_notification(_notification("error", error=error, willRetry=False), state)
    assert failed[0]["type"] == "react_error"
    assert "HTTP 401" in failed[0]["message"]
    assert "重新授权" in failed[0]["message"]
    assert "codexErrorInfo" not in failed[0]["message"]


@pytest.mark.parametrize("public_message", [MODEL_UNAVAILABLE_MESSAGE, OPENCODE_REQUIRED_MESSAGE])
def test_model_error_and_completion_have_plain_public_message(public_message) -> None:
    wrapped = {
        "codexErrorInfo": "other",
        "message": (
            "unexpected status 400 Bad Request: "
            + public_message
            + ", url: http://127.0.0.1:12345/v1/responses"
        ),
    }
    state = CodexEventState()
    error = translate_notification(_notification("error", error=wrapped, willRetry=False), state)
    assert error[0]["message"] == public_message
    completed = translate_notification(
        _notification("turn/completed", turn={"status": "failed", "error": wrapped}), state
    )
    assert completed[0]["success"] is False
    assert completed[0]["completion_receipt"]["message"] == public_message


def test_nested_tool_catalog_error_has_plain_public_message() -> None:
    import json

    from runtime.execution.codex_backend.tool_limits import TOOL_CATALOG_MESSAGE

    wrapped = {
        "additionalDetails": None,
        "codexErrorInfo": "other",
        "message": json.dumps({"error": {"message": "Responses tool catalog is too large"}}),
    }
    events = translate_notification(
        _notification("error", error=wrapped, willRetry=False), CodexEventState()
    )
    assert events[0]["message"] == TOOL_CATALOG_MESSAGE
    events = translate_notification(
        _notification("turn/completed", turn={"status": "failed", "error": wrapped}),
        CodexEventState(),
    )
    assert events[0]["completion_receipt"]["message"] == TOOL_CATALOG_MESSAGE


def test_nested_provider_rejection_shows_only_the_provider_message() -> None:
    import json

    reason = "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account."
    wrapped = {
        "additionalDetails": None,
        "codexErrorInfo": "other",
        "message": json.dumps(
            {
                "type": "error",
                "status": 400,
                "error": {"type": "invalid_request_error", "message": reason},
            }
        ),
    }
    events = translate_notification(
        _notification("error", error=wrapped, willRetry=False), CodexEventState()
    )
    assert events[0]["message"] == reason
    completed = translate_notification(
        _notification("turn/completed", turn={"status": "failed", "error": wrapped}),
        CodexEventState(),
    )
    assert completed[0]["completion_receipt"]["message"] == reason


def test_dynamic_and_mcp_tool_content_items_unwrap_into_readable_previews() -> None:
    import json

    state = CodexEventState()
    read_payload = json.dumps(
        {"path": "pyproject.toml", "lines": 82, "bytes": 2400, "content": "[project]\nname='echo'"}
    )
    events = translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={
                "id": "dyn-1",
                "type": "dynamicToolCall",
                "namespace": "echo",
                "tool": "read_file",
                "status": "completed",
                "contentItems": [{"type": "inputText", "text": read_payload}],
            },
        ),
        state,
    )
    tool_end = [event for event in events if event.get("type") == "tool_end"][0]
    assert tool_end["output_preview"] == "82 lines, 2400 bytes"

    mcp_events = translate_notification(
        _notification(
            "item/completed",
            threadId="thread-1",
            turnId="turn-1",
            item={
                "id": "mcp-1",
                "type": "mcpToolCall",
                "server": "echo",
                "tool": "grep_files",
                "status": "completed",
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"matches": ["a.py", "b.py"]})}]
                },
            },
        ),
        state,
    )
    mcp_end = [event for event in mcp_events if event.get("type") == "tool_end"][0]
    assert mcp_end["output_preview"] == "2 matches"
