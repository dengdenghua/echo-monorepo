"""Authorized HTTP file writes wake only current workspace readers."""

import hashlib
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from runtime.platform.io.lease import LeaseStore
from runtime.platform.process.invalidation_feed import InvalidationFeed
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.fs_router import create_fs_router
from runtime.sensing.gateway.workspace_api_router import create_workspace_api_router
from runtime.sensing.server.mount_backend import LocalMountBackend, MountBackendRegistry
from runtime.workspace.store import WorkspaceStore


@pytest.fixture
def workspace_app(tmp_path):
    mount = tmp_path / "mount"
    mount.mkdir()
    store = WorkspaceStore(tmp_path / "workspaces.db")
    workspace = store.create_workspace(
        name="Shared",
        mount_type="local",
        mount_target=str(mount),
        owner_id="alice",
        tenant_id="tenant-a",
        workspace_id="workspace-a",
    )
    store.add_member(workspace.id, "bob", role="viewer")
    store.add_member(workspace.id, "outsider", role="editor")
    identities = IdentityStore()
    for actor, tenant in (
        ("alice", "tenant-a"),
        ("bob", "tenant-a"),
        ("outsider", "tenant-b"),
        ("nonmember", "tenant-a"),
    ):
        identities.add(
            Identity(actor_id=actor, metadata={"tenant_id": tenant}),
            api_key_plaintext=f"key-{actor}",
        )
    registry = MountBackendRegistry()
    registry.register("local", LocalMountBackend)
    feed = InvalidationFeed("workspace:changed", scoped=True)
    app = FastAPI()
    leases = LeaseStore(tmp_path / "leases.db")
    app.include_router(
        create_workspace_api_router(
            identity_store=identities,
            require_auth=True,
            workspace_store=store,
            registry=registry,
            file_updates=feed,
            lease_store=leases,
        )
    )
    app.include_router(
        create_fs_router(
            identity_store=identities,
            require_auth=True,
            workspace_store=store,
            mount_registry=registry,
            file_updates=feed,
            lease_store=leases,
        )
    )
    with TestClient(app) as client:
        yield client, store, feed, mount, identities


def test_real_write_notifies_viewer_after_file_commit_without_path_or_content(workspace_app):
    client, _, _, mount, _ = workspace_app
    with client.websocket_connect(
        "/api/fs/workspaces/workspace-a/updates", headers={"Authorization": "Bearer key-bob"}
    ) as socket:
        assert socket.receive_json() == {"type": "workspace:ready", "workspace_id": "workspace-a"}
        written = client.post(
            "/api/fs/write",
            headers={"Authorization": "Bearer key-alice"},
            json={
                "path": "workspace-a:/result.txt",
                "content": "private source",
                "thread_id": "spoofed-other-thread",
            },
        )
        assert written.status_code == 200, written.text
        assert socket.receive_json() == {"type": "workspace:update", "workspace_id": "workspace-a"}
        assert (mount / "result.txt").read_text() == "private source"
        read = client.get(
            "/api/fs/read",
            headers={"Authorization": "Bearer key-bob"},
            params={"path": "workspace-a:/result.txt"},
        )
        assert read.status_code == 200
        assert read.json()["content"] == "private source"


@pytest.fixture
def collaboration(workspace_app, monkeypatch):
    from runtime.platform import feature_flags

    monkeypatch.setattr(feature_flags, "is_on", lambda name: name == "ui.remote_workspace")
    return workspace_app


_ALICE = {"Authorization": "Bearer key-alice"}
_BOB = {"Authorization": "Bearer key-bob"}
_WS = "/api/workspaces/workspace-a"


