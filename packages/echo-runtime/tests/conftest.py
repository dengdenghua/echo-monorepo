"""Pytest fixtures and process-wide isolation for echo-runtime tests."""

from __future__ import annotations

import importlib
import logging
import os
from pathlib import Path

import pytest

# Starlette's TestClient sends ``Host: testserver``. The auth-off Host guard
# (runtime/platform/ui/local_origin_guard.py) trusts only loopback names by
# default, so the harness host is allowlisted for this process instead of
# being special-cased in production code. Set at import so module-scoped
# fixtures that build and call the app are covered too.
_allowed_hosts = [h for h in os.environ.get("ECHO_ALLOWED_HOSTS", "").split(",") if h.strip()]
if "testserver" not in _allowed_hosts:
    os.environ["ECHO_ALLOWED_HOSTS"] = ",".join([*_allowed_hosts, "testserver"])


@pytest.fixture(autouse=True)
def _restore_working_directory():
    """Prevent one test's raw ``os.chdir`` from poisoning later subprocesses."""
    starting_directory = Path.cwd()
    yield
    os.chdir(starting_directory)


@pytest.fixture(autouse=True)
def _isolate_execution_security_environment():
    """Keep deployment/sandbox overrides from leaking across tests."""
    from runtime.safety.sandboxing.sandbox import _reset_process_backend_cache

    _reset_process_backend_cache()
    keys = ("ECHO_DEPLOYMENT_MODE", "ECHO_PROCESS_SANDBOX")
    for key in keys:
        os.environ.pop(key, None)
    yield
    _reset_process_backend_cache()
    for key in keys:
        os.environ.pop(key, None)


@pytest.fixture
def enabled_device_plugin_manifests(monkeypatch):
    """Exercise device behavior with first-party manifests, without host installs."""
    from runtime.tentacle import device_plugins

    plugins_root = Path(__file__).resolve().parents[3] / "extensions" / "codex-plugins"
    monkeypatch.setattr(
        device_plugins,
        "device_plugin_tools_root",
        lambda platform: plugins_root / f"echo-{platform}" / "tool-manifests",
    )


@pytest.fixture
def installed_hub_roles(monkeypatch):
    """Return ``install(*role_ids)`` that marks roles as installed + runnable."""
    from runtime.execution.subagents import market_bridge

    roles: dict[str, market_bridge.MarketIdentity] = {}
    monkeypatch.setattr(market_bridge, "runnable_market_roles", lambda runner=None: roles)

    def install(*role_ids: str) -> dict[str, market_bridge.MarketIdentity]:
        for role_id in role_ids:
            roles[role_id] = market_bridge.MarketIdentity(role_id, role_id, "", "test role")
        return roles

    return install


@pytest.fixture
def bypass_serve_port_guard(monkeypatch):
    """Keep mocked-Uvicorn assembly tests independent of host listeners."""
    import runtime.cli_serve as cli_serve

    monkeypatch.setattr(cli_serve, "_port_held", lambda _host, _port: False)


@pytest.fixture(autouse=True)
def _reset_module_state():
    """Reset process-wide mutable state between tests."""
    from runtime.platform.runtime_policy import identity_filter as _idf

    _idf.set_runtime_lock(None)
    _reset_injection_taint()
    _reset_delegation_budget()
    _reset_subagent_runners()
    yield
    _idf.set_runtime_lock(None)
    _reset_injection_taint()
    _reset_delegation_budget()
    _reset_subagent_runners()
    _reset_singletons()


def _reset_subagent_runners() -> None:
    """Clear the process-wide subagent dispatch globals."""
    from runtime.execution.subagents import set_sub_agent_runner
    from runtime.execution.suckers.ephemeral_agents import set_ephemeral_role_runner

    set_sub_agent_runner(None)
    set_ephemeral_role_runner(None)


@pytest.fixture(autouse=True)
def _isolate_gene_locks(tmp_path, monkeypatch):
    """Give every test a private gene-locks store."""
    from runtime.safety.gene_locks import simple_gate as _sg

    monkeypatch.setattr(_sg, "_store_path", lambda: tmp_path / "gene_locks.json")
    monkeypatch.setattr(_sg, "_CACHED", None)
    monkeypatch.setattr(_sg, "_INTEGRITY_FAILED", None)
    monkeypatch.delenv("ECHO_GENE_LOCKS_MODE", raising=False)
    yield
    _sg._CACHED = None
    _sg._INTEGRITY_FAILED = None


