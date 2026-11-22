"""Tests for DSH-inspired runtime upgrades:
1. TrajectoryLog (SHA-256 chain, JSONL persistence, fork, replay_plan, FastAPI router)
2. ActionVerifier & VerificationCircuitBreaker (silent no-op detection & circuit trip)
3. PluginEffectScope & PluginHub LIFO reversibility on unload and failed-load rollback
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.execution.action_verifier import (
    CompositeActionVerifier,
    FileChangedVerifier,
    FileExistsVerifier,
    JsonKeyVerifier,
    PredicateVerifier,
    VerificationCircuitBreaker,
    file_sha256,
)
from runtime.execution.trajectory import (
    SCHEMA_TRAJECTORY,
    TrajectoryLog,
    _compute_digest,
    create_trajectory_router,
)
from runtime.platform.plugins.plugin_hub import PluginHub
from runtime.platform.plugins.reversibility import PluginEffectScope


# ---------------------------------------------------------------------------
# 1. TrajectoryLog: SHA-256 chain, persistence, fork, replay plan, HTTP routes
# ---------------------------------------------------------------------------


def test_trajectory_chain_persistence_filtering_fork_and_replay(tmp_path: Path) -> None:
    log = TrajectoryLog(storage_dir=tmp_path)

    e1 = log.append("run-1", "turn_start", {"model": "deepseek-chat"}, plugin_source="echo.core")
    e2 = log.append(
        "run-1",
        "tool_call",
        {"call_id": "c1", "tool": "edit_file", "arguments": {"path": "a.py"}},
        plugin_source="echo.fs",
    )
    e3 = log.append(
        "run-1",
        "tool_result",
        {"call_id": "c1", "tool": "edit_file", "error": None},
        plugin_source="echo.fs",
    )
    e4 = log.append(
        "run-1",
        "verification",
        {"call_id": "c1", "status": "verified", "verifier": "file_changed"},
        plugin_source="echo.verifier",
    )
    e5 = log.append("run-1", "turn_end", {"status": "completed"}, plugin_source="echo.core")

    assert [ev.seq for ev in (e1, e2, e3, e4, e5)] == [1, 2, 3, 4, 5]
    assert e1.parent_event_id is None
    assert e2.parent_event_id == e1.event_id

    expected_e2_digest = _compute_digest(
        e1.state_digest,
        seq=2,
        kind="tool_call",
        plugin_source="echo.fs",
        payload={"call_id": "c1", "tool": "edit_file", "arguments": {"path": "a.py"}},
    )
    assert e2.state_digest == expected_e2_digest

    # Reload from JSONL on disk in a new TrajectoryLog instance
    reloaded = TrajectoryLog(storage_dir=tmp_path)
    all_events = reloaded.events("run-1")
    assert [ev.event_id for ev in all_events] == [e1.event_id, e2.event_id, e3.event_id, e4.event_id, e5.event_id]

    fs_only = reloaded.events("run-1", plugin_source="echo.fs")
    assert [ev.kind for ev in fs_only] == ["tool_call", "tool_result"]

    results_only = reloaded.events("run-1", kind="tool_result")
    assert len(results_only) == 1
    assert results_only[0].event_id == e3.event_id

    # Fork from step e3 (excludes verification & turn_end after cutoff)
    fork_id, forked_events = reloaded.fork("run-1", e3.event_id, new_run_id="run-1-fork")
    assert fork_id == "run-1-fork"
    assert [ev.event_id for ev in forked_events] == [e1.event_id, e2.event_id, e3.event_id]
    assert forked_events[-1].state_digest == e3.state_digest

    meta = reloaded.fork_metadata("run-1-fork")
    assert meta is not None
    assert meta["source_run_id"] == "run-1"
    assert meta["from_event_id"] == e3.event_id
    assert meta["copied_events"] == 3

    with pytest.raises(KeyError):
        reloaded.fork("run-1", "evt_missing", new_run_id="run-1-bad")
    with pytest.raises(ValueError):
        reloaded.fork("run-1", e2.event_id, new_run_id="run-1-fork")

    # Replay plan correlation
    plan = reloaded.replay_plan("run-1")
    assert len(plan) == 1
    assert plan[0]["tool"] == "edit_file"
    assert plan[0]["call_id"] == "c1"
    assert plan[0]["result_status"] == "ok"
    assert plan[0]["verified"] == "verified"

    # Forked run had no verification event yet
    fork_plan = reloaded.replay_plan("run-1-fork")
    assert fork_plan[0]["result_status"] == "ok"
    assert fork_plan[0]["verified"] is None


def test_trajectory_router_endpoints(tmp_path: Path) -> None:
    store = TrajectoryLog(storage_dir=tmp_path)
    e1 = store.append("run-http", "turn_start", {"step": 1}, plugin_source="dsh.harness")
    e2 = store.append(
        "run-http",
        "tool_call",
        {"call_id": "call-x", "tool": "run_command", "arguments": {"cmd": "pytest"}},
        plugin_source="dsh.tool",
    )
    store.append(
        "run-http",
        "tool_result",
        {"call_id": "call-x", "tool": "run_command", "error": "exit 1"},
        plugin_source="dsh.tool",
    )

    app = FastAPI()
    app.include_router(create_trajectory_router(log_provider=lambda: store, require_auth=False))
    client = TestClient(app)

    res = client.get("/api/trajectories/run-http", params={"plugin_source": "dsh.tool"})
    assert res.status_code == 200
    body = res.json()
    assert body["schema"] == SCHEMA_TRAJECTORY
    assert len(body["events"]) == 2

    fork_res = client.post(
        "/api/trajectories/run-http/fork",
        json={"from_event_id": e1.event_id, "new_run_id": "run-http-fork"},
    )
    assert fork_res.status_code == 200
    assert fork_res.json()["run_id"] == "run-http-fork"
    assert len(fork_res.json()["events"]) == 1

    plan_res = client.get(
        "/api/trajectories/run-http/replay-plan",
        params={"from_event_id": e2.event_id},
    )
    assert plan_res.status_code == 200
    steps = plan_res.json()["steps"]
    assert len(steps) == 1
    assert steps[0]["result_status"] == "error"

    assert client.post("/api/trajectories/run-http/fork", json={}).status_code == 400
    assert (
        client.post(
            "/api/trajectories/run-http/fork",
            json={"from_event_id": "evt_missing"},
        ).status_code
        == 404
    )
    assert client.get("/api/trajectories/..bad").status_code == 400


# ---------------------------------------------------------------------------
# 2. ActionVerifier & VerificationCircuitBreaker
# ---------------------------------------------------------------------------


def test_action_verifiers_and_silent_noop_detection(tmp_path: Path) -> None:
    target = tmp_path / "artifact.txt"
    missing_check = FileExistsVerifier(target, must_contain="hello", min_bytes=5).verify()
    assert missing_check.status == "not_verified"
    assert missing_check.silent_noop is True

    target.write_text("hi", encoding="utf-8")
    too_small = FileExistsVerifier(target, min_bytes=10).verify()
    assert too_small.status == "not_verified"

    target.write_text("initial content", encoding="utf-8")
    before = file_sha256(target)
    assert before is not None

    # Tool reports ok=True, but disk content did not change -> silent no-op caught
    noop_check = FileChangedVerifier(target, before_digest=before).verify(tool_reported_ok=True)
    assert noop_check.status == "not_verified"
    assert noop_check.verified is False
    assert noop_check.silent_noop is True
    assert noop_check.to_dict()["silent_noop"] is True

    # Real modification -> verified
    target.write_text("updated content with hello", encoding="utf-8")
    changed = FileChangedVerifier(target, before_digest=before).verify(tool_reported_ok=True)
    assert changed.verified is True
    assert changed.silent_noop is False

    json_file = tmp_path / "state.json"
    json_file.write_text("{bad json", encoding="utf-8")
    assert JsonKeyVerifier(json_file, key_path="meta.ready", expected_value=True).verify().status == "not_verified"

    json_file.write_text(json.dumps({"meta": {"ready": False}}), encoding="utf-8")
    assert JsonKeyVerifier(json_file, key_path="meta.ready", expected_value=True).verify().status == "not_verified"

    json_file.write_text(json.dumps({"meta": {"ready": True}}), encoding="utf-8")
    json_ok = JsonKeyVerifier(json_file, key_path="meta.ready", expected_value=True).verify()
    assert json_ok.verified is True

    pred_err = PredicateVerifier(
        "boom",
        lambda: (_ for _ in ()).throw(RuntimeError("probe failed")),
        "healthy probe",
    ).verify()
    assert pred_err.status == "unverified"

    pred_checker = PredicateVerifier("healthy", lambda: True, "healthy probe")
    pred_ok = pred_checker.verify()
    assert pred_ok.verified is True

    composite = CompositeActionVerifier(
        [
            FileExistsVerifier(target, must_contain="hello"),
            JsonKeyVerifier(json_file, key_path="meta.ready", expected_value=True),
            pred_checker,
        ]
    ).verify()
    assert composite.verified is True
    assert composite.evidence["checks"] == ["file_exists", "json_key", "healthy"]


def test_verification_circuit_breaker_trips_and_resets(tmp_path: Path) -> None:
    trips: list[tuple[str, str]] = []
    breaker = VerificationCircuitBreaker(
        max_consecutive_unmet=3,
        on_trip=lambda run_id, res: trips.append((run_id, res.observed)),
    )

    missing = FileExistsVerifier(tmp_path / "never_created.txt").verify(tool_reported_ok=True)
    ok_file = tmp_path / "created.txt"
    ok_file.write_text("ok", encoding="utf-8")
    verified = FileExistsVerifier(ok_file).verify()

    assert breaker.record("run-cb", missing)["tripped"] is False
    assert breaker.record("run-cb", missing)["consecutive_unmet"] == 2
    # Verified check resets consecutive unmet counter
    reset = breaker.record("run-cb", verified)
    assert reset["tripped"] is False
    assert reset["consecutive_unmet"] == 0

    assert breaker.record("run-cb", missing)["tripped"] is False
    assert breaker.record("run-cb", missing)["tripped"] is False
    tripped = breaker.record("run-cb", missing)
    assert tripped["tripped"] is True
    assert tripped["consecutive_unmet"] == 3
    assert trips == [("run-cb", "file missing")]


# ---------------------------------------------------------------------------
# 3. Reversible PluginEffectScope & PluginHub load/unload/rollback
# ---------------------------------------------------------------------------


def test_plugin_effect_scope_lifo_error_isolation_and_idempotency() -> None:
    scope = PluginEffectScope("sample-plugin")
    teardown_log: list[str] = []

    scope.track_tool("search", lambda: teardown_log.append("undo:tool"))
    scope.track_hook("pre_turn", lambda: (_ for _ in ()).throw(RuntimeError("hook cleanup failed")))
    scope.track_route("/x", lambda: teardown_log.append("undo:route"))
    scope.track_service("svc", lambda: teardown_log.append("undo:service"))
    scope.track_disposable("timer", lambda: teardown_log.append("undo:disposable"))

    assert [eff["kind"] for eff in scope.active_effects()] == [
        "tool",
        "hook",
        "route",
        "service",
        "disposable",
    ]

    summary = scope.dispose_all()
    # Strict LIFO order despite middle hook raising
    assert teardown_log == [
        "undo:disposable",
        "undo:service",
        "undo:route",
        "undo:tool",
    ]
    assert summary["reversed"] == 4
    assert len(summary["errors"]) == 1
    assert "hook:pre_turn" in summary["errors"][0]
    assert scope.active_effects() == []

    # Idempotent second call
    second = scope.dispose_all()
    assert second == {"reversed": 0, "errors": []}

    with pytest.raises(RuntimeError, match="already disposed"):
        scope.track_tool("after", lambda: None)


def _write_test_plugin(
    root: Path, name: str, log_file: Path, *, fail_on_load: bool = False
) -> Path:
    plugin_dir = root / name
    plugin_dir.mkdir(parents=True, exist_ok=True)
    (plugin_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                f"name: {name}",
                "version: 0.1.0",
                "description: Reversible plugin test fixture",
                "author: Test",
            ]
        ),
        encoding="utf-8",
    )
    (plugin_dir / "__init__.py").write_text(
        "\n".join(
            [
                "from pathlib import Path",
                "from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin",
                "",
                f"LOG_FILE = Path({str(log_file)!r})",
                "",
                "def _log(msg: str) -> None:",
                '    with LOG_FILE.open("a", encoding="utf-8") as fh:',
                '        fh.write(msg + "\\n")',
                "",
                "class ProbePlugin(ModulePlugin):",
                f"    name = {name!r}",
                '    version = "0.1.0"',
                "",
                "    def on_load(self, ctx: ModuleContext) -> None:",
                '        _log("on_load")',
                "        assert ctx.effect_scope is not None",
                "        ctx.effect_scope.track_tool('probe_tool', lambda: _log('undo:tool'))",
                "        ctx.effect_scope.track_disposable('probe_timer', lambda: _log('undo:timer'))",
                *(
                    ['        raise RuntimeError("injected load failure")']
                    if fail_on_load
                    else []
                ),
            ]
        ),
        encoding="utf-8",
    )
    return plugin_dir


def test_plugin_hub_unwinds_effect_scope_on_unload_and_failed_load(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
    plugins_root = tmp_path / "plugins"
    bundled_root = tmp_path / "bundled"
    plugins_root.mkdir()
    bundled_root.mkdir()

    ok_log = tmp_path / "ok_events.log"
    fail_log = tmp_path / "fail_events.log"
    ok_dir = _write_test_plugin(plugins_root, "reversible_ok_probe", ok_log, fail_on_load=False)
    bad_dir = _write_test_plugin(plugins_root, "reversible_fail_probe", fail_log, fail_on_load=True)

    hub = PluginHub(
        plugin_dir=plugins_root,
        bundled_plugin_dir=bundled_root,
        activation_root=tmp_path / "activation",
        data_root=tmp_path / "data",
    )

    loaded = hub.load("reversible_ok_probe")
    assert loaded is not None
    assert "reversible_ok_probe" in hub._effect_scopes
    assert [e["label"] for e in hub._effect_scopes["reversible_ok_probe"].active_effects()] == [
        "probe_tool",
        "probe_timer",
    ]
    assert ok_log.read_text(encoding="utf-8").splitlines() == ["on_load"]

    # Unload triggers strict LIFO disposal of effect_scope
    assert hub.unload("reversible_ok_probe") is True
    assert "reversible_ok_probe" not in hub._effect_scopes
    assert ok_log.read_text(encoding="utf-8").splitlines() == [
        "on_load",
        "undo:timer",
        "undo:tool",
    ]

    # Failed on_load rolls back registered effects LIFO via _rollback_failed_load
    failed = hub.load("reversible_fail_probe")
    assert failed is None
    assert "reversible_fail_probe" not in hub._effect_scopes
    assert fail_log.read_text(encoding="utf-8").splitlines() == [
        "on_load",
        "undo:timer",
        "undo:tool",
    ]
    assert ok_dir.is_dir() and bad_dir.is_dir()
