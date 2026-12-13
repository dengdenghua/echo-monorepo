"""End-to-end HTTP tests using real thread journals, upload files and SQLite transactions."""

from __future__ import annotations

import hashlib
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.memory.threads.file_comparison import ComparisonError, compare, read_number
from runtime.memory.threads.store import ThreadStateStore
from runtime.safety.auth import principal
from runtime.sensing.gateway.uploads_router import create_uploads_router

BASE = "/api/threads/main/comparisons"


@contextmanager
def _client(path: Path, *, persistent=True, per_agent=False):
    app = FastAPI()
    with ThreadStateStore(
        path / "threads.jsonl" if persistent and not per_agent else None,
        per_agent_base=path if per_agent else None,
        index_enabled=False,
        search_enabled=False,
    ) as store:
        app.include_router(create_uploads_router(thread_store=store, workspace_root=path / "files"))
        with TestClient(app) as client:
            yield client, store


def _upload(client, name, content, thread="main"):
    response = client.post(
        f"/api/threads/{thread}/uploads", files={"files": (name, content, "application/json")}
    )
    assert response.status_code == 200, response.text
    return response.json()["files"][0]


def _pair(client):
    a = _upload(client, "仓库 A.json", b'{"other":"do not publish me","shipped":322}')
    b = _upload(client, "dispatch.json", b'{"shipped":359,"other":12}')
    body = {
        "client_id": str(uuid4()),
        "field": "shipped",
        "left": a["artifact_url"],
        "right": b["artifact_url"],
    }
    return a, b, body


def _draft(client, body):
    result = client.post(BASE, json=body)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    return result.json()


def _vote(client, draft, action="approve", *, fingerprint=None):
    return client.post(
        BASE + "/" + draft["id"] + "/decision",
        json={"decision": action, "expected_fingerprint": fingerprint or draft["fingerprint"]},
    )


def _report(client, draft):
    return client.get(BASE + "/" + draft["id"] + "/report")


def test_restart_decide_and_download_immutable_report(tmp_path):
    with _client(tmp_path) as (client, _):
        a, b, body = _pair(client)
        row = _draft(client, body)
        assert row == _draft(client, body)
        assert row["status"] == "pending" and row["difference"] == "-37"
        assert row["report_sha256"] is None
        assert row["left"]["name"] == a["filename"]
        assert row["right"]["value"] == "359"
        assert row["left"]["sha256"] == hashlib.sha256(Path(a["path"]).read_bytes()).hexdigest()
        assert _report(client, row).status_code == 404
        assert client.post(BASE, json={**body, "left": body["right"]}).status_code == 409
        assert _vote(client, row, fingerprint="0" * 64).status_code == 409
    with _client(tmp_path) as (client, _):
        assert client.get(BASE).json() == {"items": [row]}
        approved = _vote(client, row)
        assert approved.status_code == 200
        assert approved.json()["status"] == "approved"
        assert _vote(client, row).json() == approved.json()
        assert _vote(client, row, "reject").status_code == 409
        assert _draft(client, body) == approved.json()
        assert len(client.get(BASE).json()["items"]) == 1
        download = _report(client, row)
        assert download.headers["cache-control"] == "no-store"
        report = download.json()
        text = report["markdown"]
        assert "do not publish me" not in text and a["path"] not in text
        for expected in (
            row["fingerprint"],
            row["id"],
            "A - B = -37",
            "322",
            "359",
            a["filename"],
            b["filename"],
            row["left"]["sha256"],
            row["right"]["sha256"],
        ):
            assert expected in text
        assert (
            report["sha256"]
            == approved.json()["report_sha256"]
            == hashlib.sha256(text.encode()).hexdigest()
        )
        Path(a["path"]).unlink()
    with _client(tmp_path) as (client, store):
        assert _report(client, row).json() == report
        assert store.delete("main")
        store.ensure_thread("main")
        assert client.get(BASE).json() == {"items": []}
        assert _report(client, row).status_code == 404
        with sqlite3.connect(tmp_path / "file-comparisons.db") as conn:
            assert conn.execute("SELECT COUNT(*) FROM comparisons").fetchone()[0] == 0