@pytest.mark.parametrize("explicit", [True, False])
def test_editor_sees_operator_lease_and_holder_receives_takeover_request(collaboration, explicit):
    client, store, _, mount, identities = collaboration
    store.add_member("workspace-a", "bob", role="editor")
    identities.set_roles("alice", ("admin",))
    path = "workspace-a:/notes.md"
    with client.websocket_connect(
        "/api/fs/workspaces/workspace-a/updates", headers=_ALICE
    ) as socket:
        assert socket.receive_json()["type"] == "workspace:ready"
        if explicit:
            claim = client.post(
                f"{_WS}/lease",
                headers=_ALICE,
                json={"file_path": "/notes.md", "holder_id": "alice"},
            )
        else:
            claim = client.post(
                "/api/fs/write", headers=_ALICE, json={"path": path, "content": "original"}
            )
        assert claim.status_code == 200, claim.text
        assert socket.receive_json()["type"] == "workspace:update"
        (lease,) = client.get(f"{_WS}/leases", headers=_BOB).json()["leases"]
        assert lease["tenant_id"] == "tenant-a"
        assert lease["holder_id"] == "alice"
        assert lease["takeover_requested_by"] is None
        denied = client.post("/api/fs/write", headers=_BOB, json={"path": path, "content": "no"})
        assert denied.status_code == 409
        assert denied.json()["detail"]["lease_id"] == lease["lease_id"]
        assert denied.json()["detail"]["error"] == "lease_conflict"
        url = f"{_WS}/lease/{lease['lease_id']}"
        result = client.post(f"{url}/takeover", headers=_BOB)
        assert result.status_code == 200, result.text
        assert socket.receive_json() == {"type": "workspace:update", "workspace_id": "workspace-a"}
        (pending,) = client.get(f"{_WS}/leases", headers=_ALICE).json()["leases"]
        assert pending == {**lease, "takeover_requested_by": "bob"}
        assert client.delete(url, headers=_BOB).status_code == 403
        assert client.delete(url, headers=_ALICE).status_code == 200
        assert socket.receive_json()["type"] == "workspace:update"
        assert client.post(f"{url}/takeover", headers=_BOB).status_code == 404
        written = client.post("/api/fs/write", headers=_BOB, json={"path": path, "content": "ok"})
        assert written.status_code == 200, written.text
        assert socket.receive_json()["type"] == "workspace:update"
        assert (mount / "notes.md").read_bytes() == b"ok"
        (new,) = client.get(f"{_WS}/leases", headers=_ALICE).json()["leases"]
        assert new["holder_id"] == "bob" and new["takeover_requested_by"] is None


def test_takeover_checks_role_tenant_holder_and_workspace(collaboration):
    client, store, _, _, _ = collaboration
    lease = client.post(
        f"{_WS}/lease", headers=_ALICE, json={"file_path": "a.txt", "holder_id": "alice"}
    ).json()["lease"]
    request = f"{_WS}/lease/{lease['lease_id']}/takeover"
    assert client.post(request, headers=_BOB).status_code == 403
    assert client.post(request, headers=_ALICE).status_code == 400
    assert client.post(request, headers={"Authorization": "Bearer key-outsider"}).status_code == 404
    assert client.post(request).status_code == 401
    write = client.post("/api/fs/write", headers=_BOB, json={"path": "workspace-a:/a.txt"})
    assert write.status_code == 403
    assert write.json()["detail"]["error"] == "write_requires_editor"
    store.add_member("workspace-a", "bob", role="editor")
    assert client.post(request.replace("workspace-a", "missing"), headers=_BOB).status_code == 404
    assert client.get(f"{_WS}/leases", headers=_ALICE).json()["leases"] == [lease]


def test_exact_workspace_snapshot_tree_and_conditional_write(workspace_app):
    client, _, _, mount, _ = workspace_app
    original = "\ufeffalpha\r\n测试\r\n".encode()
    (mount / "notes.md").write_bytes(original)
    root = client.get("/api/fs/tree", headers=_ALICE, params={"path": "workspace-a:/"})
    assert root.json()["entries"][0]["path"] == "notes.md"
    path = "workspace-a:/notes.md"
    snapshot = client.get("/api/fs/read", headers=_ALICE, params={"path": path}).json()
    assert snapshot["content"].encode() == original
    assert snapshot["sha256"] == hashlib.sha256(original).hexdigest()
    replacement = snapshot["content"].replace("alpha", "beta")
    data = {"path": path, "content": replacement, "expected_sha256": snapshot["sha256"]}
    assert client.post("/api/fs/write", headers=_ALICE, json=data).status_code == 200
    assert (mount / "notes.md").read_bytes() == original.replace(b"alpha", b"beta")
    stale = client.post("/api/fs/write", headers=_ALICE, json=data)
    assert stale.status_code == 409 and stale.json()["detail"]["error"] == "file_changed"


@pytest.mark.parametrize("raw", [b"bad\xff", b"bin\x00", b"line1\r\nline2\r\n"])
def test_partial_or_binary_workspace_snapshots_do_not_enable_save(collaboration, raw):
    client, _, _, mount, _ = collaboration
    path = "workspace-a:/draft"
    (mount / "draft").write_bytes(raw)
    resp = client.get("/api/fs/read", headers=_ALICE, params={"path": path, "max_lines": 1})
    assert resp.status_code == 200 and resp.json()["sha256"] is None
    data = {"path": path, "content": "no", "expected_sha256": resp.json()["sha256"]}
    assert client.post("/api/fs/write", headers=_ALICE, json=data).status_code == 400
    if not resp.json()["truncated"]:
        del data["expected_sha256"]
        assert client.post("/api/fs/write", headers=_ALICE, json=data).status_code == 415
    assert (mount / "draft").read_bytes() == raw
    assert client.get(f"{_WS}/leases", headers=_ALICE).json()["leases"] == []