@pytest.fixture(autouse=True)
def _isolate_drift_monitor_state(tmp_path, monkeypatch):
    """Keep durable drift baselines out of the operator's live data dir."""
    monkeypatch.setenv(
        "ECHO_DRIFT_STATE_DIR",
        str(tmp_path / "evolution_drift_state"),
    )


@pytest.fixture(autouse=True)
def _disable_os_keychain(monkeypatch):
    """Keep the suite away from the developer's real OS keychain."""
    from runtime.platform.credentials import secret_store as _ss

    monkeypatch.setenv("ECHO_KEYCHAIN", "off")
    _ss.reset_key_cache_for_tests()
    yield
    _ss.reset_key_cache_for_tests()


@pytest.fixture(autouse=True)
def _protect_live_custom_models():
    """Restore ``data/custom_models.json`` if a test writes the live copy."""
    from runtime.platform.process.paths import app_paths

    try:
        path = app_paths().custom_models_path
        before = path.read_bytes() if path.exists() else None
    except OSError:
        yield
        return
    yield
    try:
        if before is None:
            if path.exists():
                path.unlink()
        elif path.read_bytes() != before:
            path.write_bytes(before)
    except OSError:  # noqa: S110 — cleanup must never fail a test
        pass


def _reset_injection_taint() -> None:
    """Clear the per-thread prompt-injection taint + gate-handled contextvars."""
    try:
        from runtime.safety.validation import prompt_injection as _pi

        _pi.reset_injection_taint()
        _pi.set_injection_gate_handled(False)
    except Exception:  # noqa: BLE001 — never let cleanup break a test
        pass


def _reset_delegation_budget() -> None:
    """Clear per-turn delegation ledgers between tests."""
    try:
        from runtime.execution.suckers import delegation_budget as _db

        _db._TURN_DELEGATIONS.clear()
        _db._TURN_FAILED_FINGERPRINTS.clear()
    except Exception:  # noqa: BLE001 — never let cleanup break a test
        pass


def _reset_singletons() -> None:
    """Drop every process-wide singleton between tests."""
    _log = logging.getLogger(__name__)
    _singletons = (
        ("runtime.platform.process.eventbus", "EventBus"),
        ("runtime.platform.process.state", "StateStore"),
        ("runtime.platform.plugins.plugin_loader", "PluginLoader"),
        ("runtime.platform.budget.usage_pricing", "UsagePricing"),
        ("runtime.safety.evolution.auto_trigger", "EvolutionAutoTrigger"),
        ("runtime.memory.skills_lib.ambient_suggestions_scheduler", "AmbientScheduler"),
        ("runtime.safety.experiments.scheduler", "CamouflageScheduler"),
        ("runtime.safety.recovery.scheduler", "RegenerationScheduler"),
    )
    for mod_path, cls_name in _singletons:
        try:
            mod = importlib.import_module(mod_path)
            cls = getattr(mod, cls_name, None)
            if cls is None:
                continue
            reset = getattr(cls, "reset", None)
            if reset is not None:
                reset()
        except Exception as exc:  # noqa: BLE001 — singleton reset must not fail tests
            _log.debug("singleton reset skipped for %s.%s: %s", mod_path, cls_name, exc)

    try:
        from runtime.platform import service_provider as _sp

        _sp._PROVIDER = None  # noqa: SLF001 — test reset only
    except Exception as exc:  # noqa: BLE001
        _log.debug("service_provider reset skipped: %s", exc)


@pytest.fixture(autouse=True)
def _isolate_subagent_sessions(tmp_path, monkeypatch):
    """Give every test a private subagent session store."""
    from runtime.execution.subagents import sessions as _ss
    from runtime.execution.subagents.governance import reset_governance_store_for_tests

    monkeypatch.setenv("ECHO_SUBAGENT_GOVERNANCE_DB", str(tmp_path / "subagent-governance.db"))
    reset_governance_store_for_tests()
    store = _ss.SubagentSessionStore(base_dir=tmp_path / "subagent_sessions")
    monkeypatch.setattr(_ss, "_default_base_dir", lambda: tmp_path / "subagent_sessions")
    _ss.set_subagent_session_store(store)
    yield
    _ss.set_subagent_session_store(None)
    reset_governance_store_for_tests()
