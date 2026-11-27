"""Round-3 regression tests for engine unification, path guards, lock naming, and storage token fallback."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from runtime.execution.engine_packages.acp_catalog import (
    MANAGED_ACP_SPECS,
    resolve_managed_acp_executable,
)
from runtime.execution.engine_packages.store import EXECUTABLE_ENV, installed_executable
from runtime.execution.engine_packages.versions import IDS
from runtime.execution.engines import EngineId, select_execution_route
from runtime.execution.request import ExecutionResources, ExecutionScope, ExecutionTask
from runtime.execution.suckers import storage_skills
from runtime.platform.io.transactional import path_transaction
from runtime.protocol.items import ExecutionSnapshot, Turn, TurnParams
from runtime.safety.auth.file_safety import check_file_write
from runtime.safety.auth.path_denylist import is_blocked, pop_turn_denylist, push_turn_denylist
from runtime.safety.auth.path_guard import check_path
from runtime.sensing.gateway.realtime_execution import bind_turn_execution


def test_managed_acp_engine_ids_registered_in_store_and_versions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ECHO_ENGINES_DIR", str(tmp_path / "engines"))
    monkeypatch.setenv("ECHO_ENGINES_STRICT", "1")
    for spec_id, spec in MANAGED_ACP_SPECS.items():
        assert spec_id in IDS
        assert EXECUTABLE_ENV.get(spec_id) == spec.env_var
        # Must return None cleanly when absent instead of raising ValueError("unknown engine")
        assert installed_executable(spec_id) is None
        assert resolve_managed_acp_executable(spec_id) is None


@pytest.mark.parametrize(
    "engine_name",
    ["echo", "codex", "opencode", "codebuddy", "antigravity", "dsh", "acp", "gemini"],
)
def test_protocol_and_execution_task_accept_all_eight_engines(
    engine_name: str, tmp_path: Path
) -> None:
    params = TurnParams(threadId="thr_1", executionEngine=engine_name)  # type: ignore[arg-type]
    assert params.execution_engine == engine_name

    snap = ExecutionSnapshot(
        engine=engine_name,  # type: ignore[arg-type]
        driver="test_driver",
        reason="explicit_engine",
        phase="primary",
        invocation=1,
    )
    assert snap.engine == engine_name

    task = ExecutionTask(
        task_id="tsk_1",
        thread_id="thr_1",
        actor_id="usr_1",
        tenant_id="ten_1",
        goal="verify",
        permissions=ExecutionScope(
            mode="chat",
            requested_mode="chat",
            readable_roots=(tmp_path,),
            writable_roots=(),
        ),
        resources=ExecutionResources(token_target=10000, usd_target=1.0, deadline=None),
        execution_engine=engine_name,  # type: ignore[arg-type]
    )
    assert task.execution_engine == engine_name


def test_bind_turn_execution_registers_acp_dsh_antigravity_and_gemini() -> None:
    class _StubLog:
        def iter_events(self):
            return ()

        def execution_handoff(self, *_a, **_kw):
            pass

        def turn_updated(self, *_a, **_kw):
            pass

    class _StubEmitter:
        def is_turn_interrupted(self, _turn_id: str) -> bool:
            return False

        async def notify(self, *_a, **_kw) -> None:
            pass

    for eng in (EngineId.ACP, EngineId.DSH, EngineId.ANTIGRAVITY, EngineId.GEMINI):
        route = select_execution_route(requested_engine=eng)
        assert route.engine is eng
        turn = Turn(
            threadId="thr_test",
            params=TurnParams(threadId="thr_test", executionEngine=eng.value),  # type: ignore[arg-type]
        )
        supervisor = bind_turn_execution(
            SimpleNamespace(),
            turn,
            _StubLog(),
            _StubEmitter(),
            None,
            None,
            route,
        )
        assert supervisor.route.engine is eng


@pytest.mark.skipif(sys.platform != "win32" and os.name != "nt", reason="Windows path semantics")
def test_windows_path_guards_block_ntfs_ads_and_extended_length_prefixes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_home = tmp_path / "home"
    ssh_dir = fake_home / ".ssh"
    ssh_dir.mkdir(parents=True)
    key_file = ssh_dir / "id_rsa"
    key_file.write_text("secret", encoding="utf-8")
    monkeypatch.setenv("USERPROFILE", str(fake_home))
    monkeypatch.setenv("HOME", str(fake_home))

    # Extended-length \\?\ prefix must not bypass sensitive home check or denylist
    win_prefix = "\\\\?\\"
    extended_key = win_prefix + str(key_file)
    verdict = check_path(extended_key)
    assert not verdict.allow
    assert "sensitive_home_path" in verdict.reason

    write_verdict = check_file_write(win_prefix + str(ssh_dir / "authorized_keys"))
    assert not write_verdict.allow

    token = push_turn_denylist([str(tmp_path / "secret_dir")])
    try:
        blocked, _ = is_blocked(win_prefix + str(tmp_path / "secret_dir" / "notes.txt"))
        assert blocked is True
    finally:
        pop_turn_denylist(token)

    # NTFS Alternate Data Streams must be rejected on both read and write
    ads_env = str(tmp_path / ".env::$DATA")
    assert not check_path(ads_env, sandbox_dir=tmp_path).allow
    assert check_path(ads_env, sandbox_dir=tmp_path).reason == "ntfs_alternate_data_stream"
    assert not check_file_write(ads_env).allow
    assert not check_path(str(tmp_path / "CON::$DATA"), sandbox_dir=tmp_path).allow


def test_transactional_dotfile_uses_single_leading_dot_for_lock(tmp_path: Path) -> None:
    scores = tmp_path / ".scores.jsonl"
    with path_transaction(scores) as locked_target:
        locked_target.write_text('{"ok": 1}\n', encoding="utf-8")
    assert (tmp_path / ".scores.jsonl.transaction.lock").exists()
    assert not (tmp_path / "..scores.jsonl.transaction.lock").exists()


def test_storage_token_falls_back_to_octopus_storage_token(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("ECHO_STORAGE_TOKEN", raising=False)
    monkeypatch.setattr(Path, "home", staticmethod(lambda: tmp_path))

    octo_token = tmp_path / ".octopus" / "storage" / "api_token"
    octo_token.parent.mkdir(parents=True)
    octo_token.write_text("octo-fallback-token\n", encoding="utf-8")
    assert storage_skills._storage_token() == "octo-fallback-token"

    echo_token = tmp_path / ".echo" / "storage" / "api_token"
    echo_token.parent.mkdir(parents=True)
    echo_token.write_text("echo-primary-token\n", encoding="utf-8")
    assert storage_skills._storage_token() == "echo-primary-token"
