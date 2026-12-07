from __future__ import annotations

import json
import types
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from runtime.memory.journal import InMemoryJournal, journal_context  # noqa: E402
from runtime.platform.models import (  # noqa: E402
    ArmId,
    ExecutionResult,
    Step,
    TaskId,
    ToolCall,
    Trajectory,
    TrajectoryOutcome,
)
from runtime.platform.runtime_policy import feature_flags as _ff  # noqa: E402
from runtime.platform.ui import _app_stack  # noqa: E402
from runtime.safety.auth.identity import Identity, IdentityStore  # noqa: E402
from runtime.safety.auth.scope import TenantScope  # noqa: E402
from runtime.safety.evolution.auto_trigger import (  # noqa: E402
    AutoTriggerConfig,
    EvolutionAutoTrigger,
)
from runtime.safety.recovery.scheduler import (  # noqa: E402
    RegenerationScheduler,
    SchedulerConfig,
)
from runtime.sensing.gateway.agents_router import create_agents_router  # noqa: E402


class _FakePlanner:
    def __init__(self) -> None:
        self.rules: list[Any] = []
        self.memories: list[Any] = []

    def update_learned_rules(self, rules: list[Any]) -> None:
        self.rules = list(rules)

    def update_learned_memories(self, memories: list[Any]) -> None:
        self.memories = list(memories)


class _FakeAgentRegistry:
    def __init__(self, *agent_ids: str) -> None:
        self._agent_ids = list(agent_ids)

    def all_ids(self) -> list[str]:
        return list(self._agent_ids)


@pytest.fixture(autouse=True)
def _reset_evolution_singletons() -> Iterator[None]:
    _ff.configure(None)
    _ff.reload()
    EvolutionAutoTrigger.reset()
    RegenerationScheduler.reset()
    yield
    _ff.configure(None)
    _ff.reload()
    EvolutionAutoTrigger.reset()
    RegenerationScheduler.reset()


def _identities() -> IdentityStore:
    identities = IdentityStore()
    identities.add(
        Identity(
            actor_id="ops-a",
            roles=("operator",),
            metadata={"tenant_id": "tenant-a"},
        ),
        api_key_plaintext="sk-ops-a",
    )
    identities.add(
        Identity(
            actor_id="global-admin",
            roles=("admin",),
            metadata={
                "tenant_id": "admin-tenant",
                "scopes": ["evolution:cross_tenant"],
            },
        ),
        api_key_plaintext="sk-global-admin",
    )
    return identities