def test_create_only_preserves_empty_files_and_rejected_edits_do_not_lock(collaboration):
    client, _, _, mount, _ = collaboration
    url = "/api/fs/write"
    path = "workspace-a:/note.md"
    data = {"path": path, "content": "new", "create_only": True}
    digest = hashlib.sha256(b"").hexdigest()
    invalid = {**data, "expected_sha256": digest}
    assert client.post(url, headers=_ALICE, json=invalid).status_code == 400
    assert (
        client.post(url, headers=_ALICE, json={**data, "create_only": "false"}).status_code == 400
    )
    stale = client.post(url, headers=_ALICE, json={"path": path, "expected_sha256": digest})
    assert stale.status_code == 409
    assert not (mount / "note.md").exists()
    (mount / "note.md").write_bytes(b"")
    exists = client.post(url, headers=_ALICE, json=data)
    assert exists.status_code == 409 and exists.json()["detail"]["error"] == "file_exists"
    assert (mount / "note.md").read_bytes() == b""
    assert client.get(f"{_WS}/leases", headers=_ALICE).json()["leases"] == []
    new = client.post(url, headers=_ALICE, json={**data, "path": "workspace-a:/new.md"})
    assert new.status_code == 200 and (mount / "new.md").read_bytes() == b"new"
    (mount / "uv.lock").write_bytes(b"real dependency lock")
    tree = client.get("/api/fs/tree", headers=_ALICE, params={"path": "workspace-a:/"})
    assert {entry["path"] for entry in tree.json()["entries"]} == {"note.md", "new.md", "uv.lock"}


@pytest.mark.parametrize("actor", [None, "nonmember", "outsider"])
def test_nonmembers_or_other_tenant_cannot_receive_workspace_hints(workspace_app, actor):
    client, _, _, _, _ = workspace_app
    headers = {"Authorization": f"Bearer key-{actor}"} if actor else {}
    with (
        pytest.raises(WebSocketDisconnect) as refused,
        client.websocket_connect("/api/fs/workspaces/workspace-a/updates", headers=headers),
    ):
        pass
    assert refused.value.code == 1008


@pytest.mark.parametrize("actor", ["bob", "outsider"])
def test_rejected_write_never_mutates_file_or_publishes_hint(workspace_app, monkeypatch, actor):
    client, _, feed, mount, _ = workspace_app
    notify = Mock()
    monkeypatch.setattr(feed, "notify", notify)
    written = client.post(
        "/api/fs/write",
        headers={"Authorization": f"Bearer key-{actor}"},
        json={"path": "workspace-a:/result.txt", "content": "forbidden"},
    )
    assert written.status_code == (403 if actor == "bob" else 404)
    assert not (mount / "result.txt").exists()
    notify.assert_not_called()


def test_revoked_member_closes_before_next_hint(workspace_app):
    client, store, feed, _, _ = workspace_app
    with client.websocket_connect(
        "/api/fs/workspaces/workspace-a/updates", headers={"Authorization": "Bearer key-bob"}
    ) as socket:
        assert socket.receive_json()["type"] == "workspace:ready"
        store.remove_member("workspace-a", "bob")
        feed.notify("workspace-a")
        with pytest.raises(WebSocketDisconnect) as revoked:
            socket.receive_json()
        assert revoked.value.code == 1008


def test_workspace_socket_never_accepts_a_write_command(workspace_app):
    client, _, _, mount, _ = workspace_app
    with client.websocket_connect(
        "/api/fs/workspaces/workspace-a/updates", headers={"Authorization": "Bearer key-alice"}
    ) as socket:
        socket.receive_json()
        socket.send_json({"type": "write", "content": "forbidden"})
        with pytest.raises(WebSocketDisconnect) as refused:
            socket.receive_json()
        assert refused.value.code == 1008
    assert list(mount.iterdir()) == []


def test_pending_workspace_keys_and_consumers_are_bounded_and_scoped():
    feed = InvalidationFeed("workspace:changed", scoped=True, max_pending=2, max_subscribers=2)
    received = []
    feed.subscribe(lambda: received.append("a"), key="a")
    feed.subscribe(lambda: received.append("b"), key="b")
    for key in ("a", "a", "b", "c", "", "x" * 257):
        feed.notify(key)
    assert feed.dropped == 1
    assert feed._keys == {"a", "b"}
    feed._remote({"kind": "workspace:changed", "payload": {"key": "b"}})
    assert received == ["b"]
    for frame in (
        {"kind": "wrong", "payload": {"key": "a"}},
        {"kind": "workspace:changed", "payload": {"key": "a", "content": "private"}},
        {"kind": "workspace:changed", "payload": {"key": 3}},
    ):
        feed._remote(frame)
    assert received == ["b"]
    with pytest.raises(OverflowError):
        feed.subscribe(lambda: None, key="a")
    feed.close()


