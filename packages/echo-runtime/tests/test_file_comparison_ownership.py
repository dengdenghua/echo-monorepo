"""Uploads and comparisons follow the durable owner and generation of a thread."""

import json
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.threads.store import ThreadStateStore
from runtime.safety.auth import principal
from runtime.sensing.gateway.uploads_router import create_uploads_router


@pytest.fixture
def identity(monkeypatch):
    user = SimpleNamespace(actor_id="alice", tenant_id="east")
    monkeypatch.setattr(principal, "resolve_principal", lambda *a, **kw: user)
    return user


@contextmanager
def _instance(root, *, use_workspace=True):
    with ThreadStateStore(
        root / "threads.jsonl", index_enabled=False, search_enabled=False, feedback_enabled=False
    ) as store:
        app = FastAPI()
        app.include_router(
            create_uploads_router(
                thread_store=store,
                workspace_root=root / "workspaces" if use_workspace else None,
                legacy_upload_root=root / "uploads",
            )
        )
        with TestClient(app) as client:
            yield client, store


def _post(client, thread, value):
    return client.post(
        f"/api/threads/{thread}/uploads",
        files={"files": ("sample.json", json.dumps({"value": value}), "application/json")},
    )


def _upload(client, thread, value):
    response = _post(client, thread, value)
    assert response.status_code == 200, response.text
    return response.json()["files"][0]


def _compare(client, thread, a, b):
    return client.post(
        f"/api/threads/{thread}/comparisons",
        json={"client_id": str(uuid4()), "left": a, "right": b, "field": "value"},
    )


def test_cold_instance_authenticates_uploads_and_reviews_without_cache_warmup(tmp_path, identity):
    with _instance(tmp_path) as (a, _), _instance(tmp_path) as (b, cold):
        left = _upload(a, "shared", 3)
        right = _upload(a, "shared", 5)
        assert cold.get("shared") is None
        base = "/api/threads/shared/comparisons"
        assert b.get(base).json() == {"items": []}
        assert b.get("/api/threads/shared/uploads/list").json()["count"] == 2
        assert b.get(left["artifact_url"]).json() == {"value": 3}
        draft = _compare(b, "shared", left["artifact_url"], right["artifact_url"])
        assert draft.status_code == 200, draft.text
        row = draft.json()
        vote = b.post(
            base + "/" + row["id"] + "/decision",
            json={"decision": "approve", "expected_fingerprint": row["fingerprint"]},
        )
        assert vote.status_code == 200
        assert a.get(base + "/" + row["id"] + "/report").status_code == 200
        identity.tenant_id = "west"
        assert b.get(base).status_code == 404
        assert b.get(left["artifact_url"]).status_code == 404
        assert _post(b, "shared", 9).status_code == 404


@pytest.mark.parametrize("actor,tenant", [("bob", "east"), ("alice", "west")])
def test_real_winner_of_thread_creation_is_checked_before_upload(
    tmp_path, identity, monkeypatch, actor, tenant
):
    with _instance(tmp_path) as (a, store), _instance(tmp_path) as (_, peer):
        ensure = store.ensure_thread

        def concurrent_creation(thread, **options):
            peer.ensure_thread(thread, metadata={"owner_actor_id": actor, "tenant_id": tenant})
            return ensure(thread, **options)

        monkeypatch.setattr(store, "ensure_thread", concurrent_creation)
        assert _post(a, "race", 1).status_code == 404
        assert not (tmp_path / "workspaces" / "race").exists()
        identity.actor_id, identity.tenant_id = actor, tenant
        assert a.get("/api/threads/race/uploads/list").json()["count"] == 0


@pytest.mark.parametrize("use_workspace", [True, False])
@pytest.mark.parametrize("replacement", ["alice", "bob"])
def test_same_id_recreation_hides_every_previous_attachment_even_after_restart(
    tmp_path, identity, use_workspace, replacement
):
    base = "/api/threads/reused"
    with (
        _instance(tmp_path, use_workspace=use_workspace) as (client, _),
        _instance(tmp_path, use_workspace=use_workspace) as (other, peer),
    ):
        old = _upload(client, "reused", 1)
        unmarked = Path(old["path"]).parent.parent / "upload-original" / "old.json"
        unmarked.parent.mkdir()
        unmarked.write_bytes(b'{"value": 23}')
        legacy_url = base + "/artifacts/upload-original/old.json"
        assert client.get(legacy_url).status_code == 200
        assert _compare(client, "reused", old["artifact_url"], legacy_url).status_code == 409
        assert peer.delete("reused")
        assert client.get(old["artifact_url"]).status_code == 404
        identity.actor_id = replacement
        fresh = _upload(other, "reused", 7)
        assert client.get(old["artifact_url"]).status_code == 404
        assert client.get(legacy_url).status_code == 404
        if replacement != "alice":
            identity.actor_id = "alice"
            assert client.get(fresh["artifact_url"]).status_code == 404
            assert _post(client, "reused", 4).status_code == 404
            identity.actor_id = replacement

    with _instance(tmp_path, use_workspace=use_workspace) as (client, _):
        assert client.get(base + "/uploads/list").json()["files"][0]["path"] == fresh["path"]
        assert client.get(base + "/uploads/list").json()["count"] == 1
        for url in (
            old["artifact_url"],
            legacy_url,
            base + "/artifacts/" + quote(old["path"], safe=""),
        ):
            assert client.get(url).status_code == 404
            assert client.delete(url.replace("/artifacts/", "/uploads/")).status_code == 404
        assert client.get(base + "/artifacts/sample.json").json() == {"value": 7}
        assert (
            _compare(client, "reused", old["artifact_url"], fresh["artifact_url"]).status_code
            == 409
        )
        second = _upload(client, "reused", 8)
        assert (
            _compare(client, "reused", fresh["artifact_url"], second["artifact_url"]).status_code
            == 200
        )
        assert Path(old["path"]).exists() and unmarked.exists()


def test_long_ids_use_distinct_workspaces_and_only_original_manifest_can_read_legacy(
    tmp_path, identity
):
    prefix = "x" * 64
    first, second = prefix + "-one", prefix + "-two"
    original = tmp_path / "workspaces" / prefix
    (original / "upload").mkdir(parents=True)
    (original / "workspace.json").write_text(json.dumps({"thread_id": first}), encoding="utf-8")
    (original / "upload" / "legacy.json").write_bytes(b'{"value": 42}')
    with _instance(tmp_path) as (client, _):
        left = _upload(client, first, 1)
        assert client.get(f"/api/threads/{first}/artifacts/legacy.json").status_code == 200
        identity.actor_id = "bob"
        right = _upload(client, second, 2)
        assert Path(left["path"]).parents[2] != Path(right["path"]).parents[2]
        assert client.get(f"/api/threads/{second}/artifacts/legacy.json").status_code == 404
        impersonated = left["artifact_url"].replace(first, second)
        assert client.get(impersonated).status_code == 404
        assert _compare(client, second, impersonated, right["artifact_url"]).status_code == 409
        assert client.get(f"/api/threads/{second}/uploads/list").json()["count"] == 1
