from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from runtime.core.cerebrum._react_context_helpers import _compress_context
from runtime.core.cerebrum._react_micro_compaction import micro_compact_messages
from runtime.core.cerebrum.react_context import _git_status_summary
from runtime.platform.models.llm import Message


def test_git_status_summary_reports_branch_counts(monkeypatch: Any, tmp_path: Path) -> None:
    (tmp_path / ".git").mkdir()
    calls: list[list[str]] = []

    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        calls.append(cmd)
        if cmd[-2:] == ["branch", "--show-current"]:
            return subprocess.CompletedProcess(cmd, 0, stdout="feature/agent\n", stderr="")
        if cmd[-2:] == ["status", "--porcelain"]:
            return subprocess.CompletedProcess(
                cmd,
                0,
                stdout=" M runtime/foo.py\n?? tests/test_foo.py\nA  new.py\n",
                stderr="",
            )
        if "--left-right" in cmd:
            return subprocess.CompletedProcess(cmd, 0, stdout="2\t1\n", stderr="")
        if cmd[-2:] == ["-1", "--pretty=format:%h %s"]:
            return subprocess.CompletedProcess(
                cmd,
                0,
                stdout="abc1234 fix: agent guard\n",
                stderr="",
            )
        raise AssertionError(f"unexpected command: {cmd}")

    monkeypatch.setattr(subprocess, "run", fake_run)

    summary = _git_status_summary(str(tmp_path))

    assert (
        summary
        == 'branch=feature/agent modified=2 untracked=1 ahead=1 behind=2 last="abc1234 fix: agent guard"'
    )
    assert calls


def test_git_status_summary_returns_empty_outside_repo(monkeypatch: Any, tmp_path: Path) -> None:
    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(cmd, 128, stdout="", stderr="not a git repo")

    monkeypatch.setattr(subprocess, "run", fake_run)

    assert _git_status_summary(str(tmp_path)) == ""


def test_micro_compact_folds_duplicate_reads_and_prunes_stale_outputs() -> None:
    old_file_body = "line\n" * 120  # > 500 chars
    huge_tool_output = "output row\n" * 200  # > 2000 chars
    messages = [
        Message(role="system", content="system prompt"),
        Message(
            role="assistant",
            content=[
                {
                    "type": "tool_use",
                    "id": "call_r1",
                    "name": "read_file",
                    "input": {"path": "src/app.py"},
                }
            ],
        ),
        Message(
            role="user",
            content=[{"type": "tool_result", "tool_use_id": "call_r1", "content": old_file_body}],
        ),
        Message(
            role="user",
            content=[
                {"type": "tool_result", "tool_use_id": "call_huge", "content": huge_tool_output}
            ],
        ),
        # Tail window (8+ messages so earlier indices fall outside protect_tail=8)
        Message(role="user", content="step 1"),
        Message(role="assistant", content="ack 1"),
        Message(role="user", content="step 2"),
        Message(role="assistant", content="ack 2"),
        Message(
            role="assistant",
            content=[
                {
                    "type": "tool_use",
                    "id": "call_r2",
                    "name": "read_file",
                    "input": {"path": "src/app.py"},
                }
            ],
        ),
        Message(
            role="user",
            content=[
                {"type": "tool_result", "tool_use_id": "call_r2", "content": "fresh file contents"}
            ],
        ),
        Message(role="user", content="step 3"),
        Message(role="assistant", content="ack 3"),
    ]

    compacted, saved_chars = micro_compact_messages(messages, protect_tail=8)
    assert saved_chars > 0
    assert "[Superseded read of src/app.py" in compacted[2].content[0]["content"]
    assert "truncated from older tool output" in compacted[3].content[0]["content"]
    # Protected tail latest read remains verbatim.
    assert compacted[9].content[0]["content"] == "fresh file contents"


def test_compress_context_stops_after_micro_compaction_when_budget_met() -> None:
    class _FailIfCalledRouter:
        def call(self, *args: Any, **kwargs: Any) -> Any:
            raise AssertionError("L3 LLM summariser should not be called when L1/L2 fits")

    huge_stale = "data " * 600  # ~3000 chars (~750 tokens)
    messages = [
        Message(role="system", content="sys"),
        Message(
            role="user",
            content=[{"type": "tool_result", "tool_use_id": "call_big", "content": huge_stale}],
        ),
        *[
            Message(role="user" if i % 2 == 0 else "assistant", content=f"msg {i}")
            for i in range(14)
        ],
    ]
    # Budget tight enough to exceed before micro-compaction, comfortably under after L1 pruning.
    result = _compress_context(
        messages,
        max_tokens=400,
        router=_FailIfCalledRouter(),
        model="stub",
        is_code_mode=False,
    )
    assert len(result) == len(messages)
    assert "truncated from older tool output" in result[1].content[0]["content"]
