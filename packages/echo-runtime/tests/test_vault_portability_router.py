"""Tests for Portable Sovereign Vault (.echovault) export & merge import."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.users import user_store
from runtime.platform.prompts.registry import PromptRegistry
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.automations_store import AutomationsStore
from runtime.sensing.gateway.mcp_router import create_mcp_router
from runtime.sensing.gateway.vault_portability_router import (
    ECHO_VAULT_SCHEMA,
    REDACTED_SENTINEL,
    create_vault_portability_router,
)


def _setup_client(tmp_path: Path, monkeypatch):
    memory_file = tmp_path / "memory.json"
    monkeypatch.setattr(user_store, "_memory_path", lambda _scope=None: memory_file)
    monkeypatch.setattr(
        user_store, "_config_path", lambda _scope=None: tmp_path / "memory-config.json"
    )

    prompts_dir = tmp_path / "prompt_templates"
    prompts_dir.mkdir(parents=True, exist_ok=True)
    (prompts_dir / "daily-review.md").write_text(
        "# Daily Review\nSummarize diffs.", encoding="utf-8"
    )

    automations = AutomationsStore(tmp_path / "automations.json")
    automations.create_automation(
        {"name": "Morning Digest", "prompt": "Summarize overnight logs"},
        scope=None,
    )

    mcp_state = {
        "mcp_servers": {
            "github": {
                "enabled": True,
                "command": "npx",
                "args": ["-y", "@modelcontextprotocol/server-github"],
                "env": {"GITHUB_TOKEN": "ghp_supersecret123", "PUBLIC_FLAG": "yes"},
            }
        }
    }
    appearance_path = tmp_path / "appearance.json"
    appearance_path.write_text(json.dumps({"palette": "ocean"}), encoding="utf-8")

    app = FastAPI()
    app.state.prompt_registry = PromptRegistry(prompts_dir)
    app.include_router(
        create_vault_portability_router(
            prompts_dir=prompts_dir,
            automations_store=automations,
            appearance_path=appearance_path,
            mcp_config_state=mcp_state,
        )
    )
    return TestClient(app), prompts_dir, mcp_state


def test_export_redacts_secrets_by_default_and_can_include_when_requested(
    tmp_path: Path, monkeypatch
) -> None:
    client, _prompts_dir, _mcp_state = _setup_client(tmp_path, monkeypatch)

    resp = client.get("/api/vault/export")
    assert resp.status_code == 200
    vault = resp.json()
    assert vault["schema"] == ECHO_VAULT_SCHEMA
    assert vault["secrets_redacted"] is True
    assert vault["counts"]["prompts"] == 1
    assert vault["counts"]["mcp_servers"] == 1
    assert vault["counts"]["automations"] == 1

    env = vault["sections"]["mcp_servers"]["github"]["env"]
    assert env["GITHUB_TOKEN"] == REDACTED_SENTINEL
    assert env["PUBLIC_FLAG"] == "yes"

    raw_resp = client.get("/api/vault/export?include_secrets=true&download=true")
    assert raw_resp.status_code == 200
    assert 'filename="echo-vault.echovault"' in raw_resp.headers["content-disposition"]
    raw_vault = raw_resp.json()
    assert raw_vault["secrets_redacted"] is False
    assert (
        raw_vault["sections"]["mcp_servers"]["github"]["env"]["GITHUB_TOKEN"]
        == "ghp_supersecret123"
    )


def test_import_dry_run_merge_and_schema_validation(tmp_path: Path, monkeypatch) -> None:
    client, prompts_dir, mcp_state = _setup_client(tmp_path, monkeypatch)

    bad = client.post("/api/vault/import", json={"vault": {"schema": "unknown.v0", "sections": {}}})
    assert bad.status_code == 400

    incoming = {
        "schema": ECHO_VAULT_SCHEMA,
        "sections": {
            "memory": {
                "facts": [
                    {
                        "id": "fact-new-1",
                        "content": "User prefers Ocean palette",
                        "category": "preference",
                    }
                ]
            },
            "prompts": [
                {"filename": "code-audit.md", "content": "# Code Audit\nCheck invariants."}
            ],
            "mcp_servers": {
                "github": {
                    "enabled": True,
                    "env": {"GITHUB_TOKEN": REDACTED_SENTINEL, "PUBLIC_FLAG": "updated"},
                }
            },
            "automations": [{"name": "Evening Backup", "prompt": "Trigger vault snapshot"}],
            "appearance": {"density": "compact"},
        },
    }

    preview_resp = client.post("/api/vault/import", json={"vault": incoming, "dry_run": True})
    assert preview_resp.status_code == 200
    preview = preview_resp.json()["preview"]
    assert preview["memory_facts"] == 1
    assert preview["prompts"] == 1
    assert not (prompts_dir / "code-audit.md").exists()

    apply_resp = client.post("/api/vault/import", json={"vault": incoming, "dry_run": False})
    assert apply_resp.status_code == 200
    imported = apply_resp.json()["imported"]
    assert imported["memory_facts"] == 1
    assert imported["prompts"] == 1
    assert imported["automations"] == 1
    assert (prompts_dir / "code-audit.md").is_file()
    # Redacted token from export must not clobber live secret on host!
    assert mcp_state["mcp_servers"]["github"]["env"]["GITHUB_TOKEN"] == "ghp_supersecret123"
    assert mcp_state["mcp_servers"]["github"]["env"]["PUBLIC_FLAG"] == "updated"


def _import(client: TestClient, sections: dict, *, dry_run: bool = False, headers=None) -> dict:
    response = client.post(
        "/api/vault/import",
        json={"vault": {"schema": ECHO_VAULT_SCHEMA, "sections": sections}, "dry_run": dry_run},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    return response.json()["preview" if dry_run else "imported"]


def test_memory_limit_pins_and_duplicate_imports(tmp_path: Path, monkeypatch) -> None:
    client, _, _ = _setup_client(tmp_path, monkeypatch)
    user_store.write_config({"max_facts": 2})
    user_store.write_memory({"facts": [{"id": "p", "content": "keep", "pinned": True}]})
    sections = {
        "memory": {
            "facts": [
                {"id": "another", "content": "keep."},
                {"id": "new", "content": "added"},
                {"id": "new", "content": "duplicate id"},
                {"id": "full", "content": "overflow"},
            ]
        }
    }
    preview = _import(client, sections, dry_run=True)
    assert preview["memory_available"] == 1
    assert preview["memory_facts"] == 1
    assert preview["memory_duplicates"] == 2
    assert preview["memory_over_capacity"] == 1
    assert len(user_store.read_memory()["facts"]) == 1
    assert _import(client, sections) == preview
    saved = user_store.read_memory()
    assert [item["id"] for item in saved["facts"]] == ["p", "new"]
    assert saved["facts"][0]["pinned"]
    repeated = _import(client, sections)
    assert repeated["memory_facts"] == 0
    assert repeated["memory_over_capacity"] == 1
    assert user_store.read_memory() == saved


def test_preview_rechecked_when_user_fills_last_slot(tmp_path: Path, monkeypatch) -> None:
    client, _, _ = _setup_client(tmp_path, monkeypatch)
    user_store.write_config({"max_facts": 1})
    sections = {"memory": {"facts": [{"content": "incoming"}]}}
    assert _import(client, sections, dry_run=True)["memory_facts"] == 1
    user_store.write_memory({"facts": [{"content": "concurrent local edit"}]})
    applied = _import(client, sections)
    assert applied["memory_facts"] == 0
    assert applied["memory_over_capacity"] == 1
    assert user_store.read_memory()["facts"][0]["content"] == "concurrent local edit"


def test_prompt_conflicts_are_skipped_and_registry_is_refreshed(
    tmp_path: Path, monkeypatch
) -> None:
    client, prompts_dir, _ = _setup_client(tmp_path, monkeypatch)
    registry = client.app.state.prompt_registry
    original = registry.get("daily-review")
    sections = {
        "prompts": [
            {"filename": "daily-review.md", "content": "overwrite"},
            {"filename": "notes.md", "content": "one"},
            {"filename": "notes.md", "content": "two"},
        ]
    }
    preview = _import(client, sections, dry_run=True)
    assert preview["prompts"] == 1 and preview["prompt_conflicts"] == 2
    assert not (prompts_dir / "notes.md").exists()
    assert _import(client, sections) == preview
    assert registry.get("daily-review") == original
    assert registry.get("notes") == "one"
    assert _import(client, sections)["prompt_conflicts"] == 3
    assert (prompts_dir / "notes.md").read_text(encoding="utf-8") == "one"


def test_retry_after_interruption_preserves_applied_sections(tmp_path: Path, monkeypatch) -> None:
    from runtime.sensing.gateway import vault_portability_router as vault

    client, prompts_dir, _ = _setup_client(tmp_path, monkeypatch)
    sections = {
        "memory": {"facts": [{"id": "one", "content": "once"}]},
        "prompts": [{"filename": "later.md", "content": "retry"}],
    }

    def interrupt(*args, **kwargs):
        raise OSError("simulated interruption")

    with monkeypatch.context() as patch:
        patch.setattr(vault, "create_file_exclusive", interrupt)
        with pytest.raises(OSError, match="simulated interruption"):
            _import(client, sections)
    original = user_store.read_memory()
    assert [item["id"] for item in original["facts"]] == ["one"]
    retried = _import(client, sections)
    assert retried["memory_facts"] == 0 and retried["memory_duplicates"] == 1
    assert user_store.read_memory() == original
    assert (prompts_dir / "later.md").read_text(encoding="utf-8") == "retry"


def test_concurrent_prompt_imports_keep_one_winner(tmp_path: Path, monkeypatch) -> None:
    client, prompts_dir, _ = _setup_client(tmp_path, monkeypatch)

    def upload(content: str) -> dict:
        return _import(client, {"prompts": [{"filename": "concurrent.md", "content": content}]})

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(upload, ("first", "second"))
    assert first["prompts"] + second["prompts"] == 1
    assert first["prompt_conflicts"] + second["prompt_conflicts"] == 1
    assert (prompts_dir / "concurrent.md").read_text(encoding="utf-8") == (
        "first" if first["prompts"] else "second"
    )


def test_vault_mcp_roundtrip_uses_settings_tenant(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(user_store, "_memory_path", lambda _scope=None: tmp_path / "memory.json")
    identities = IdentityStore()
    for name, role in (("alice", "operator"), ("bob", "admin"), ("eve", "viewer")):
        identities.add(
            Identity(actor_id=name, roles=(role,), metadata={"tenant_id": name}),
            api_key_plaintext=f"test-{name}",
        )
    config_dir = tmp_path / "mcp-config"
    mcp = create_mcp_router(
        registry=None, config_dir=config_dir, identity_store=identities, require_auth=True
    )
    app = FastAPI()
    app.include_router(mcp.router)
    app.include_router(
        create_vault_portability_router(
            prompts_dir=tmp_path / "prompts",
            automations_store=AutomationsStore(tmp_path / "automations.json"),
            appearance_path=tmp_path / "appearance.json",
            mcp_config_for_tenant=mcp.config_for_tenant,
            identity_store=identities,
            require_auth=True,
        )
    )
    client = TestClient(app)
    alice = {"Authorization": "Bearer test-alice"}
    bob = {"Authorization": "Bearer test-bob"}
    eve = {"Authorization": "Bearer test-eve"}
    payload = {"mcp_servers": {"alice-service": {"enabled": False, "env": {"TOKEN": "test"}}}}
    assert client.put("/api/mcp/config", headers=alice, json=payload).status_code == 200
    exported = client.get("/api/vault/export", headers=alice).json()["sections"]["mcp_servers"]
    assert exported["alice-service"]["env"]["TOKEN"] == REDACTED_SENTINEL
    assert client.get("/api/vault/export", headers=bob).json()["sections"]["mcp_servers"] == {}
    incoming = {"mcp_servers": {"imported": {"enabled": False}}}
    assert _import(client, incoming, dry_run=True, headers=alice)["mcp_servers"] == 1
    assert "imported" not in client.get("/api/mcp/config", headers=alice).json()["mcp_servers"]
    assert _import(client, incoming, headers=alice)["mcp_servers"] == 1
    assert _import(client, incoming, headers=alice)["mcp_servers"] == 0
    settings = client.get("/api/mcp/config", headers=alice).json()["mcp_servers"]
    assert set(settings) == {"alice-service", "imported"}
    assert client.get("/api/mcp/config", headers=bob).json()["mcp_servers"] == {}
    assert _import(client, incoming, headers=eve)["restricted"] == 1
    assert mcp.config_state["mcp_servers"] == {}
    restarted = FastAPI()
    restarted.include_router(
        create_mcp_router(
            registry=None, config_dir=config_dir, identity_store=identities, require_auth=True
        ).router
    )
    after_restart = TestClient(restarted)
    assert after_restart.get("/api/mcp/config", headers=alice).json()["mcp_servers"] == settings
    assert after_restart.get("/api/mcp/config", headers=bob).json()["mcp_servers"] == {}
    saved = list(config_dir.rglob("credentials.v1.json"))
    assert len(saved) == 1
    assert "alice-service" not in saved[0].read_text(encoding="utf-8")


def test_local_mcp_settings_survive_restart_with_startup_config_priority(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setattr(user_store, "_memory_path", lambda _scope=None: tmp_path / "memory.json")
    config_dir = tmp_path / "mcp-config"

    def start(initial=None) -> TestClient:
        mcp = create_mcp_router(registry=None, initial_mcp_servers=initial, config_dir=config_dir)
        app = FastAPI()
        app.include_router(mcp.router)
        app.state.mcp_config_for_tenant = mcp.config_for_tenant
        app.include_router(
            create_vault_portability_router(
                prompts_dir=tmp_path / "prompts",
                automations_store=AutomationsStore(tmp_path / "automations.json"),
                appearance_path=tmp_path / "appearance.json",
            )
        )
        return TestClient(app)

    client = start()
    sections = {"mcp_servers": {"keep": {"enabled": False}, "seed": {"enabled": False}}}
    assert _import(client, sections, dry_run=True)["mcp_servers"] == 2
    assert not config_dir.exists()
    assert _import(client, sections)["mcp_servers"] == 2
    assert (
        client.get("/api/vault/export").json()["sections"]["mcp_servers"] == sections["mcp_servers"]
    )
    restarted = start([SimpleNamespace(name="seed", command="from-config")])
    settings = restarted.get("/api/mcp/config").json()["mcp_servers"]
    assert settings["seed"]["description"] == "from-config"
    assert settings["keep"] == {"enabled": False}
    assert restarted.get("/api/vault/export").json()["sections"]["mcp_servers"] == settings
