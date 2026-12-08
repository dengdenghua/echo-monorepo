from __future__ import annotations

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.credentials.vault_store import CredentialVaultStore
from runtime.platform.ui.credential_vault_router import create_credential_vault_router


def test_credential_vault_store_isolates_plaintext_and_scopes_domain(tmp_path: Path) -> None:
    store = CredentialVaultStore(tmp_path / "vault.json")
    entry = store.upsert_entry(
        label="GitHub PAT",
        kind="api_token",
        domain="https://api.github.com/user",
        username="octocat",
        secret="ghp_super_secret_value_123456",
    )

    assert entry["handle"].startswith("vault://github-pat-")
    assert entry["domain"] == "api.github.com"
    assert entry["secret_preview"] == "••••••"
    assert "secret" not in entry
    assert "secret_ciphertext" not in entry

    listed = store.list_entries()
    assert len(listed) == 1
    assert "ghp_super_secret_value_123456" not in str(listed)

    resolved = store.resolve_handle(entry["handle"], domain="api.github.com")
    assert resolved is not None
    assert resolved["secret"] == "ghp_super_secret_value_123456"
    assert resolved["username"] == "octocat"

    with pytest.raises(PermissionError):
        store.resolve_handle(entry["handle"], domain="evil.example.com")

    assert store.delete_entry(entry["id"]) is True
    assert store.list_entries() == []


def test_credential_vault_router_crud_never_leaks_plaintext(tmp_path: Path) -> None:
    store = CredentialVaultStore(tmp_path / "vault.json")
    app = FastAPI()
    app.include_router(create_credential_vault_router(lambda: store))
    client = TestClient(app)

    res = client.post(
        "/api/credentials/vault",
        json={
            "label": "Company Jira",
            "kind": "login",
            "domain": "jira.company.internal",
            "username": "alice@company.internal",
            "secret": "TopSecretPassword!99",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert "TopSecretPassword!99" not in res.text
    assert body["entry"]["secret_preview"] == "••••••"
    entry_id = body["entry"]["id"]

    listed = client.get("/api/credentials/vault")
    assert listed.status_code == 200
    assert len(listed.json()["entries"]) == 1
    assert "TopSecretPassword!99" not in listed.text

    deleted = client.delete(f"/api/credentials/vault/{entry_id}")
    assert deleted.status_code == 200
    assert deleted.json()["entries"] == []