@pytest.mark.parametrize(
    "path",
    [
        "../outside.txt",
        "/../outside.txt",
        "C:/outside.txt",
        "//server/share/file",
        "\\\\server\\share\\file",
        "~/outside.txt",
        "result.txt:stream",
    ],
)
def test_mount_relative_paths_reject_host_paths_and_traversal_before_writing(workspace_app, path):
    client, _, _, mount, _ = workspace_app
    written = client.post(
        "/api/fs/write",
        headers={"Authorization": "Bearer key-alice"},
        json={"path": f"workspace-a:{path}", "content": "forbidden"},
    )
    assert written.status_code == 400
    assert list(mount.iterdir()) == []


def test_alias_paths_share_the_same_exclusive_file_lease(workspace_app):
    client, store, _, mount, _ = workspace_app
    store.add_member("workspace-a", "bob", role="editor")
    owner = client.post(
        "/api/fs/write",
        headers={"Authorization": "Bearer key-alice"},
        json={"path": "workspace-a:/result.txt", "content": "owner"},
    )
    assert owner.status_code == 200, owner.text
    other = client.post(
        "/api/fs/write",
        headers={"Authorization": "Bearer key-bob"},
        json={"path": "workspace-a:./result.txt", "content": "other"},
    )
    assert other.status_code == 409, other.text
    assert (mount / "result.txt").read_text() == "owner"


def test_active_legacy_lease_is_not_bypassed_by_path_normalization(workspace_app):
    client, store, _, mount, _ = workspace_app
    store.add_member("workspace-a", "bob", role="editor")
    old_leases = LeaseStore(store.db_path.with_name("leases.db"))
    original = old_leases.acquire("workspace-a", "/result.txt", "alice")
    other = client.post(
        "/api/fs/write",
        headers={"Authorization": "Bearer key-bob"},
        json={"path": "workspace-a:result.txt", "content": "forbidden"},
    )
    assert other.status_code == 409
    assert not (mount / "result.txt").exists()
    assert old_leases.get_by_path("workspace-a", "/result.txt").lease_id == original.lease_id


def test_full_application_workspace_api_and_fs_share_existing_stores(tmp_path, monkeypatch):
    from types import SimpleNamespace

    from runtime.execution.agents import AgentRegistry
    from runtime.platform import feature_flags
    from runtime.platform.ui.app import create_app
    from runtime.sensing.model_router import MockModelRouter

    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ECHO_HOME", str(tmp_path))
    monkeypatch.setattr(feature_flags, "is_on", lambda name: name == "ui.remote_workspace")
    monkeypatch.setattr("runtime.execution.agents.watcher.start_agent_watcher", lambda **_: None)
    stack = SimpleNamespace(
        journal=None,
        executor=SimpleNamespace(journal=None, registry=None),
        runtime=SimpleNamespace(journal=None),
        planner=SimpleNamespace(router=MockModelRouter(), planner_model=None),
        config=SimpleNamespace(mcp_servers=None),
        is_llm_planner=False,
    )
    mount = tmp_path / "actual-mount"
    mount.mkdir()
    app = create_app(stack=stack, agent_registry=AgentRegistry(), tentacle_enabled=False)
    with TestClient(app) as client:
        created = client.post(
            "/api/workspaces",
            json={
                "name": "Real",
                "mount_type": "local",
                "mount_target": str(mount),
                "owner_id": "alice",
            },
        )
        assert created.status_code == 200, created.text
        workspace_id = created.json()["workspace"]["id"]
        entity = client.get(f"/api/workspaces/{workspace_id}")
        assert entity.status_code == 200, entity.text
        assert entity.json()["workspace"]["id"] == workspace_id
        assert "thread_id" not in entity.json()
        manifest = client.get(f"/api/threads/{workspace_id}/workspace")
        assert manifest.status_code == 200, manifest.text
        assert manifest.json()["thread_id"] == workspace_id
        assert "workspace" not in manifest.json()
        assert "/api/workspaces/{thread_id}" not in app.openapi()["paths"]
        with client.websocket_connect(f"/api/fs/workspaces/{workspace_id}/updates") as socket:
            assert socket.receive_json()["type"] == "workspace:ready"
            written = client.post(
                "/api/fs/write",
                json={
                    "path": f"{workspace_id}:/result.txt",
                    "user_id": "alice",
                    "content": "created through production API",
                },
            )
            assert written.status_code == 200, written.text
            assert socket.receive_json() == {
                "type": "workspace:update",
                "workspace_id": workspace_id,
            }
            assert (mount / "result.txt").read_text() == "created through production API"
