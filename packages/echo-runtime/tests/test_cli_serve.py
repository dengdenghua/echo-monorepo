"""Implementation note."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from runtime.platform.i18n import set_lang

pytestmark = pytest.mark.usefixtures("bypass_serve_port_guard")

# ═══════════════════════════════════════════════════════════
# Implementation note.
# ═══════════════════════════════════════════════════════════


def _write_cfg(
    tmp_path: Path,
    *,
    intel_sources: list[dict] | None = None,
    planner_type: str = "llm",
) -> Path:
    lines = [
        "name: test-serve",
        "planner:",
        f"  type: {planner_type}",
    ]
    if planner_type == "llm":
        lines.append("  model: mock/serve")
        lines.append("  mock_response: '{\"nodes\":[]}'")
    lines.extend(
        [
            "budget:",
            "  max_tokens: 5000",
            "  max_usd: 0.05",
        ]
    )
    if intel_sources:
        lines.append("intel_sources:")
        for s in intel_sources:
            lines.append(f"  - source_id: {s['source_id']}")
            lines.append(f"    query: {s['query']!r}")
            lines.append(f"    max_results: {s.get('max_results', 3)}")
            lines.append(f"    frequency_seconds: {s.get('frequency_seconds', 3600)}")
    path = tmp_path / "cfg.yaml"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


# ═══════════════════════════════════════════════════════════
# Implementation note.
# ═══════════════════════════════════════════════════════════


class TestServeBasics:
    def setup_method(self) -> None:
        set_lang("en")

    def test_commercial_execution_config_requires_hard_backend(self, monkeypatch):
        from runtime.cli_serve import _prepare_execution_security
        from runtime.platform.config import AgentConfig
        from runtime.safety.sandboxing import sandbox as sandbox_mod

        monkeypatch.delenv("ECHO_DEPLOYMENT_MODE", raising=False)
        monkeypatch.delenv("ECHO_PROCESS_SANDBOX", raising=False)
        monkeypatch.setattr(sandbox_mod, "_hard_backend_candidates", lambda _mode: [])

        error, previous = _prepare_execution_security(
            AgentConfig.model_validate({"execution": {"deployment_mode": "commercial"}})
        )

        assert "execution security check failed" in (error or "")
        assert previous == {}
        assert "ECHO_DEPLOYMENT_MODE" not in os.environ

    def test_execution_config_and_environment_conflict_fails_closed(self, monkeypatch):
        from runtime.cli_serve import _prepare_execution_security
        from runtime.platform.config import AgentConfig

        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "local")
        error, previous = _prepare_execution_security(
            AgentConfig.model_validate({"execution": {"deployment_mode": "commercial"}})
        )

        assert "conflicts" in (error or "")
        assert previous == {}

    def test_production_environment_keeps_local_config_in_strict_mode(self, monkeypatch):
        from runtime.cli_serve import _prepare_execution_security
        from runtime.platform.config import AgentConfig
        from runtime.safety.sandboxing import sandbox as sandbox_mod

        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "production")
        monkeypatch.delenv("ECHO_PROCESS_SANDBOX", raising=False)
        monkeypatch.setattr(
            sandbox_mod,
            "resolved_process_backend",
            lambda _mode: object(),
            raising=False,
        )
        error, previous = _prepare_execution_security(
            AgentConfig.model_validate({"execution": {"deployment_mode": "local"}})
        )

        assert error is None
        assert previous["ECHO_DEPLOYMENT_MODE"] == "production"

    def test_commercial_execution_rejects_explicit_soft_sandbox(self, monkeypatch):
        from runtime.cli_serve import _prepare_execution_security
        from runtime.platform.config import AgentConfig

        monkeypatch.delenv("ECHO_DEPLOYMENT_MODE", raising=False)
        monkeypatch.delenv("ECHO_PROCESS_SANDBOX", raising=False)
        error, previous = _prepare_execution_security(
            AgentConfig.model_validate(
                {
                    "execution": {
                        "deployment_mode": "commercial",
                        "process_sandbox": "soft",
                    }
                }
            )
        )

        assert "cannot use a soft/direct" in (error or "")
        assert previous == {}

    def test_serve_starts_and_stops_cleanly(self, tmp_path: Path, monkeypatch, capsys):
        cfg = _write_cfg(tmp_path)

        uvicorn_calls = []

        def fake_run(app, host, port, log_level, ws):
            uvicorn_calls.append({"host": host, "port": port, "ws": ws})

        import uvicorn

        monkeypatch.setattr(uvicorn, "run", fake_run)

        from runtime.cli import run_serve

        rc = run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=9090,
            learn_interval_s=0,
            color=False,
        )
        assert rc == 0
        assert len(uvicorn_calls) == 1
        assert uvicorn_calls[0]["port"] == 9090
        assert uvicorn_calls[0]["ws"] == "websockets-sansio"
        out = capsys.readouterr().out
        assert "http://127.0.0.1:9090" in out

    def test_occupied_port_stands_down_before_runtime_side_effects(
        self,
        tmp_path: Path,
        monkeypatch,
        capsys,
    ):
        import runtime.cli_serve as cli_serve

        prepared: list[object] = []
        monkeypatch.setattr(cli_serve, "_port_held", lambda _host, _port: True)
        monkeypatch.setattr(cli_serve, "_holder_is_echo", lambda _port: True)
        monkeypatch.setattr(
            cli_serve,
            "_prepare_execution_security",
            lambda cfg: prepared.append(cfg) or (None, {}),
        )

        assert (
            cli_serve.run_serve(
                config_path=_write_cfg(tmp_path),
                host="127.0.0.1",
                port=9090,
                learn_interval_s=0,
                color=False,
            )
            == 0
        )
        assert prepared == []
        assert "another echo instance" in capsys.readouterr().err

    def test_serve_wires_the_opt_in_storage_supervisor(self, tmp_path: Path, monkeypatch, capsys):
        """The desktop/local entrypoint is ``serve``, not the legacy ``ui`` command."""
        cfg = _write_cfg(tmp_path)
        calls: list[str] = []

        import uvicorn

        import runtime.platform.ui as ui_module
        from runtime.sensing.gateway import storage_supervisor

        real_create_app = ui_module.create_app

        def app_without_plugin_hub(**kwargs):
            app = real_create_app(**kwargs)
            app.state.plugin_hub = None
            return app

        monkeypatch.setattr(ui_module, "create_app", app_without_plugin_hub)
        monkeypatch.setattr(uvicorn, "run", lambda *args, **kwargs: None)
        monkeypatch.setattr(
            storage_supervisor,
            "maybe_start_storage",
            lambda: calls.append("start") or "already_running",
        )
        monkeypatch.setattr(
            storage_supervisor,
            "start_storage_heartbeat",
            lambda: calls.append("heartbeat"),
        )

        from runtime.cli import run_serve

        assert (
            run_serve(
                config_path=cfg,
                host="127.0.0.1",
                port=9092,
                learn_interval_s=0,
                color=False,
            )
            == 0
        )
        assert calls == ["start", "heartbeat"]
        assert "local knowledge storage: ready" in capsys.readouterr().out

    def test_serve_defers_storage_supervisor_when_plugin_hub_is_active(
        self, tmp_path: Path, monkeypatch, capsys
    ):
        """When PluginHub is attached to the app, serve avoids duplicate storage supervision."""
        cfg = _write_cfg(tmp_path)
        calls: list[str] = []

        import uvicorn

        from runtime.sensing.gateway import storage_supervisor

        monkeypatch.setattr(uvicorn, "run", lambda *args, **kwargs: None)
        monkeypatch.setattr(
            storage_supervisor,
            "maybe_start_storage",
            lambda: calls.append("start") or "already_running",
        )
        monkeypatch.setattr(
            storage_supervisor,
            "start_storage_heartbeat",
            lambda: calls.append("heartbeat"),
        )

        from runtime.cli import run_serve

        assert (
            run_serve(
                config_path=cfg,
                host="127.0.0.1",
                port=9092,
                learn_interval_s=0,
                color=False,
            )
            == 0
        )
        assert calls == []
        assert "local knowledge storage: ready" not in capsys.readouterr().out

    def test_production_environment_never_exposes_local_workspace_access(
        self,
        tmp_path: Path,
        monkeypatch,
    ) -> None:
        from fastapi import FastAPI

        import runtime.cli_serve as cli_serve
        import runtime.platform.ui as ui_module

        cfg = _write_cfg(tmp_path)
        captured: dict[str, object] = {}

        def spy_create_app(**kwargs):
            captured.update(kwargs)
            return FastAPI()

        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", "production")
        monkeypatch.setattr(cli_serve, "_prepare_execution_security", lambda _cfg: (None, {}))
        monkeypatch.setattr(ui_module, "create_app", spy_create_app)
        monkeypatch.setattr("uvicorn.run", lambda *args, **kwargs: None)

        assert (
            cli_serve.run_serve(
                config_path=cfg,
                host="127.0.0.1",
                port=9093,
                learn_interval_s=0,
                color=False,
            )
            == 0
        )
        assert captured["allow_local_workspace_access"] is False

    @pytest.mark.parametrize(
        "desktop,mode,installed",
        [("1", "local", True), (None, "local", False), ("1", "production", False)],
    )
    def test_desktop_owner_token_leaves_the_environment_and_is_gated(
        self,
        tmp_path: Path,
        monkeypatch,
        desktop,
        mode,
        installed,
    ) -> None:
        from fastapi import FastAPI

        import runtime.cli_serve as cli_serve
        import runtime.platform.ui as ui_module
        from runtime.adapters.integrations.local_auth import config as local_auth_config

        token = "Od9-desktop-owner-token-0123456789abcdef"
        seen_at_create_app: list[str | None] = []

        def spy_create_app(**kwargs):
            seen_at_create_app.append(os.environ.get("ECHO_DESKTOP_OWNER_TOKEN"))
            return FastAPI()

        monkeypatch.setenv("ECHO_DESKTOP_OWNER_TOKEN", token)
        if desktop is None:
            monkeypatch.delenv("ECHO_DESKTOP", raising=False)
        else:
            monkeypatch.setenv("ECHO_DESKTOP", desktop)
        monkeypatch.setenv("ECHO_DEPLOYMENT_MODE", mode)
        monkeypatch.setattr(cli_serve, "_prepare_execution_security", lambda _cfg: (None, {}))
        monkeypatch.setattr(ui_module, "create_app", spy_create_app)
        monkeypatch.setattr("uvicorn.run", lambda *args, **kwargs: None)

        try:
            assert (
                cli_serve.run_serve(
                    config_path=_write_cfg(tmp_path),
                    host="127.0.0.1",
                    port=9094,
                    learn_interval_s=0,
                    color=False,
                )
                == 0
            )
            assert seen_at_create_app == [None]
            assert "ECHO_DESKTOP_OWNER_TOKEN" not in os.environ
            assert local_auth_config.desktop_owner_token() == (token if installed else None)
        finally:
            local_auth_config.configure_desktop_owner_token(None)

    def test_missing_config_returns_2(self, tmp_path: Path, capsys):
        from runtime.cli import run_serve

        rc = run_serve(
            config_path=tmp_path / "nonexistent.yaml",
            host="127.0.0.1",
            port=8000,
            learn_interval_s=0,
            color=False,
        )
        assert rc == 2
        assert "config error" in capsys.readouterr().err

    def test_mock_planner_prints_warning_banner(self, tmp_path: Path, monkeypatch, capsys):
        """Accidental ``--config config.example.yaml`` (mock planner)
        must print a red warning at serve start · otherwise users see
        identical mock JSON every turn and can't tell why.
        Regression: 2026-04-24.
        """
        cfg = _write_cfg(tmp_path)  # default uses model=mock/serve
        import uvicorn

        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        rc = run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=9091,
            learn_interval_s=0,
            color=False,
        )
        assert rc == 0
        out = capsys.readouterr().out
        assert "MOCK PLANNER" in out
        assert "mock/serve" in out
        # mock_response='{"nodes":[]}' → "set"
        assert "mock_response=set" in out

    def test_static_planner_does_not_warn(self, tmp_path: Path, monkeypatch, capsys):
        """Static planner ignores ``planner.model`` entirely · the
        mock-planner guard must gate on ``type=='llm'`` to avoid
        false alarms on the default no-LLM dev config (which inherits
        schema default ``model='mock/planner'`` even though it's
        unused).
        """
        cfg = _write_cfg(tmp_path, planner_type="static")
        import uvicorn

        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        rc = run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=9092,
            learn_interval_s=0,
            color=False,
        )
        assert rc == 0
        out = capsys.readouterr().out
        assert "MOCK PLANNER" not in out


# ═══════════════════════════════════════════════════════════
# Implementation note.
# ═══════════════════════════════════════════════════════════


class TestIntelSchedulingIntegration:
    def test_intel_sources_registered_when_web_search_available(self, tmp_path: Path, monkeypatch):
        cfg = _write_cfg(
            tmp_path,
            intel_sources=[
                {"source_id": "s1", "query": "q1", "frequency_seconds": 3600},
                {"source_id": "s2", "query": "q2", "frequency_seconds": 7200},
            ],
        )

        import uvicorn

        from runtime.cli import run_serve

        # Implementation note.
        captured_runner = {}

        def spy_uvicorn_run(app, host, port, log_level, ws):
            # Implementation note.
            # Implementation note.
            # Implementation note.
            pass

        from runtime import scheduler

        real_runner_cls = scheduler.BackgroundRunner

        def capture_runner_cls(*args, **kwargs):
            inst = real_runner_cls(*args, **kwargs)
            captured_runner["runner"] = inst
            return inst

        monkeypatch.setattr(scheduler, "BackgroundRunner", capture_runner_cls)
        monkeypatch.setattr(uvicorn, "run", spy_uvicorn_run)

        run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=0,
            color=False,
        )

        runner = captured_runner["runner"]
        try:
            import httpx  # noqa: F401

            names = runner.task_names()
            assert "intel_s1" in names
            assert "intel_s2" in names
            assert "intelligence_subscriptions" in names
        except ImportError:
            # Implementation note.
            assert runner.task_names() == ["intelligence_subscriptions"]

    def test_learn_interval_registers_reflection_tasks(self, tmp_path: Path, monkeypatch):
        """Implementation note."""
        cfg = _write_cfg(tmp_path, planner_type="llm")

        import uvicorn

        from runtime import scheduler

        captured = {}
        real_cls = scheduler.BackgroundRunner

        def capture(*a, **kw):
            inst = real_cls(*a, **kw)
            captured["r"] = inst
            return inst

        monkeypatch.setattr(scheduler, "BackgroundRunner", capture)
        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=60,
            color=False,
        )
        names = set(captured["r"].task_names())
        # Implementation note.
        for expected in (
            "reflect_rules",
            "reflect_memories",
            "reflect_kg",
            "reflect_recipe",
            "reflect_skill_forge",
        ):
            assert expected in names, f"missing reflection task: {expected}"

    def test_static_planner_uses_workflow_not_llm_reflections(self, tmp_path: Path, monkeypatch):
        """Implementation note."""
        cfg = _write_cfg(tmp_path, planner_type="static")

        import uvicorn

        from runtime import scheduler

        captured = {}
        real_cls = scheduler.BackgroundRunner

        def capture(*a, **kw):
            inst = real_cls(*a, **kw)
            captured["r"] = inst
            return inst

        monkeypatch.setattr(scheduler, "BackgroundRunner", capture)
        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=60,
            color=False,
        )
        names = set(captured["r"].task_names())
        assert "reflect_workflow" in names  # Implementation note.
        assert "reflect_skill_forge" in names  # Implementation note.
        # Implementation note.
        assert "reflect_rules" not in names
        assert "reflect_recipe" not in names


# ═══════════════════════════════════════════════════════════
# Implementation note.
# ═══════════════════════════════════════════════════════════


class TestSharedJournal:
    def test_ui_receives_stack_journal(self, tmp_path: Path, monkeypatch):
        cfg = _write_cfg(tmp_path)

        import uvicorn

        from runtime import ui as ui_module

        captured_app = {}
        real_create = ui_module.create_app

        def spy_create_app(journal_path=None, **kwargs):
            captured_app["journal"] = kwargs.get("journal")
            captured_app["registry"] = kwargs.get("registry")
            captured_app["kernel"] = kwargs.get("kernel")
            return real_create(journal_path=journal_path, **kwargs)

        monkeypatch.setattr(ui_module, "create_app", spy_create_app)
        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=0,
            color=False,
        )
        assert captured_app["journal"] is not None
        assert captured_app["registry"] is not None
        from runtime.kernel import AgentKernel

        assert isinstance(captured_app["kernel"], AgentKernel)

    def test_serve_requires_auth_when_login_config_enabled(
        self,
        tmp_path: Path,
        monkeypatch,
    ):
        cfg = _write_cfg(tmp_path)
        with cfg.open("a", encoding="utf-8") as f:
            f.write(
                "\nlocal_auth:\n"
                "  enabled: true\n"
                "  allow_any_username: true\n"
                "  jwt_secret: 0123456789abcdef0123456789ABCDEF!\n"
            )

        import uvicorn
        from fastapi import FastAPI

        import runtime.platform.ui as ui_module

        captured_app = {}

        def spy_create_app(journal_path=None, **kwargs):
            captured_app.update(kwargs)
            return FastAPI()

        monkeypatch.setattr(ui_module, "create_app", spy_create_app)
        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        rc = run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=0,
            color=False,
        )

        assert rc == 0
        assert captured_app["cocoloop_require_auth"] is True
        assert captured_app["allow_local_workspace_access"] is True

    def test_serve_passes_tentacle_config_to_app(
        self,
        tmp_path: Path,
        monkeypatch,
    ):
        cfg = _write_cfg(tmp_path)
        with cfg.open("a", encoding="utf-8") as f:
            f.write("\ntentacle:\n  enabled: false\n  ws_port: 8877\n")

        import uvicorn
        from fastapi import FastAPI

        import runtime.platform.ui as ui_module

        captured_app = {}

        def spy_create_app(journal_path=None, **kwargs):
            captured_app.update(kwargs)
            return FastAPI()

        monkeypatch.setattr(ui_module, "create_app", spy_create_app)
        monkeypatch.setattr(uvicorn, "run", lambda *a, **kw: None)

        from runtime.cli import run_serve

        rc = run_serve(
            config_path=cfg,
            host="127.0.0.1",
            port=8000,
            learn_interval_s=0,
            color=False,
        )

        assert rc == 0
        assert captured_app["tentacle_enabled"] is False
        assert captured_app["tentacle_ws_port"] == 8877


# ═══════════════════════════════════════════════════════════
# Implementation note.
# ═══════════════════════════════════════════════════════════


class TestCreateAppInjection:
    def test_inject_journal_preserves_existing_events(self, tmp_path: Path):
        from uuid import uuid4

        from fastapi.testclient import TestClient

        from runtime.memory.journal import InMemoryJournal
        from runtime.platform.models import (
            ArmId,
            ExecutionResult,
            Step,
            TaskId,
            ToolCall,
            Trajectory,
            TrajectoryOutcome,
        )
        from runtime.platform.ui import create_app

        j = InMemoryJournal()
        # Implementation note.
        call = ToolCall(caller="arms/x", sucker_id="list_cwd", args={})
        j.write_trajectory(
            Trajectory(
                task_id=TaskId(uuid4()),
                arm_id=ArmId("a"),
                steps=[
                    Step(
                        step_id=0,
                        node_id="n0",
                        action=call,
                        result=ExecutionResult(call_id=call.call_id, status="success"),
                    )
                ],
                outcome=TrajectoryOutcome(success=True),
            )
        )

        app = create_app(journal=j)
        client = TestClient(app)

        r = client.get("/api/journal")
        data = r.json()
        assert data["total"] >= 1  # Implementation note.
        assert "trajectory" in data["counts"]

    def test_inject_registry_respected(self):
        from fastapi.testclient import TestClient

        from runtime.execution.suckers import Skill, SkillRegistry
        from runtime.platform.ui import create_app

        # Implementation note.
        reg = SkillRegistry()
        reg.register(
            Skill(
                name="custom_probe",
                trusted_source="skill://test/custom_probe",
                handler=lambda **kw: {"ok": True},
            ),
            verify_tests=False,
        )
        app = create_app(registry=reg)
        client = TestClient(app)

        r = client.get("/api/skills")
        names = {s["name"] for s in r.json()["skills"]}
        # Custom-injected skill must be present. Note: ``create_app``
        # also pulls in market prompt skills via ``_register_public_prompt_skills``
        # at agent_world_router mount time, so the registry has the
        # injected skill PLUS whatever's on disk under all_skills/.
        # The contract here is "inject was respected" → custom_probe is
        # in the resulting registry; not "no other skills exist".
        assert "custom_probe" in names


class TestCronImDelivery:
    """Audit T-15: cron completion notices reach the live ChannelManager."""

    def test_cron_deliver_uses_populated_channel_holder(self, monkeypatch) -> None:
        import runtime.cli_serve as cli_serve

        captured: dict = {}

        class _FakeRunner:
            def add_periodic(self, name, *, interval_s, callback, jitter_s, run_on_start):
                captured["callback"] = callback

        class _FakeCM:
            def __init__(self):
                self.calls: list[tuple] = []

            def has(self, channel_id: str) -> bool:
                return channel_id == "c1"

            def deliver_cron_result(self, channel_id, thread_id, text):
                self.calls.append((channel_id, thread_id, text))

        monkeypatch.setenv("ECHO_CRON_EXECUTOR", "1")
        monkeypatch.setenv("ECHO_CRON_EXECUTOR_POLL_SECONDS", "30")

        import threading

        ran = threading.Event()

        def _fake_run_due(deliver=None, stop_event=None, **_kwargs):
            try:
                deliver(
                    {
                        "name": "job",
                        "channel_id": "c1",
                        "thread_id": "th1",
                        "output_excerpt": "done",
                        "status": "ok",
                    }
                )
            finally:
                ran.set()

        import runtime.execution.cron_executor as cron_exec

        monkeypatch.setattr(cron_exec, "run_due_cron_jobs", _fake_run_due)

        cm = _FakeCM()
        holder: list = []
        cli_serve.register_cron_executor_task(_FakeRunner(), holder)
        # Ticks are dispatched to a background cron worker (audit T-11), so
        # wait for each tick to actually run before asserting.
        captured["callback"]()
        assert ran.wait(5), "first tick never ran"
        # Before the manager is published the tick's delivery is a no-op.
        assert cm.calls == []
        # Publish the manager (serve does this after construction) -> delivery flows.
        holder.append(cm)
        ran.clear()
        captured["callback"]()
        assert ran.wait(5), "second tick never ran"
        assert cm.calls == [("c1", "th1", "[章鱼助手 · 定时订阅] job\n状态：ok\ndone")]


class TestCronSchedulerDecoupling:
    """Audit T-11/R-05: cron subprocess waits run off the shared scheduler."""

    def test_cron_tick_does_not_block_scheduler_thread(self, monkeypatch) -> None:
        import threading
        import time

        import runtime.cli_serve as cli_serve

        captured: dict = {}

        class _FakeRunner:
            def add_periodic(self, name, *, interval_s, callback, jitter_s, run_on_start):
                captured["callback"] = callback

        monkeypatch.setenv("ECHO_CRON_EXECUTOR", "1")
        monkeypatch.setenv("ECHO_CRON_EXECUTOR_POLL_SECONDS", "30")

        calls = []
        started = threading.Event()
        release = threading.Event()

        def _blocking_tick(deliver=None, stop_event=None, **_kwargs):
            calls.append("start")
            started.set()
            release.wait(10)
            calls.append("end")

        import runtime.execution.cron_executor as cron_exec

        monkeypatch.setattr(cron_exec, "run_due_cron_jobs", _blocking_tick)

        cli_serve.register_cron_executor_task(_FakeRunner(), [])
        tick = captured["callback"]

        # First tick: dispatch is async — the scheduler thread must NOT wait.
        t0 = time.monotonic()
        tick()
        assert time.monotonic() - t0 < 2.0, "tick blocked the scheduler thread"
        assert started.wait(5), "tick never started on the cron worker"

        # Overlap guard: a second tick while the first is draining is a no-op.
        tick()
        time.sleep(0.2)
        assert calls.count("start") == 1, "overlapping tick was submitted"

        release.set()
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline and "end" not in calls:
            time.sleep(0.05)
        assert "end" in calls

    def test_shutdown_callback_drains_dedicated_cron_pool(self, monkeypatch) -> None:
        import threading

        import runtime.cli_serve as cli_serve

        captured: dict = {}

        class _FakeRunner:
            def add_periodic(self, name, *, interval_s, callback, jitter_s, run_on_start):
                captured["callback"] = callback

        started = threading.Event()
        stopped = threading.Event()

        def _cooperative_tick(deliver=None, stop_event=None, **_kwargs):
            started.set()
            assert stop_event is not None
            assert stop_event.wait(5), "shutdown signal never reached cron executor"
            stopped.set()

        import runtime.execution.cron_executor as cron_exec

        monkeypatch.setattr(cron_exec, "run_due_cron_jobs", _cooperative_tick)
        shutdown_callbacks = []
        cli_serve.register_cron_executor_task(
            _FakeRunner(),
            [],
            shutdown_callbacks=shutdown_callbacks,
        )

        captured["callback"]()
        assert started.wait(5), "cron worker never started"
        assert len(shutdown_callbacks) == 1
        shutdown_callbacks[0]()
        assert stopped.wait(1), "cron worker outlived shutdown callback"

        # Idempotent lifespan + CLI-finally invocation, and no post-stop submit.
        shutdown_callbacks[0]()
        captured["callback"]()


class TestCronTenantScope:
    """The serve scheduler is the trusted global cron caller.

    Without ``allow_cross_tenant=True`` the executor filters out every owned
    job, so a tenant's schedule never fires and its crashed run is never
    reclaimed — only legacy-unowned rows would ever run.
    """

    def test_tick_and_startup_sweep_cover_every_tenant(self, monkeypatch) -> None:
        import threading

        import runtime.cli_serve as cli_serve
        import runtime.execution.cron_executor as cron_exec

        captured: dict = {}

        class _FakeRunner:
            def add_periodic(self, name, *, interval_s, callback, jitter_s, run_on_start):
                captured["callback"] = callback

        monkeypatch.setenv("ECHO_CRON_EXECUTOR", "1")
        monkeypatch.setenv("ECHO_CRON_EXECUTOR_POLL_SECONDS", "30")

        recover_kwargs: list[dict] = []
        tick_kwargs: list[dict] = []
        ran = threading.Event()

        def _fake_recover(*_args, **kwargs):
            recover_kwargs.append(kwargs)
            return {"ok": True, "interrupted": 0, "jobs": []}

        def _fake_run_due(**kwargs):
            tick_kwargs.append(kwargs)
            ran.set()

        monkeypatch.setattr(cron_exec, "recover_interrupted_cron_jobs", _fake_recover)
        monkeypatch.setattr(cron_exec, "run_due_cron_jobs", _fake_run_due)

        cli_serve.register_cron_executor_task(_FakeRunner(), [])
        captured["callback"]()
        assert ran.wait(5), "tick never ran"

        assert [kw.get("allow_cross_tenant") for kw in recover_kwargs] == [True]
        assert [kw.get("allow_cross_tenant") for kw in tick_kwargs] == [True]