def test_auto_trigger_persists_settings_and_routes_auto_propose_to_deep_evolve(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    state_path = tmp_path / "data" / "evolution_auto_trigger.json"
    trigger = EvolutionAutoTrigger.get()
    trigger.configure_state_path(state_path)
    trigger._stack = types.SimpleNamespace(config=types.SimpleNamespace(name="coder"))
    trigger._agent_registry = _FakeAgentRegistry("coder")
    trigger._config = AutoTriggerConfig(
        enabled=True,
        evolve_dry_run=True,
        drift_critical_auto_rollback=False,
    )

    from runtime.memory.learning import deep_evolution as deep_evo_mod
    from runtime.safety.evolution import auto_trigger as auto_trigger_mod
    from runtime.safety.evolution import fitness as fitness_mod

    monkeypatch.setattr(auto_trigger_mod, "_has_score_history", lambda _agent_id: True)
    monkeypatch.setattr(
        fitness_mod,
        "compute_fitness",
        lambda _agent_id, _cfg, publish_event=False: types.SimpleNamespace(combined=0.25),
    )

    captured: list[dict[str, Any]] = []

    def _fake_deep_evolve(**kwargs: Any) -> dict[str, Any]:
        captured.append(dict(kwargs))
        return {
            "ok": True,
            "dry_run": kwargs.get("dry_run", True),
            "rounds_run": 1,
            "candidates": [{"candidate_id": "cand_auto_1"}]
            if not kwargs.get("dry_run", True)
            else [],
            "applied": [],
        }

    monkeypatch.setattr(deep_evo_mod, "deep_evolve", _fake_deep_evolve)

    updated = trigger.update_settings(auto_propose_candidates=True, fitness_threshold=0.6)
    assert updated["auto_propose_candidates"] is True
    assert updated["config"]["evolve_dry_run"] is False
    assert state_path.is_file()
    persisted = json.loads(state_path.read_text(encoding="utf-8"))
    assert persisted["auto_propose_candidates"] is True
    assert persisted["fitness_threshold"] == pytest.approx(0.6)

    tick_res = trigger.run_tick_now()
    assert tick_res["ran"] is True
    assert len(captured) == 1
    assert captured[0]["agent_id"] == "coder"
    assert captured[0]["dry_run"] is False
    assert tick_res["status"]["last_evolve"]["candidates_created"] == 1
    assert tick_res["status"]["last_evolve"]["dry_run"] is False

    # Reload into a fresh singleton from disk overrides
    EvolutionAutoTrigger.reset()
    fresh = EvolutionAutoTrigger.get()
    fresh.configure_state_path(state_path)
    overrides = fresh.load_persisted_overrides()
    assert overrides["auto_propose_candidates"] is True
    assert overrides["fitness_threshold"] == pytest.approx(0.6)


def _write_local_scoped_trajectories(journal: InMemoryJournal) -> None:
    with journal_context(tenant_id="local", owner_actor_id="local-user"):
        for _idx in range(3):
            tid = TaskId(uuid4())
            call = ToolCall(caller="coder", sucker_id="edit_file", args={"path": "a.py"})
            journal.write_trajectory(
                Trajectory(
                    task_id=tid,
                    arm_id=ArmId("coder"),
                    strategy_id="react_loop",
                    steps=[
                        Step(
                            step_id=0,
                            node_id="n0",
                            action=call,
                            result=ExecutionResult(
                                call_id=call.call_id,
                                status="failed",
                                output="read before write required",
                                error_type="read_before_write_required",
                            ),
                        )
                    ],
                    outcome=TrajectoryOutcome(success=False),
                )
            )
        for idx in range(2):
            tid = TaskId(uuid4())
            call = ToolCall(caller="coder", sucker_id="read_file", args={"path": f"b{idx}.py"})
            journal.write_trajectory(
                Trajectory(
                    task_id=tid,
                    arm_id=ArmId("coder"),
                    strategy_id="react_loop",
                    steps=[
                        Step(
                            step_id=0,
                            node_id="n0",
                            action=call,
                            result=ExecutionResult(
                                call_id=call.call_id,
                                status="success",
                                output="ok",
                            ),
                        )
                    ],
                    outcome=TrajectoryOutcome(success=True),
                )
            )


def test_regeneration_scheduler_local_single_user_learns_rules_and_respects_require_auth(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    data_dir = tmp_path / "echo-data"
    monkeypatch.setenv("ECHO_DATA_DIR", str(data_dir))
    monkeypatch.setattr(_app_stack.feature_flags, "is_on", lambda _name: True)
    monkeypatch.setattr(_app_stack.feature_flags, "value", lambda _name, default: default)

    # Multi-tenant / require_auth=True MUST stay fail-closed
    auth_cfg = _app_stack._regeneration_scheduler_config(require_auth=True)
    assert auth_cfg.learning_scope is None

    # Local single-user mode (require_auth=False) builds local cross-tenant scope
    local_cfg = _app_stack._regeneration_scheduler_config(require_auth=False)
    assert isinstance(local_cfg.learning_scope, TenantScope)
    assert local_cfg.learning_scope.is_legacy is True
    assert local_cfg.learning_scope.allow_cross_tenant is True

    journal = InMemoryJournal()
    _write_local_scoped_trajectories(journal)
    planner = _FakePlanner()
    sched = RegenerationScheduler.get()
    sched._stack = types.SimpleNamespace(
        journal=journal,
        planner=planner,
        executor=None,
        config=types.SimpleNamespace(name="echo"),
    )
    sched._config = SchedulerConfig(
        interval_sec=600,
        initial_delay_sec=30,
        output_dir=str(data_dir),
        enabled=True,
        learning_scope=local_cfg.learning_scope,
    )

    result = sched.run_tick_now()
    assert result["ran"] is True
    assert result["status"]["learning_scope"]["mode"] == "local_single_user"
    assert len(planner.rules) >= 1
    assert len(planner.memories) >= 1
    assert (data_dir / "learned_rules.json").is_file()

    # Verify /api/regeneration/status reads from data_dir (ECHO_DATA_DIR), not repo/data,
    # and POST /api/regeneration/tick executes a new pass cleanly.
    app = FastAPI()
    app.include_router(
        create_agents_router(
            registry=object(),
            require_auth=False,
            journal=journal,
        )
    )
    client = TestClient(app)

    status_resp = client.get("/api/regeneration/status")
    assert status_resp.status_code == 200
    status_payload = status_resp.json()
    assert status_payload["scheduler"]["tick_count"] == 1
    assert status_payload["learned_rules"] is not None
    assert len(status_payload["learned_rules"]["rules"]) >= 1

    tick_resp = client.post("/api/regeneration/tick")
    assert tick_resp.status_code == 200
    assert tick_resp.json()["ran"] is True
    assert tick_resp.json()["status"]["tick_count"] == 2


def test_auto_trigger_preserves_persisted_config_and_reports_policy_reason_when_background_models_off() -> (
    None
):
    from runtime.platform.config.schema import AgentConfig, ExecutionConfig

    class _PolicyDisabledHost:
        config = AgentConfig(execution=ExecutionConfig(background_model_calls=False))

    trigger = EvolutionAutoTrigger.get()
    trigger.start(
        _PolicyDisabledHost(),
        AutoTriggerConfig(
            enabled=True,
            evolve_dry_run=False,
            fitness_threshold=0.65,
            check_interval_sec=240,
        ),
        agent_registry=_FakeAgentRegistry("coder"),
    )

    st = trigger.status()
    assert st["background_model_calls"] is False
    assert st["running"] is False
    assert st["auto_propose_candidates"] is True
    assert st["config"]["fitness_threshold"] == pytest.approx(0.65)
    assert st["config"]["check_interval_sec"] == 240

    tick = trigger.run_tick_now()
    assert tick["ran"] is False
    assert tick["reason"] == "background_model_policy_disabled"
    assert tick["status"]["auto_propose_candidates"] is True


def test_skill_forge_local_single_user_scope_lands_candidate_in_default_registry(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from runtime.execution.suckers import Skill, SkillRegistry
    from runtime.safety.recovery.skill_forge import SkillForge

    data_dir = tmp_path / "echo-data"
    monkeypatch.setenv("ECHO_DATA_DIR", str(data_dir))

    registry = SkillRegistry()
    registry.register(
        Skill(
            name="source_value",
            description="Source value",
            trusted_source="builtin://source_value",
            handler=lambda value="hello": {"content": value},
        ),
        verify_tests=False,
    )
    registry.register(
        Skill(
            name="uppercase",
            description="Uppercase value",
            trusted_source="builtin://uppercase",
            handler=lambda content="": {"content": content.upper()},
        ),
        verify_tests=False,
    )

    journal = InMemoryJournal()
    with journal_context(tenant_id="local", owner_actor_id="local-user"):
        for _ in range(3):
            first = ToolCall(caller="coder", sucker_id="source_value", args={"value": "hello"})
            second = ToolCall(caller="coder", sucker_id="uppercase", args={"content": "hello"})
            journal.write_trajectory(
                Trajectory(
                    task_id=TaskId(uuid4()),
                    arm_id=ArmId("coder"),
                    strategy_id="react_loop",
                    steps=[
                        Step(
                            step_id=0,
                            node_id="n0",
                            action=first,
                            result=ExecutionResult(
                                call_id=first.call_id,
                                status="success",
                                output={"content": "hello"},
                            ),
                            args_template={"value": "hello"},
                        ),
                        Step(
                            step_id=1,
                            node_id="n1",
                            action=second,
                            result=ExecutionResult(
                                call_id=second.call_id,
                                status="success",
                                output={"content": "HELLO"},
                            ),
                            args_template={"content": "{n0.content}"},
                        ),
                    ],
                    outcome=TrajectoryOutcome(success=True),
                )
            )

    local_scope = TenantScope(
        tenant_id="legacy:local-operator",
        actor_id="local-operator",
        allow_cross_tenant=True,
    )
    report = SkillForge.for_governed_rollout(
        journal=journal,
        registry=registry,
        scope=local_scope,
    ).run()
    assert len(report.evolution_candidates) == 1

    default_registry_path = data_dir / "evolution_candidates.jsonl"
    assert default_registry_path.is_file()
    assert not (data_dir / "tenants").exists()