@pytest.mark.parametrize("change", ["delete", "invalid", "same-value", "oversize"])
def test_source_change_blocks_approval_but_still_allows_rejection(tmp_path, change):
    with _client(tmp_path) as (client, _):
        a, _, body = _pair(client)
        row = _draft(client, body)
        source = Path(a["path"])
        if change == "delete":
            source.unlink()
        else:
            source.write_bytes(
                {"invalid": b"!", "same-value": b'{"shipped":322}', "oversize": b" " * 1048577}[
                    change
                ]
            )
        response = _vote(client, row)
        assert response.status_code == 409 and response.json()["detail"] == "SOURCE_CHANGED"
        assert _report(client, row).status_code == 404
        rejected = _vote(client, row, "reject").json()
        assert rejected["status"] == "rejected" and rejected["report_sha256"] is None
    with _client(tmp_path) as (client, _):
        assert _vote(client, row, "reject").json() == rejected
        assert _vote(client, row).status_code == 409
        assert _report(client, row).status_code == 404


@pytest.mark.parametrize("decision", ["approve", "reject"])
def test_two_writers_cannot_publish_twice_or_overturn_a_decision(tmp_path, decision):
    with _client(tmp_path) as (one, _):
        _, _, body = _pair(one)
        row = _draft(one, body)
        with _client(tmp_path) as (two, _):
            ready = Barrier(2, timeout=10)

            def vote(client, action):
                ready.wait()
                return _vote(client, row, action)

            with ThreadPoolExecutor(max_workers=2) as pool:
                a = pool.submit(vote, one, "approve")
                b = pool.submit(vote, two, decision)
                outcomes = [a.result(timeout=20), b.result(timeout=20)]
            statuses = sorted(r.status_code for r in outcomes)
            assert statuses == ([200, 200] if decision == "approve" else [200, 409])
            if decision == "approve":
                assert outcomes[0].json() == outcomes[1].json()
            final = one.get(BASE).json()["items"]
            assert len(final) == 1 and final == two.get(BASE).json()["items"]
            assert (_report(two, row).status_code == 200) == (final[0]["status"] == "approved")


def test_ownership_and_upload_scope(tmp_path, monkeypatch):
    who = SimpleNamespace(actor_id="owner", tenant_id="red")
    monkeypatch.setattr(principal, "resolve_principal", lambda *a, **kw: who)
    with _client(tmp_path) as (client, _):
        a, _, body = _pair(client)
        foreign = _upload(client, "foreign.json", b'{"shipped":4}', "other")
        for link in (
            foreign["artifact_url"],
            a["path"],
            body["left"] + "/more.json",
            body["left"] + "?foo",
            "https://example.invalid/a.json",
        ):
            res = client.post(BASE, json={**body, "client_id": str(uuid4()), "left": link})
            assert res.status_code == 422
        assert client.post(BASE, json={**body, "right": body["left"]}).status_code == 422
        row = _draft(client, body)
        for actor, tenant in [("outsider", "red"), ("owner", "blue")]:
            who.actor_id, who.tenant_id = actor, tenant
            assert client.get(BASE).status_code == 404
            assert client.post(BASE, json=body).status_code == 404
            assert _vote(client, row).status_code == 404
            assert _report(client, row).status_code == 404
        who.actor_id, who.tenant_id = "owner", "red"
        assert _vote(client, row).status_code == 200
        who.actor_id = "outsider"
        assert _report(client, row).status_code == 404


def test_same_name_different_instances_and_exact_decimal(tmp_path):
    with _client(tmp_path, persistent=False) as (client, _):
        a = _upload(client, "item.json", b'{"price":123456789012345678901.31}')
        b = _upload(client, "item.json", b'{"price":123456789012345678901.21}')
        row = _draft(
            client,
            dict(
                client_id=str(uuid4()),
                field="price",
                left=a["artifact_url"],
                right=b["artifact_url"],
            ),
        )
        assert row["difference"] == "0.10"
        assert _vote(client, row).status_code == 200


