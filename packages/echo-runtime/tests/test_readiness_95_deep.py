"""Deep verification tests for Echo AI's 87 -> 95 hardening pillars."""

from __future__ import annotations

import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.adapters.mcp_client.bridge import register_mcp_tools_as_skills
from runtime.adapters.mcp_client.trust import MCPTrustStore, reset_trust_store_for_tests
from runtime.execution.suckers import SkillRegistry
from runtime.memory.threads.compaction import (
    CompactionPolicy,
    compact,
    extract_sticky_facts,
)
from runtime.platform.process.win_job import JobLimits, _create_job
from runtime.protocol.items import AgentMessageItem, ItemStatus, Turn, TurnStatus, UserMessageItem
from runtime.safety.sandboxing.sandbox import SandboxPolicy, _job_limits_for
from runtime.sensing.gateway.mcp_router import create_mcp_router
from tools.eval.harness_eval_suite import run_behavioral_eval


class _Tool:
    def __init__(self, name: str, server: str = "zemax") -> None:
        self.name = name
        self.description = f"tool {name}"
        self.server_name = server


class _Client:
    def __init__(self, tools: list[_Tool]) -> None:
        self._tools = tools

    def list_tools(self) -> list[_Tool]:
        return list(self._tools)

    def call_tool(self, _name: str, _args: object) -> object:
        return {"ok": True}


def test_mcp_trust_empty_approval_allows_and_tofu_pins_on_first_load(tmp_path: Path) -> None:
    store = MCPTrustStore(path=tmp_path / "mcp_trust.json")
    entry = store.approve("zemax", [], note="approved via UI")
    assert entry.approved is True
    assert entry.tool_digest == ""
    assert store.is_approved("zemax", ["a", "b"]) is True

    reg = SkillRegistry()
    registered = register_mcp_tools_as_skills(
        reg,
        _Client([_Tool("a"), _Tool("b")]),
        require_trust=True,
        server_name="zemax",
        trust_store=store,
    )
    assert len(registered) == 2

    # First registration must TOFU-pin the tool digest.
    pinned = store.list_all()[0]
    assert pinned.tool_digest != ""
    assert store.is_approved("zemax", ["a", "b"]) is True
    assert store.is_approved("zemax", ["a", "b", "rogue_tool"]) is False


def test_mcp_trust_endpoint_hot_activates_enabled_server(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.chdir(tmp_path)
    reset_trust_store_for_tests()
    try:
        reg = SkillRegistry()
        mcp = create_mcp_router(registry=reg)
        app = FastAPI()
        app.include_router(mcp.router)
        # Replace real HttpMCPClient with fake client so endpoint test stays offline.
        from runtime.adapters import mcp_client
        from runtime.adapters.mcp_client import client as mcp_client_mod

        class _OfflineHttpClient:
            def __init__(self, _config: object) -> None:
                pass

            def list_tools(self) -> list[_Tool]:
                return [_Tool("trace_ray", server="zemax")]

            def close(self) -> None:
                pass

        monkeypatch.setattr(mcp_client_mod, "HTTP_AVAILABLE", True)
        monkeypatch.setattr(mcp_client, "HttpMCPClient", _OfflineHttpClient)
        client = TestClient(app)

        # Enable server before trusting: trust gate blocks registration (0 skills).
        cfg_resp = client.put(
            "/api/mcp/config",
            json={
                "mcp_servers": {
                    "zemax": {
                        "enabled": True,
                        "transport": "http",
                        "url": "https://mcp.example.test/zemax",
                        "description": "Optics MCP",
                    }
                }
            },
        )
        assert cfg_resp.status_code == 200
        assert cfg_resp.json()["_status"]["zemax"]["registered"] == []

        # Approving trust with empty tool_names must hot-activate the enabled server & TOFU-pin.
        resp = client.post(
            "/api/mcp/trust",
            json={"server_name": "zemax", "tool_names": [], "note": "approved via UI"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["ok"] is True
        assert body["runtime"]["ok"] is True
        assert any(name.endswith("trace_ray") for name in body["runtime"]["registered"])

        revoke_resp = client.delete("/api/mcp/trust/zemax")
        assert revoke_resp.status_code == 200
        assert revoke_resp.json()["ok"] is True
        assert any(
            name.endswith("trace_ray")
            for name in (revoke_resp.json()["runtime"] or {}).get("removed", [])
        )
    finally:
        reset_trust_store_for_tests()


def test_sandbox_policy_job_limits_and_windows_ui_restrictions(tmp_path: Path) -> None:
    policy = SandboxPolicy(workspace=tmp_path)
    limits = _job_limits_for(policy)
    assert isinstance(limits, JobLimits)
    assert limits.kill_on_close is True
    assert limits.job_memory_bytes == 2 * 1024**3
    assert limits.active_processes == 64
    assert limits.restrict_ui is True

    if sys.platform == "win32":
        handle, applied = _create_job(limits)
        try:
            assert handle is not None
            assert applied.restrict_ui is True
        finally:
            if handle is not None:
                import ctypes

                ctypes.WinDLL("kernel32").CloseHandle(handle)


def test_multiline_sticky_facts_survive_30_turn_compaction() -> None:
    msgs = [
        {
            "role": "user",
            "content": (
                "先看下背景上下文\n"
                "必须 使用 pytest 验证所有变更\n"
                "不要 擅自改动数据库表结构"
            ),
        }
    ]
    facts = extract_sticky_facts(msgs)
    assert len(facts) == 2
    assert any("必须 使用 pytest" in f for f in facts)
    assert any("不要 擅自改动数据库表结构" in f for f in facts)

    now = datetime.now(UTC)
    turns = [
        Turn(
            id=f"t_{i}",
            threadId="thr_30",
            status=TurnStatus.COMPLETED,
            startedAt=now,
            completedAt=now,
            items=[
                UserMessageItem(
                    text=(
                        "Prelude line\n必须 保留完整审计轨迹"
                        if i == 2
                        else f"Normal step {i} notes"
                    )
                ),
                AgentMessageItem(text=f"Done {i}", status=ItemStatus.COMPLETED),
            ],
        )
        for i in range(30)
    ]
    res = compact("thr_30", turns, CompactionPolicy(trigger_at=20, keep_recent=8))
    assert res is not None
    text = res.summary_turn.items[0].text
    assert "<sticky-facts>" in text
    assert "保留完整审计轨迹" in text


def test_behavioral_eval_suite_achieves_100_percent_pass_pow_2() -> None:
    summary = run_behavioral_eval(k=2)
    assert len(summary["cases"]) >= 8
    assert summary["aggregate_pass_at_k"] == 1.0
    assert summary["aggregate_pass_pow_k"] == 1.0
    assert summary["all_passed"] is True
