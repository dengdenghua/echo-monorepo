"""Regression tests for P0/P1 runtime convergence, security, and platform fixes."""

from __future__ import annotations

import importlib
import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock

import pytest


def test_sync_catalog_imports_without_gateway_and_resolves_avatar(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delitem(sys.modules, "runtime.execution.sync_catalog", raising=False)
    monkeypatch.setitem(sys.modules, "runtime.sensing.gateway._agents_helpers", None)
    monkeypatch.setenv("ECHO_AGENTS_ROOT", str(tmp_path))

    sync_catalog = importlib.import_module("runtime.execution.sync_catalog")

    agent_dir = tmp_path / "demo"
    agent_dir.mkdir(parents=True)
    (agent_dir / "avatar.png").write_bytes(b"png")

    url = sync_catalog._resolve_disk_avatar_url("demo")
    assert url == "/api/agents/demo/avatar"


def test_runtime_storage_modules_import_standalone_without_appliance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for mod in (
        "runtime.storage.service",
        "runtime.storage.desktop_provider",
        "runtime.storage.text_documents",
        "runtime.storage._appliance_bridge",
    ):
        monkeypatch.delitem(sys.modules, mod, raising=False)
    monkeypatch.setitem(sys.modules, "appliance", None)
    monkeypatch.setitem(sys.modules, "appliance.files", None)
    monkeypatch.setitem(sys.modules, "appliance.files.manager", None)
    monkeypatch.setitem(sys.modules, "appliance.state_lock", None)

    importlib.import_module("runtime.storage.service")
    importlib.import_module("runtime.storage.desktop_provider")
    importlib.import_module("runtime.storage.text_documents")
    bridge = importlib.import_module("runtime.storage._appliance_bridge")

    with pytest.raises(RuntimeError, match="echo-appliance is required"):
        bridge.get_file_manager_symbols()


def test_managed_rknn_uses_ctypes_util_and_normalizes_lib_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import ctypes.util
    import os

    from runtime.sensing.model_router import managed_rknn

    seen: list[str] = []

    def fake_find_library(name: str) -> str | None:
        seen.append(name)
        return f"/fake/lib{name}.so"

    monkeypatch.setattr(ctypes.util, "find_library", fake_find_library)
    monkeypatch.setattr(os.path, "exists", lambda path: path == "/fake/librga.so")
    paths = managed_rknn._runtime_paths("librga.so")
    assert seen == ["rga"]
    assert "/fake/librga.so" in paths


def test_task_supervisor_overview_filters_in_sql_and_router_caches_by_path(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from runtime.platform.process.paths import app_paths
    from runtime.platform.process.task_supervisor import (
        TaskRunRecord,
        TaskRunStatus,
        TaskSupervisorStore,
    )
    from runtime.sensing.gateway import task_runs_router

    store = TaskSupervisorStore(tmp_path / "task_runs.json")
    store.upsert(TaskRunRecord(task_id="t-alice", owner_id="alice", status=TaskRunStatus.RUNNING))
    store.upsert(TaskRunRecord(task_id="t-bob", owner_id="bob", status=TaskRunStatus.PENDING))
    store.upsert(TaskRunRecord(task_id="t-legacy", owner_id="", status=TaskRunStatus.PAUSED))

    alice_view = store.overview(owner_id="alice", include_unowned=True)
    assert alice_view["total"] == 2
    assert set(alice_view["active_task_ids"]) == {"t-alice", "t-legacy"}

    strict_bob = store.overview(owner_id="bob", include_unowned=False)
    assert strict_bob["total"] == 1
    assert strict_bob["active_task_ids"] == ["t-bob"]

    app = FastAPI()
    app.include_router(task_runs_router.create_task_runs_router())
    client = TestClient(app)

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data-a"))
    TaskSupervisorStore(app_paths().task_runs_path).upsert(
        TaskRunRecord(task_id="t-a", owner_id="alice", status=TaskRunStatus.RUNNING)
    )
    resp_a = client.get("/api/task-runs")
    assert resp_a.status_code == 200
    assert {item["task_id"] for item in resp_a.json()["tasks"]} == {"t-a"}

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data-b"))
    TaskSupervisorStore(app_paths().task_runs_path).upsert(
        TaskRunRecord(task_id="t-b", owner_id="alice", status=TaskRunStatus.RUNNING)
    )
    resp_b = client.get("/api/task-runs")
    assert resp_b.status_code == 200
    assert {item["task_id"] for item in resp_b.json()["tasks"]} == {"t-b"}


def test_cli_serve_exits_0_for_sibling_and_1_for_foreign_holder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from runtime import cli_serve

    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(cli_serve.os, "name", "nt", raising=False)
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda cmd, **_kwargs: MagicMock(
            stdout=(
                "  TCP    127.0.0.1:8000   0.0.0.0:0   LISTENING   4242\n"
                if cmd[0] == "netstat"
                else "C:\\Echo\\.venv\\Scripts\\python.exe -m runtime serve --port 8000\n"
            ),
            returncode=0,
        ),
    )
    assert cli_serve._holder_is_echo(8000) is True

    cfg_path = tmp_path / "echo.yaml"
    cfg_path.write_text("", encoding="utf-8")

    monkeypatch.setattr(cli_serve, "_port_held", lambda _h, _p: True)
    monkeypatch.setattr(cli_serve, "_holder_is_echo", lambda _p: True)
    assert (
        cli_serve.run_serve(config_path=cfg_path, host="127.0.0.1", port=8000, color=False) == 0
    )

    monkeypatch.setattr(cli_serve, "_holder_is_echo", lambda _p: False)
    assert (
        cli_serve.run_serve(config_path=cfg_path, host="127.0.0.1", port=8000, color=False) == 1
    )


def test_workspace_crypto_generates_random_key_and_decrypts_legacy_ciphertext(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cryptography.fernet import Fernet

    from runtime.workspace import crypto

    monkeypatch.delenv("ECHO_WORKSPACE_KEY", raising=False)
    monkeypatch.setenv("ECHO_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(crypto, "_CIPHER_CACHE", None)
    monkeypatch.setattr(crypto, "_CIPHER_KEY_CACHE", None)
    monkeypatch.setattr(crypto, "_MACHINE_ID_CACHE", None)

    legacy_cipher = Fernet(crypto._derive_fernet_key(crypto._machine_id()))
    legacy_token = "ENC:" + legacy_cipher.encrypt(b"legacy-secret-token").decode("ascii")
    legacy_payload = json.dumps({"password": legacy_token})

    fresh = crypto.encrypt_options({"password": "new-secret-token"})
    key_file = tmp_path / ".workspace-key"
    assert key_file.is_file()
    assert crypto.decrypt_options(fresh) == {"password": "new-secret-token"}
    assert crypto.decrypt_options(legacy_payload) == {"password": "legacy-secret-token"}

    err = crypto.WorkspaceCryptoError("workspace_crypto_error", "decryption failed")
    assert err.to_detail() == {"error": "workspace_crypto_error", "hint": "decryption failed"}