@pytest.mark.parametrize(
    "raw",
    [
        b'{"x":1,"x":2}',
        rb'{"x":1,"\u0078":2}',
        b'{"x":true}',
        b'{"x":"4"}',
        b'{"x":null}',
        b'{"y":1}',
        b'{"x":NaN}',
        b'{"x":1e800}',
        b'{"x":1e-800}',
        b'{"x":' + b"1" * 129 + b"}",
        b'{"x":[]}',
        b'{"x":1} {}',
        b"!",
        b"\xff",
        b'{"x":' + b"[" * 2000 + b"1" + b"]" * 2000 + b"}",
    ],
)
def test_invalid_or_ambiguous_source(raw):
    with pytest.raises(ComparisonError):
        read_number("item.json", raw, "x")


def test_field_label_and_filename_are_literal_markdown():
    left = read_number("a.json", b'{"<img>":1.05e1}', "<img>")
    right = read_number("b.json", b'{"<img>":10.5}', "<img>")
    row = compare("1", "<img>", left, right)
    assert row.difference == "0"
    with pytest.raises(ComparisonError):
        read_number("bad\nlabel.json", b'{"x":1}', "x")


BOX = "/api/comparison-handoffs"
TV = {"Authorization": "Bearer test-tv-session"}
AI = {"Authorization": "Bearer test-ai-session"}


@pytest.fixture
def signed_in(monkeypatch):
    who = SimpleNamespace(actor_id="owner", tenant_id="red", authn_method="jwt")
    monkeypatch.setattr(principal, "resolve_principal", lambda *a, **kw: who)
    return who


def _pairing(client):
    result = client.post(BOX + "/pairing", headers=TV)
    assert result.status_code == 200 and result.headers["cache-control"] == "no-store"
    code = result.json()["code"]
    assert len(code) == 12 and set(code) <= set("0123456789ABCDEF")
    return code


def _ready(client):
    row = _vote(client, _draft(client, _pair(client)[2])).json()
    url = BASE + "/" + row["id"] + "/handoffs"
    data = {
        "client_id": str(uuid4()),
        "code": _pairing(client),
        "report_sha256": row["report_sha256"],
    }
    return row, url, data


@pytest.mark.parametrize("failure", [PermissionError, OSError])
def test_inbox_does_not_publish_partial_results_when_a_thread_is_unreadable(
    tmp_path, signed_in, monkeypatch, failure
):
    from runtime.memory.threads import _state_mutation_lock as journal

    with _client(tmp_path, per_agent=True) as (client, _):
        row, history, data = _ready(client)
        sent = client.post(history, headers=AI, json=data).json()
        target = BOX + "/" + sent["id"]
        # Seed a second thread in the same receiver inbox. A storage failure
        # must not turn into a successful list containing only the other item.
        other = "/api/threads/another/comparisons"
        draft = client.post(
            other,
            json={
                "client_id": str(uuid4()),
                "left": _upload(client, "a.json", b'{"n":2}', "another")["artifact_url"],
                "right": _upload(client, "b.json", b'{"n":1}', "another")["artifact_url"],
                "field": "n",
            },
        ).json()
        review = other + "/" + draft["id"]
        approved = client.post(
            review + "/decision",
            json={"decision": "approve", "expected_fingerprint": draft["fingerprint"]},
        ).json()
        second = client.post(
            review + "/handoffs",
            headers=AI,
            json={
                "client_id": str(uuid4()),
                "code": _pairing(client),
                "report_sha256": approved["report_sha256"],
            },
        ).json()
        expected = {"items": [second, sent]}
        assert client.get(BOX + "/inbox", headers=TV).json() == expected
        read = journal._read_chunk_with_retry

        def interrupted(stream, *args):
            if Path(stream.name).name == "main.jsonl":
                raise failure("private-path-must-not-leak")
            return read(stream, *args)

        with monkeypatch.context() as patch:
            patch.setattr(journal, "_read_chunk_with_retry", interrupted)
            for url, headers in [
                (BOX + "/inbox", TV),
                (target + "/report", TV),
                (history, AI),
                (BASE, AI),
                (BASE + "/" + row["id"] + "/report", AI),
            ]:
                result = client.get(url, headers=headers)
                assert result.status_code == 503
                assert result.headers["cache-control"] == "no-store"
                assert result.json() == {
                    "detail": "HANDOFF_UNAVAILABLE"
                    if url == history or url.startswith(BOX)
                    else "COMPARISONS_UNAVAILABLE"
                }
            assert client.get(BOX + "/inbox", headers=AI).json() == {"items": []}
            assert client.get(target + "/report", headers=AI).status_code == 404
            assert client.get(review + "/report", headers=AI).status_code == 200
        assert client.get(BOX + "/inbox", headers=TV).json() == expected
        assert client.get(target + "/report", headers=TV).status_code == 200


