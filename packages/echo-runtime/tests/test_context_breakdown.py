"""Contract tests for the composer ring's context segments.

``GET /api/threads/{id}/context-breakdown`` has two possible answers: the
composition of the request the ReAct loop actually assembled (recorded
in-process, measured) and an estimate of the stored messages (always
available, approximate). These tests pin both, and pin that a measured
request is never blended with the estimate — a number matching neither
reading would be worse than either.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.threads import ThreadStateStore
from runtime.platform.models import context_snapshot as snapshot
from runtime.sensing.gateway.context_snapshot import (
    measure_request,
    record_engine_context_usage,
    record_request_context,
    split_system_sections,
)
from runtime.sensing.gateway.thread_state_router import create_thread_state_router


@pytest.fixture(autouse=True)
def _clean_snapshots():
    snapshot.clear_request_context()
    yield
    snapshot.clear_request_context()


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(create_thread_state_router(store=ThreadStateStore()))
    return TestClient(app)


def _thread(client: TestClient, messages: list[dict[str, object]]) -> str:
    created = client.post(
        "/api/threads",
        json={"metadata": {"mode": "chat"}, "values": {"messages": messages}},
    )
    assert created.status_code == 200, created.text
    return created.json()["thread_id"]


class TestSplitSystemSections:
    def test_classifies_each_paragraph_by_its_own_heading(self) -> None:
        prompt = (
            "You are Echo.\n\n"
            "AVAILABLE SKILLS (name · one-liner):\n- web\n\n"
            "RELEVANT LONG-TERM MEMORY:\nthe user prefers rust\n"
        )

        sections = split_system_sections(prompt)

        assert sections["system_prompt"] == "You are Echo."
        assert sections["skills"].startswith("AVAILABLE SKILLS")
        assert sections["memory"].startswith("RELEVANT LONG-TERM MEMORY:")
        # Every non-empty line landed in exactly one bucket.
        remaining = [line for line in prompt.splitlines() if line.strip()]
        for bucket in sections.values():
            for line in bucket.splitlines():
                if line.strip():
                    remaining.remove(line)
        assert remaining == []

    def test_guidance_after_the_catalogue_stays_in_the_system_prompt(self) -> None:
        """A heading must not swallow everything that follows it.

        The assembly appends plan-first guidance and other notes after the
        tool catalogue; charging those to skills would inflate the one row a
        reader is most likely to act on.
        """
        prompt = (
            "base\n\n"
            "可用工具 (skill):\n  - read_file: 读取文件\n\n"
            "PLAN FIRST: write plan.md before executing.\n"
        )

        sections = split_system_sections(prompt)

        assert sections["skills"].startswith("可用工具 (skill):")
        assert "PLAN FIRST" not in sections["skills"]
        assert "PLAN FIRST" in sections["system_prompt"]

    def test_a_prompt_without_markers_is_all_system_prompt(self) -> None:
        sections = split_system_sections("plain instructions")

        assert sections == {"system_prompt": "plain instructions", "skills": "", "memory": ""}

    def test_an_empty_prompt_yields_nothing(self) -> None:
        assert split_system_sections("") == {
            "system_prompt": "",
            "skills": "",
            "memory": "",
        }


class TestMeasureRequest:
    def test_charges_tool_schemas_by_kind(self) -> None:
        tokens = measure_request(
            messages=[{"role": "system", "content": "sys"}],
            tools=[
                {
                    "name": "filesystem_write",
                    "description": "write a file",
                    "input_schema": {"type": "object"},
                },
                {
                    "name": "mcp__github__search",
                    "description": "search code",
                    "input_schema": {"type": "object"},
                },
            ],
        )

        assert tokens["system_prompt"] > 0
        assert tokens["system_tools"] > 0
        assert tokens["mcp_tools"] > 0
        assert tokens["messages"] == 0

    def test_conversation_and_tool_results_land_in_their_own_buckets(self) -> None:
        tokens = measure_request(
            messages=[
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "hello there"},
                {"role": "assistant", "content": "hi"},
                {"role": "tool", "name": "mcp__fs__read", "content": "file body"},
            ],
            tools=[],
        )

        assert tokens["messages"] > 0
        assert tokens["mcp_tools"] > 0

    def test_skill_and_memory_spans_leave_the_system_prompt_bucket(self) -> None:
        tokens = measure_request(
            messages=[
                {
                    "role": "system",
                    "content": (
                        "base\n\nAVAILABLE SKILLS (name · one-liner):\n- web · build pages\n\n"
                        "RELEVANT LONG-TERM MEMORY:\nlikes rust\n"
                    ),
                }
            ],
            tools=[],
        )

        assert tokens["skills"] > 0
        assert tokens["memory"] > 0
        assert tokens["system_prompt"] > 0

    def test_the_react_catalogue_header_counts_as_skills(self) -> None:
        """The ReAct loop heads its catalogue differently from the planner.

        Missing this one silently charged every tool description to the
        system prompt, which is the row a reader least expects to grow.
        """
        tokens = measure_request(
            messages=[
                {
                    "role": "system",
                    "content": (
                        "base\n\n可用工具 (skill):\n  - read_file: 读取文件\n"
                        "  - todo_write: 写清单\n"
                    ),
                }
            ],
            tools=[],
        )

        assert tokens["skills"] > 0


class TestSnapshotStore:
    def test_records_and_reads_back_per_thread(self) -> None:
        record_request_context("trn_a", [{"role": "system", "content": "x"}], [])

        assert snapshot.get_request_context("trn_a")["tokens"]["system_prompt"] > 0
        assert snapshot.get_request_context("trn_b") is None

    def test_a_missing_thread_id_is_not_recorded(self) -> None:
        assert record_request_context("", [{"role": "user", "content": "x"}], []) is None
        assert snapshot.get_request_context("") is None

    def test_the_map_stays_bounded(self) -> None:
        # ``snapshot`` is runtime.platform.models.context_snapshot, which owns
        # the private bound; the gateway module only re-exports the public API.
        for index in range(snapshot._MAX_THREADS + 5):
            record_request_context(f"trn_{index}", [{"role": "user", "content": "x"}], [])

        assert len(snapshot._SNAPSHOTS) == snapshot._MAX_THREADS
        # The oldest entry was the one dropped.
        assert snapshot.get_request_context("trn_0") is None
        assert snapshot.get_request_context(f"trn_{snapshot._MAX_THREADS + 4}") is not None

    def test_reading_a_snapshot_does_not_expose_the_stored_dict(self) -> None:
        record_request_context("trn_a", [{"role": "user", "content": "x" * 80}], [])

        first = snapshot.get_request_context("trn_a")
        first["tokens"]["messages"] = 999_999

        assert snapshot.get_request_context("trn_a")["tokens"]["messages"] != 999_999


class TestContextBreakdownEndpoint:
    def test_estimates_from_stored_messages_without_a_measured_request(self) -> None:
        client = _client()
        thread_id = _thread(
            client,
            messages=[
                {"type": "system", "content": "you are echo"},
                {"type": "human", "content": "how much context is this?"},
            ],
        )

        payload = client.get(f"/api/threads/{thread_id}/context-breakdown").json()

        assert payload["source"] == "estimate"
        assert payload["measured_at"] is None
        keys = {segment["key"] for segment in payload["segments"]}
        assert {"system_prompt", "messages"} <= keys
        assert payload["total_tokens"] == sum(segment["tokens"] for segment in payload["segments"])

    def test_a_measured_request_wins_over_the_estimate(self) -> None:
        client = _client()
        thread_id = _thread(client, messages=[{"type": "human", "content": "x" * 4_000}])
        record_request_context(
            thread_id,
            messages=[{"role": "system", "content": "s" * 400}],
            tools=[
                {
                    "name": "mcp__github__search",
                    "description": "d" * 400,
                    "input_schema": {"type": "object"},
                }
            ],
        )

        payload = client.get(f"/api/threads/{thread_id}/context-breakdown").json()

        assert payload["source"] == "request"
        assert payload["measured_at"] is not None
        by_key = {segment["key"]: segment["tokens"] for segment in payload["segments"]}
        assert by_key["mcp_tools"] > 0
        # The request carried no conversation, so the estimate's messages
        # bucket must not leak into a measured answer.
        assert "messages" not in by_key

    def test_an_unknown_thread_is_a_404(self) -> None:
        client = _client()

        assert client.get("/api/threads/trn_missing/context-breakdown").status_code == 404

    def test_measured_request_exposes_model_window_and_thresholds(self, monkeypatch) -> None:
        monkeypatch.setattr(
            "runtime.platform.models.custom_model_flags.model_context_window",
            lambda _model: None,
        )
        client = _client()
        thread_id = _thread(client, messages=[{"type": "human", "content": "hello"}])
        record_request_context(
            thread_id,
            messages=[{"role": "system", "content": "s" * 200}],
            tools=[],
            model="claude-sonnet-4-5",
        )

        payload = client.get(f"/api/threads/{thread_id}/context-breakdown").json()

        assert payload["model"] == "claude-sonnet-4-5"
        assert payload["context_window"] == 200_000
        assert payload["keep_recent_turns"] == 12
        assert payload["auto_compact_tokens"] == 150_000

    def test_engine_context_usage_persists_measured_window(self) -> None:
        client = _client()
        thread_id = _thread(client, messages=[{"type": "human", "content": "hi"}])
        record_engine_context_usage(
            thread_id,
            32_600,
            context_window=258_400,
            model="gpt-6.2-astra",
        )

        payload = client.get(f"/api/threads/{thread_id}/context-breakdown").json()

        assert payload["source"] == "request"
        assert payload["total_tokens"] == 32_600
        assert payload["context_window"] == 258_400
        assert payload["keep_recent_turns"] == 12


