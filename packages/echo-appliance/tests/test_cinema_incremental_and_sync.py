"""Tests for Workstreams 1 & 2: SQLite incremental local index (>600 items) & Emby/Jellyfin pagination/sync."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from appliance.cinema import CinemaLibraryService, CinemaStateStore, create_cinema_router
from appliance.cinema.emby_connector import emby_fetch_catalog_items, emby_sync_catalog_items
from appliance.cinema.local_index import LocalMediaIndex
from appliance.cinema.remote_sync_store import RemoteSyncStore


class _StubAuth:
    def dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep

    def operator_dependency(self):
        async def _dep() -> str:
            return "local:admin"

        return _dep


def test_local_media_index_exceeds_600_cap_and_updates_incrementally(tmp_path: Path) -> None:
    media_root = tmp_path / "movies"
    media_root.mkdir()
    for i in range(650):
        (media_root / f"Film_{i:04d}.2025.1080p.mp4").write_bytes(b"mp4")

    store = CinemaStateStore(tmp_path / "cinema.json")
    service = CinemaLibraryService(store=store, nas_root=media_root)

    first = service.scan_local_items()
    assert len(first) == 650
    stats1 = service._last_local_index_stats
    assert stats1["backend"] == "sqlite"
    assert stats1["added"] == 650
    assert stats1["unchanged"] == 0
    assert stats1["removed"] == 0
    assert stats1["truncated"] is False

    # Second scan reuses all 650 cached rows without re-parsing
    second = service.scan_local_items()
    assert len(second) == 650
    stats2 = service._last_local_index_stats
    assert stats2["added"] == 0
    assert stats2["updated"] == 0
    assert stats2["unchanged"] == 650
    assert stats2["removed"] == 0

    # Add 1 file, edit NFO sidecar on Film_0000, remove Film_0001
    (media_root / "Film_0650.2025.4K.mkv").write_bytes(b"mkv")
    (media_root / "Film_0000.2025.1080p.nfo").write_text(
        "<movie><title>自定义片名零</title></movie>", encoding="utf-8"
    )
    (media_root / "Film_0001.2025.1080p.mp4").unlink()

    third = service.scan_local_items()
    assert len(third) == 650
    stats3 = service._last_local_index_stats
    assert stats3["added"] == 1
    assert stats3["updated"] == 1
    assert stats3["removed"] == 1
    assert stats3["unchanged"] == 648
    by_path = {item["path"]: item for item in third}
    assert by_path["Film_0000.2025.1080p.mp4"]["nfo"]["title"] == "自定义片名零"

    # Catalog route pagination keeps total_items=650 while slicing page cleanly
    app = FastAPI()
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth()))
    client = TestClient(app)
    resp = client.get("/api/appliance/cinema/catalog", params={"offset": 100, "limit": 50, "refresh": "false"})
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["items"]) == 50
    assert body["stats"]["total_items"] == 650
    assert body["stats"]["local_index"]["backend"] == "sqlite"
    assert body["pagination"] == {"total": 650, "offset": 100, "limit": 50, "has_more": True}

    assert isinstance(service.local_index, LocalMediaIndex)


def test_emby_paginated_fetch_and_incremental_sync(tmp_path: Path) -> None:
    total_movies = 520
    all_movies = [
        {"Id": f"m{i:04d}", "Name": f"Movie {i:04d}", "Type": "Movie", "ProductionYear": 2020}
        for i in range(total_movies)
    ]
    recorded_params: list[dict[str, str]] = []
    phase = {"step": "full"}

    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/Users/AuthenticateByName":
            return httpx.Response(200, json={"AccessToken": "tok", "User": {"Id": "u1"}})
        if request.url.path == "/System/Info":
            return httpx.Response(200, json={"ServerName": "Living Room Emby", "Version": "4.8.0"})
        if request.url.path == "/Users/u1/Items":
            params = dict(request.url.params)
            recorded_params.append(params)
            if phase["step"] == "incremental":
                assert "MinDateLastSaved" in params
                return httpx.Response(
                    200,
                    json={
                        "Items": [
                            {
                                "Id": "m9999",
                                "Name": "New Arrival",
                                "Type": "Movie",
                                "ProductionYear": 2026,
                            }
                        ],
                        "TotalRecordCount": 1,
                    },
                )
            start = int(params.get("StartIndex", "0"))
            limit = int(params.get("Limit", "250"))
            if phase["step"] == "full_after_delete":
                subset = all_movies[:300]
            else:
                subset = all_movies
            chunk = subset[start : start + limit]
            return httpx.Response(200, json={"Items": chunk, "TotalRecordCount": len(subset)})
        return httpx.Response(404)

    source: dict[str, Any] = {
        "id": "emby-test",
        "name": "Living Room Emby",
        "kind": "emby",
        "url": "http://emby.local:8096",
        "username": "admin",
        "password": "pw",
    }
    sync_store = RemoteSyncStore(tmp_path / "remote_sync.db")

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(_handler)) as client:
            # Direct paginated fetch collects all 520 items across 3 pages (250 + 250 + 20)
            direct_items, uid = await emby_fetch_catalog_items(source, client, page_size=250)
            assert uid == "u1"
            assert len(direct_items) == 520

            # Initial full sync caches all 520 items
            recorded_params.clear()
            synced1, _, meta1 = await emby_sync_catalog_items(source, client, sync_store, page_size=250)
            assert meta1["mode"] == "full"
            assert meta1["pages"] == 3
            assert len(synced1) == 520
            assert [p.get("StartIndex") for p in recorded_params] == ["0", "250", "500"]

            # Incremental sync sends MinDateLastSaved and merges 1 new item -> 521 total cached
            phase["step"] = "incremental"
            recorded_params.clear()
            synced2, _, meta2 = await emby_sync_catalog_items(source, client, sync_store, page_size=250)
            assert meta2["mode"] == "incremental"
            assert meta2["fetched"] == 1
            assert len(synced2) == 521

            # Forced full sync reconciles deletions -> 300 total cached
            phase["step"] = "full_after_delete"
            synced3, _, meta3 = await emby_sync_catalog_items(
                source, client, sync_store, page_size=250, force_full=True
            )
            assert meta3["mode"] == "full"
            assert len(synced3) == 300

    asyncio.run(_run())