def test_unavailable_comparison_database_is_retryable_and_private(tmp_path, signed_in, monkeypatch):
    with _client(tmp_path) as (client, _):
        _, history, data = _ready(client)
        sent = client.post(history, headers=AI, json=data).json()
        connect = sqlite3.connect

        def busy(path, *args, **kwargs):
            if Path(path).name == "file-comparisons.db":
                raise sqlite3.OperationalError("private-database-path")
            return connect(path, *args, **kwargs)

        with monkeypatch.context() as patch:
            patch.setattr(sqlite3, "connect", busy)
            result = client.get(BOX + "/inbox", headers=TV)
            assert result.status_code == 503
            assert result.headers["cache-control"] == "no-store"
            assert result.json() == {"detail": "HANDOFF_UNAVAILABLE"}
        assert client.get(BOX + "/inbox", headers=TV).json() == {"items": [sent]}


def test_delivery_restart_read_acknowledge_and_delete(tmp_path, signed_in):
    with _client(tmp_path) as (client, _):
        row, url, data = _ready(client)
        expected = _report(client, row).json()
        sent = client.post(url, headers=AI, json=data)
        assert sent.status_code == 200 and sent.headers["cache-control"] == "no-store"
        handoff = sent.json()
        assert handoff["status"] == "sent" and handoff["fingerprint"] == row["fingerprint"]
        assert not handoff["acknowledged_at"]
        assert data["code"] not in sent.text and "session" not in sent.text
        item = BOX + "/" + handoff["id"]
        ack = item + "/acknowledge"
        body = {"report_sha256": data["report_sha256"]}
        assert client.post(ack, headers=TV, json=body).status_code == 409
        for identity in [AI, {"Authorization": "Bearer other-login"}]:
            assert client.get(BOX + "/inbox", headers=identity).json() == {"items": []}
            assert client.get(item + "/report", headers=identity).status_code == 404
            assert client.post(ack, headers=identity, json=body).status_code == 404
        assert client.get(BOX + "/inbox", headers=TV).json() == {"items": [handoff]}
    with _client(tmp_path) as (client, _):
        assert client.post(url, headers=AI, json=data).json() == handoff
        assert client.get(item + "/report", headers=TV).json() == expected
        assert client.get(url, headers=AI).json()["items"] == [handoff]
        assert client.post(ack, headers=TV, json={"report_sha256": "0" * 64}).status_code == 409
        receipt = client.post(ack, headers=TV, json=body).json()
        assert receipt["status"] == "acknowledged" and receipt["acknowledged_at"]
    with _client(tmp_path) as (client, store):
        assert client.post(ack, headers=TV, json=body).json() == receipt
        assert client.post(url, headers=AI, json=data).json() == receipt
        assert client.get(url, headers=AI).json() == {"items": [receipt]}
        assert store.delete("main")
        assert client.get(BOX + "/inbox", headers=TV).json() == {"items": []}
        assert client.get(item + "/report", headers=TV).status_code == 404
    with sqlite3.connect(tmp_path / "file-comparisons.db") as conn:
        assert conn.execute("SELECT COUNT(*) FROM handoffs").fetchone() == (0,)
        assert conn.execute("PRAGMA user_version").fetchone() == (1,)


def test_pairing_rotation_account_bound_expiry_and_replay(tmp_path, signed_in):
    with _client(tmp_path) as (client, _):
        assert client.post(BOX + "/pairing").status_code == 401
        signed_in.authn_method = "api_key"
        assert client.post(BOX + "/pairing", headers=TV).status_code == 401
        signed_in.authn_method = "jwt"
        _, url, data = _ready(client)

        def send(headers=AI, **changes):
            return client.post(url, headers=headers, json={**data, **changes})

        assert send(TV).status_code == 409
        assert send(code="ZZ9").status_code == 422
        assert send(report_sha256="a" * 64).status_code == 409
        db = tmp_path / "file-comparisons.db"
        with sqlite3.connect(db) as conn:
            assert all(
                value not in str(conn.execute("SELECT * FROM pairing_codes").fetchall())
                for value in ("test-tv-session", data["code"])
            )
            conn.execute("UPDATE pairing_codes SET expires=0")
        assert send().status_code == 409
        stale = _pairing(client)
        code = _pairing(client)
        assert send(code=stale).status_code == 409
        for actor, tenant in [("other", "red"), ("owner", "blue")]:
            signed_in.actor_id, signed_in.tenant_id = actor, tenant
            assert send(code=code).status_code == 404
            foreign = _pairing(client)
            signed_in.actor_id, signed_in.tenant_id = "owner", "red"
            assert send(code=foreign).status_code == 409
        result = send(code=code[:4].lower() + "-" + code[4:8] + " " + code[8:])
        assert result.status_code == 200
        assert send(code=code).json() == result.json()
        assert send(code=code, client_id=str(uuid4())).status_code == 409
        assert send(code=_pairing(client)).status_code == 409
        for actor, tenant in [("other", "red"), ("owner", "blue")]:
            signed_in.actor_id, signed_in.tenant_id = actor, tenant
            assert client.get(BOX + "/inbox", headers=TV).json() == {"items": []}
            assert (
                client.get(BOX + "/" + result.json()["id"] + "/report", headers=TV).status_code
                == 404
            )


def test_handoff_refuses_unapproved_or_changed_content(tmp_path, signed_in):
    with _client(tmp_path) as (client, _):
        draft = _draft(client, _pair(client)[2])
        url = BASE + "/" + draft["id"] + "/handoffs"
        data = {"client_id": str(uuid4()), "code": _pairing(client), "report_sha256": "f" * 64}
        assert client.post(url, headers=AI, json=data).status_code == 404
        assert _vote(client, draft, "reject").status_code == 200
        assert client.post(url, headers=AI, json=data).status_code == 404
        _, url, data = _ready(client)
        item = BOX + "/" + client.post(url, headers=AI, json=data).json()["id"]
        assert client.get(item + "/report", headers=TV).status_code == 200
        with sqlite3.connect(tmp_path / "file-comparisons.db") as conn:
            conn.execute("UPDATE comparisons SET report='tampered'")
        assert client.get(item + "/report", headers=TV).status_code == 409
        assert (
            client.post(
                item + "/acknowledge", headers=TV, json={"report_sha256": data["report_sha256"]}
            ).status_code
            == 409
        )
        assert client.post(url, headers=AI, json=data).status_code == 409


@pytest.mark.parametrize("same_request", [True, False])
def test_one_code_two_concurrent_senders(tmp_path, signed_in, same_request):
    with _client(tmp_path) as (one, _), _client(tmp_path) as (two, _):
        _, url, data = _ready(one)
        barrier = Barrier(2)

        def send(client, payload):
            barrier.wait(timeout=10)
            return client.post(url, headers=AI, json=payload)

        second = data if same_request else {**data, "client_id": str(uuid4())}
        with ThreadPoolExecutor(2) as pool:
            a, b = pool.submit(send, one, data), pool.submit(send, two, second)
            results = [a.result(timeout=15), b.result(timeout=15)]
        assert sorted(r.status_code for r in results) == (
            [200, 200] if same_request else [200, 409]
        )
        if same_request:
            assert results[0].json() == results[1].json()
        assert len(two.get(BOX + "/inbox", headers=TV).json()["items"]) == 1
