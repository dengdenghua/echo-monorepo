"""Unit & FastAPI integration tests for Echo TV Cinema backend engine."""

from __future__ import annotations

import asyncio
import os
import socket
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import pytest
from appliance.cinema import (
    CinemaLibraryService,
    CinemaStateStore,
    convert_subtitle_to_webvtt,
    create_cinema_router,
    parse_m3u_playlist,
    parse_media_filename,
    parse_nfo_xml,
    rewrite_m3u8_playlist,
    validate_remote_url,
)
from fastapi import FastAPI
from fastapi.testclient import TestClient


class _StubAuth:
    def __init__(self, actor: str = "local:admin") -> None:
        self.actor = actor

    def dependency(self):
        actor = self.actor

        async def _dep() -> str:
            return actor

        return _dep

    def operator_dependency(self):
        actor = self.actor

        async def _dep() -> str:
            return actor

        return _dep


def test_parse_media_filename_preserves_plain_and_extracts_structured() -> None:
    plain = parse_media_filename("旅行记录.mp4")
    assert plain.structured is False
    assert plain.title == "旅行记录.mp4"
    assert plain.media_type == "movie"
    assert plain.badges == []

    plain_num = parse_media_filename("影片 100.mp4")
    assert plain_num.structured is False
    assert plain_num.title == "影片 100.mp4"

    movie = parse_media_filename("Movies/Dune.Part.Two.2024.2160p.WEB-DL.DoVi.HDR.HEVC.Atmos.mkv")
    assert movie.structured is True
    assert movie.media_type == "movie"
    assert movie.title == "Dune Part Two"
    assert movie.year == 2024
    assert "4K" in movie.badges
    assert "Dolby Vision" in movie.badges
    assert "HDR" in movie.badges
    assert "HEVC" in movie.badges
    assert "Atmos" in movie.badges

    ep = parse_media_filename("Series/Severance/Season 02/Severance.S02E03.1080p.WEB-DL.mkv")
    assert ep.structured is True
    assert ep.media_type == "episode"
    assert ep.series_title == "Severance"
    assert ep.season == 2
    assert ep.episode == 3
    assert "1080P" in ep.badges

    cn_ep = parse_media_filename("繁花/第05集 4K.mp4")
    assert cn_ep.structured is True
    assert cn_ep.media_type == "episode"
    assert cn_ep.series_title == "繁花"
    assert cn_ep.season == 1
    assert cn_ep.episode == 5


def test_parse_nfo_xml_strips_doctype_and_reads_fields() -> None:
    xml = """<?xml version="1.0" encoding="utf-8"?>
    <!DOCTYPE movie [<!ENTITY xxe "bad">]>
    <movie>
      <title>沙丘2</title>
      <originaltitle>Dune: Part Two</originaltitle>
      <plot>保罗·厄崔迪与弗雷曼人联手抗争。</plot>
      <tagline>Long live the fighters.</tagline>
      <year>2024</year>
      <runtime>166</runtime>
      <ratings><rating name="tmdb"><value>8.4</value></rating></ratings>
      <genre>科幻</genre>
      <genre>冒险</genre>
      <director>Denis Villeneuve</director>
      <actor><name>Timothee Chalamet</name><role>Paul Atreides</role></actor>
      <uniqueid type="tmdb">693134</uniqueid>
    </movie>
    """
    parsed = parse_nfo_xml(xml)
    assert parsed["title"] == "沙丘2"
    assert parsed["original_title"] == "Dune: Part Two"
    assert parsed["rating"] == 8.4
    assert parsed["runtime_minutes"] == 166
    assert parsed["year"] == 2024
    assert parsed["tmdb_id"] == "693134"
    assert parsed["genres"] == ["科幻", "冒险"]
    assert parsed["directors"] == ["Denis Villeneuve"]
    assert parsed["cast"][0]["name"] == "Timothee Chalamet"


def test_convert_subtitle_formats_to_webvtt() -> None:
    srt_bytes = "1\r\n00:00:01,250 --> 00:00:04,500\r\n你好，Echo 影院\r\n".encode("gb18030")
    vtt_srt = convert_subtitle_to_webvtt(srt_bytes, "srt")
    assert vtt_srt.startswith("WEBVTT")
    assert "00:00:01.250 --> 00:00:04.500" in vtt_srt
    assert "你好，Echo 影院" in vtt_srt

    ass_text = (
        "[Script Info]\nTitle: Test\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
        "Dialogue: 0,0:01:02.35,0:01:05.80,Default,,0,0,0,,{\\an8\\c&HFFFFFF&}第一行\\N第二行\n"
    ).encode()
    vtt_ass = convert_subtitle_to_webvtt(ass_text, ".ass")
    assert "00:01:02.350 --> 00:01:05.800" in vtt_ass
    assert "第一行\n第二行" in vtt_ass
    assert "\\an8" not in vtt_ass


def test_validate_remote_url_allows_lan_blocks_metadata() -> None:
    assert validate_remote_url("http://192.168.1.20:8096/") == "http://192.168.1.20:8096"
    try:
        validate_remote_url("http://169.254.169.254/latest/meta-data")
    except ValueError:
        pass
    else:
        raise AssertionError("Expected metadata IP rejection")


def _build_mock_transport() -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        host = request.url.host or ""

        # Emby / Jellyfin mock
        if host == "emby.local":
            if request.url.path == "/Users/AuthenticateByName":
                return httpx.Response(200, json={"AccessToken": "tok-emby", "User": {"Id": "u1"}})
            if request.url.path == "/System/Info":
                return httpx.Response(
                    200, json={"ServerName": "LivingRoom Emby", "Version": "4.8.0"}
                )
            if request.url.path == "/Users/u1/Items":
                return httpx.Response(
                    200,
                    json={
                        "Items": [
                            {
                                "Id": "m-emby-1",
                                "Name": "银翼杀手 2049",
                                "Type": "Movie",
                                "ProductionYear": 2017,
                                "CommunityRating": 8.0,
                                "Overview": "复制人调查员揭开深埋三十年的秘密。",
                                "Genres": ["科幻"],
                                "ImageTags": {"Primary": "tag1"},
                                "BackdropImageTags": ["b1"],
                                "RunTimeTicks": 98_400_000_000,
                                "MediaSources": [
                                    {
                                        "Id": "ms1",
                                        "MediaStreams": [
                                            {
                                                "Type": "Video",
                                                "Height": 2160,
                                                "Codec": "HEVC",
                                                "VideoRange": "HDR",
                                            },
                                            {
                                                "Type": "Subtitle",
                                                "Index": 2,
                                                "Language": "chi",
                                                "DisplayTitle": "简中特效",
                                            },
                                        ],
                                    }
                                ],
                                "UserData": {"PlaybackPositionTicks": 1_200_000_000},
                            }
                        ]
                    },
                )
            if request.url.path == "/Items/m-emby-1/Images/Primary":
                return httpx.Response(
                    200, content=b"FAKEJPEG", headers={"content-type": "image/jpeg"}
                )
            if request.url.path == "/Videos/m-emby-1/stream":
                rng = request.headers.get("range")
                if rng == "bytes=0-3":
                    return httpx.Response(
                        206,
                        content=b"VIDE",
                        headers={
                            "content-type": "video/mp4",
                            "content-range": "bytes 0-3/10",
                            "accept-ranges": "bytes",
                        },
                    )
                return httpx.Response(
                    200, content=b"VIDEOSTEAM", headers={"content-type": "video/mp4"}
                )
            if request.url.path.endswith("/Stream.vtt"):
                return httpx.Response(
                    200, content=b"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEmby Sub\n"
                )

        # WebDAV mock
        if host == "webdav.local":
            if request.method == "PROPFIND" and request.url.path in {"/", ""}:
                if request.headers.get("depth") == "0":
                    return httpx.Response(
                        207, text="<D:multistatus xmlns:D='DAV:'></D:multistatus>"
                    )
                xml = """<?xml version="1.0" encoding="utf-8"?>
                <D:multistatus xmlns:D="DAV:">
                  <D:response><D:href>/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
                  <D:response><D:href>/Oppenheimer.2023.4K.HDR.mkv</D:href><D:propstat><D:prop><D:displayname>Oppenheimer.2023.4K.HDR.mkv</D:displayname><D:getcontentlength>4096</D:getcontentlength></D:prop></D:propstat></D:response>
                  <D:response><D:href>/Oppenheimer.2023.4K.HDR.zh.srt</D:href><D:propstat><D:prop><D:displayname>Oppenheimer.2023.4K.HDR.zh.srt</D:displayname></D:prop></D:propstat></D:response>
                </D:multistatus>"""
                return httpx.Response(207, text=xml)
            if request.url.path == "/Oppenheimer.2023.4K.HDR.zh.srt":
                return httpx.Response(
                    200, content=b"1\n00:00:02,000 --> 00:00:04,000\nWebDAV Sub\n"
                )

        # TMDB mock
        if host == "api.themoviedb.org":
            if request.url.path == "/3/search/movie":
                q = (request.url.params.get("query") or "").lower()
                if "dune" in q:
                    return httpx.Response(200, json={"results": [{"id": 693134}]})
                if "oppenheimer" in q:
                    return httpx.Response(200, json={"results": [{"id": 872585}]})
                return httpx.Response(200, json={"results": []})
            if request.url.path == "/3/movie/872585":
                return httpx.Response(
                    200,
                    json={
                        "id": 872585,
                        "title": "奥本海默",
                        "original_title": "Oppenheimer",
                        "overview": "理论物理学家罗伯特·奥本海默主导研制原子弹的故事。",
                        "vote_average": 8.2,
                        "release_date": "2023-07-21",
                        "runtime": 180,
                        "genres": [{"name": "传记"}, {"name": "历史"}],
                        "credits": {
                            "crew": [{"job": "Director", "name": "Christopher Nolan"}],
                            "cast": [],
                        },
                    },
                )
            if request.url.path == "/3/movie/693134":
                return httpx.Response(
                    200,
                    json={
                        "id": 693134,
                        "title": "沙丘2",
                        "original_title": "Dune: Part Two",
                        "overview": "TMDB 刮削简介",
                        "vote_average": 8.5,
                        "release_date": "2024-03-01",
                        "runtime": 166,
                        "genres": [{"name": "科幻"}],
                        "poster_path": "/dune2.jpg",
                        "backdrop_path": "/dune2_bg.jpg",
                        "credits": {
                            "crew": [{"job": "Director", "name": "Denis Villeneuve"}],
                            "cast": [{"name": "Zendaya", "character": "Chani"}],
                        },
                    },
                )

        return httpx.Response(404, json={"detail": f"Unhandled mock URL: {url}"})

    return httpx.MockTransport(handler)


def test_cinema_router_end_to_end_local_remote_scrape_subtitles_and_progress(
    tmp_path: Path,
) -> None:
    nas_root = tmp_path / "nas"
    movie_dir = nas_root / "Movies" / "Dune 2 (2024)"
    movie_dir.mkdir(parents=True)
    (movie_dir / "Dune.Part.Two.2024.4K.HDR.HEVC.mkv").write_bytes(b"MKVDATA")
    (movie_dir / "poster.jpg").write_bytes(b"\xff\xd8\xffJPEG")
    (movie_dir / "Dune.Part.Two.2024.4K.HDR.HEVC.zh.srt").write_text(
        "1\n00:00:05,000 --> 00:00:08,000\n本地字幕测试\n",
        encoding="utf-8",
    )

    series_dir = nas_root / "Series" / "Severance" / "Season 01"
    series_dir.mkdir(parents=True)
    (series_dir / "Severance.S01E01.1080p.mkv").write_bytes(b"EP1")
    (series_dir / "Severance.S01E02.1080p.mkv").write_bytes(b"EP2")

    (nas_root / "旅行记录.mp4").write_bytes(b"CLIP")

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    mock_client = httpx.AsyncClient(transport=_build_mock_transport())
    service = CinemaLibraryService(store=store, nas_root=nas_root, http_client=mock_client)

    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    # 1. Add Emby + WebDAV sources (and verify secret redaction)
    r_emby = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "客厅 Emby",
            "kind": "emby",
            "url": "http://emby.local:8096",
            "username": "u",
            "password": "secret",
        },
    )
    assert r_emby.status_code == 200
    emby_src = r_emby.json()["source"]
    assert "password" not in emby_src
    assert emby_src["has_password"] is True
    assert emby_src["user_id"] == "u1"

    r_wd = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "Alist 网盘",
            "kind": "webdav",
            "url": "http://webdav.local:5244",
            "base_path": "/",
        },
    )
    assert r_wd.status_code == 200
    wd_src = r_wd.json()["source"]

    # 2. Configure TMDB & scrape structured items
    assert (
        client.post(
            "/api/appliance/cinema/scraper", json={"tmdb_api_key": "tmdb-key-123456"}
        ).status_code
        == 200
    )
    r_scrape = client.post("/api/appliance/cinema/scrape", json={"force": False})
    assert r_scrape.status_code == 200
    assert r_scrape.json()["scraped"] >= 1

    # 3. Fetch unified catalog
    cat = client.get("/api/appliance/cinema/catalog").json()
    titles = {it["title"]: it for it in cat["items"]}
    assert "旅行记录.mp4" in titles
    assert titles["旅行记录.mp4"]["structured"] is False

    assert "Severance" in titles
    assert titles["Severance"]["media_type"] == "series"
    assert titles["Severance"]["episode_count"] == 2
    assert [ep["code"] for ep in titles["Severance"]["episodes"]] == ["S01E01", "S01E02"]

    assert "银翼杀手 2049" in titles
    assert "奥本海默" in titles
    assert "沙丘2" in titles

    # 4. Local art, subtitle conversion (local + WebDAV), path escape rejection
    art_resp = client.get(
        "/api/appliance/cinema/local-art", params={"path": "Movies/Dune 2 (2024)/poster.jpg"}
    )
    assert art_resp.status_code == 200

    sub_resp = client.get(
        "/api/appliance/cinema/subtitles",
        params={"path": "Movies/Dune 2 (2024)/Dune.Part.Two.2024.4K.HDR.HEVC.zh.srt"},
    )
    assert sub_resp.status_code == 200
    assert "WEBVTT" in sub_resp.text
    assert "本地字幕测试" in sub_resp.text

    wd_sub = client.get(
        "/api/appliance/cinema/subtitles",
        params={"source_id": wd_src["id"], "path": "Oppenheimer.2023.4K.HDR.zh.srt"},
    )
    assert wd_sub.status_code == 200
    assert "WebDAV Sub" in wd_sub.text

    escape_resp = client.get("/api/appliance/cinema/local-art", params={"path": "../secret.jpg"})
    assert escape_resp.status_code == 400

    # 5. Emby image + Range stream proxy
    img_proxy = client.get(
        f"/api/appliance/cinema/proxy/image/{emby_src['id']}",
        params={"item_id": "m-emby-1", "type": "Primary"},
    )
    assert img_proxy.status_code == 200
    assert img_proxy.content == b"FAKEJPEG"

    stream_proxy = client.get(
        f"/api/appliance/cinema/proxy/stream/{emby_src['id']}",
        params={"item_id": "m-emby-1"},
        headers={"Range": "bytes=0-3"},
    )
    assert stream_proxy.status_code == 206
    assert stream_proxy.content == b"VIDE"
    assert stream_proxy.headers.get("content-range") == "bytes 0-3/10"

    # 6. Save watch progress & check continue_watching rail
    ep2_id = titles["Severance"]["episodes"][1]["id"]
    prog_resp = client.post(
        "/api/appliance/cinema/progress",
        json={"media_id": ep2_id, "position": 320.0, "duration": 2400.0},
    )
    assert prog_resp.status_code == 200
    cat_after = client.get("/api/appliance/cinema/catalog").json()
    cw_titles = [it["title"] for it in cat_after["continue_watching"]]
    assert "Severance" in cw_titles
    sev = next(it for it in cat_after["items"] if it["title"] == "Severance")
    assert sev["active_episode"]["code"] == "S01E02"
    assert sev["resume_seconds"] == 320.0

    # 7. Delete source
    assert client.delete(f"/api/appliance/cinema/sources/{wd_src['id']}").status_code == 200


def test_cinema_plugins_discovery_quick_connect_and_tvmaze(tmp_path: Path) -> None:
    nas_root = tmp_path / "nas"
    show_dir = nas_root / "Series" / "Severance"
    show_dir.mkdir(parents=True)
    (show_dir / "Severance.S01E01.1080p.mkv").write_bytes(b"EP1")

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host or ""
        port = request.url.port
        path = request.url.path

        if host in {"127.0.0.1", "jellyfin.local"} and port == 8096:
            if path == "/System/Info/Public":
                return httpx.Response(
                    200,
                    json={
                        "ServerName": "Home Jellyfin",
                        "ProductName": "Jellyfin Server",
                        "Version": "10.9.1",
                    },
                )
            if path == "/QuickConnect/Initiate":
                return httpx.Response(
                    200, json={"Secret": "qc-sec-1", "Code": "849201", "Authenticated": False}
                )
            if path == "/QuickConnect/Connect":
                return httpx.Response(200, json={"Authenticated": True})
            if path == "/Users/AuthenticateWithQuickConnect":
                return httpx.Response(
                    200, json={"AccessToken": "jf-qc-token", "User": {"Id": "jf-u1"}}
                )

        if host == "127.0.0.1" and port == 5244:
            if path == "/api/public/settings":
                return httpx.Response(200, json={"code": 200, "data": {"site_title": "家庭 Alist"}})
            if path == "/api/fs/list":
                return httpx.Response(
                    200,
                    json={"code": 200, "data": {"content": [{"name": "阿里云盘", "is_dir": True}]}},
                )

        if host == "api.tvmaze.com" and path == "/singlesearch/shows":
            return httpx.Response(
                200,
                json={
                    "id": 44933,
                    "name": "人生切割术",
                    "premiered": "2022-02-18",
                    "runtime": 50,
                    "rating": {"average": 8.7},
                    "genres": ["Drama", "Sci-Fi"],
                    "summary": "<p>记忆分割职场悬疑剧。</p>",
                    "image": {"original": "https://img.tvmaze.test/severance.jpg"},
                    "_embedded": {
                        "cast": [
                            {"person": {"name": "Adam Scott"}, "character": {"name": "Mark S."}}
                        ]
                    },
                },
            )

        return httpx.Response(404)

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=nas_root,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    # 1. Plugins list contains zero-config & preset providers
    plugins_resp = client.get("/api/appliance/cinema/plugins")
    assert plugins_resp.status_code == 200
    pids = {p["id"]: p for p in plugins_resp.json()["plugins"]}
    for expected in (
        "open_cinema",
        "jellyfin",
        "emby",
        "nas_media",
        "alist",
        "aliyun_pan",
        "quark_pan",
        "pan_115",
        "baidu_pan",
        "pan_123",
        "pikpak",
        "google_drive",
        "onedrive",
        "netflix",
        "youtube",
        "disney_plus",
        "apple_tv_plus",
        "prime_video",
        "crunchyroll",
        "tvmaze_scraper",
    ):
        assert expected in pids
    assert pids["tvmaze_scraper"]["enabled"] is True
    assert any(
        p["url"] == "https://iptv-org.github.io/iptv/languages/eng.m3u"
        for p in pids["iptv_m3u"]["preset_urls"]
    )

    # 2. Zero-config Open Cinema plugin toggle + same-origin SVG artwork
    assert (
        client.post(
            "/api/appliance/cinema/plugins/open_cinema/toggle", json={"enabled": True}
        ).status_code
        == 200
    )
    cat_open = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert any(
        it["source_kind"] == "plugin" and "辛特尔" in it["title"] for it in cat_open["items"]
    )
    art_ok = client.get("/api/appliance/cinema/open-art/sintel", params={"kind": "poster"})
    assert art_ok.status_code == 200
    assert "image/svg+xml" in art_ok.headers["content-type"]
    assert "辛特尔" in art_ok.text
    assert client.get("/api/appliance/cinema/open-art/unknown").status_code == 404
    assert (
        client.post(
            "/api/appliance/cinema/plugins/open_cinema/toggle", json={"enabled": False}
        ).status_code
        == 200
    )
    cat_closed = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert not any(it["source_kind"] == "plugin" for it in cat_closed["items"])

    # 3. Auto-discovery finds local Jellyfin + Alist + NAS folder
    disc = client.get("/api/appliance/cinema/discover").json()
    server_kinds = {s["kind"]: s for s in disc["servers"]}
    assert "jellyfin" in server_kinds
    assert server_kinds["jellyfin"]["supports_quick_connect"] is True
    assert "webdav" in server_kinds
    assert "/dav/阿里云盘" in server_kinds["webdav"]["mounts"]
    assert any("Series" in f["label"] for f in disc["folders"])

    # 4. Jellyfin Quick Connect 6-digit pairing auto-saves redacted source
    qc_init = client.post(
        "/api/appliance/cinema/quick-connect/initiate", json={"url": "http://127.0.0.1:8096"}
    ).json()
    assert qc_init["code"] == "849201"
    qc_poll = client.post(
        "/api/appliance/cinema/quick-connect/poll",
        json={"url": "http://127.0.0.1:8096", "secret": qc_init["secret"]},
    ).json()
    assert qc_poll["authenticated"] is True
    assert qc_poll["source"]["kind"] == "jellyfin"
    assert qc_poll["source"]["has_api_key"] is True
    assert "api_key" not in qc_poll["source"]

    # 5. Zero-key TVMaze series scrape without TMDB API key
    scrape_res = client.post("/api/appliance/cinema/scrape", json={"force": False}).json()
    assert scrape_res["ok"] is True
    assert scrape_res["scraped"] >= 1
    cat_scraped = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    sev = next(it for it in cat_scraped["items"] if it["media_type"] == "series")
    assert sev["title"] == "人生切割术"
    assert (
        sev["poster_url"]
        == "/api/appliance/cinema/art-proxy?url=https%3A%2F%2Fimg.tvmaze.test%2Fseverance.jpg"
    )


def test_parse_m3u_and_rewrite_hls_safely() -> None:
    sample = """#EXTM3U
#EXTINF:-1 tvg-id="cctv1" tvg-name="CCTV-1" tvg-logo="https://img.example.test/cctv1.png" group-title="央视,高清",CCTV-1 综合 4K
#EXTVLCOPT:http-user-agent=EchoTV
https://cdn.example.test/live/cctv1.m3u8
#EXTINF:-1 tvg-id="bad",Blocked Metadata
http://169.254.169.254/latest/meta-data
#EXTINF:-1 tvg-id="unsafe",Javascript Bad
javascript:alert(1)
"""
    items = parse_m3u_playlist(
        sample, source_id="iptv_1", source_name="测试 IPTV", ffmpeg_available=True
    )
    assert len(items) == 1
    first = items[0]
    assert first["title"] == "CCTV-1 综合 4K"
    assert first["source_kind"] == "iptv"
    assert first["is_live"] is True
    assert first["genres"] == ["央视,高清"]
    assert "直播" in first["badges"] and "HLS" in first["badges"] and "4K" in first["badges"]
    assert "/api/appliance/cinema/proxy/iptv/iptv_1?url=" in first["stream_url"]
    assert "/api/appliance/cinema/proxy/iptv-remux/iptv_1?url=" in first["fallback_stream_url"]

    hls_manifest = """#EXTM3U
#EXT-X-VERSION:3
#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"
#EXTINF:6.0,
seg001.ts
https://169.254.169.254/steal.ts
"""
    rewritten = rewrite_m3u8_playlist(
        hls_manifest,
        base_url="https://cdn.example.test/live/master.m3u8",
        source_id="iptv_1",
    )
    assert (
        'URI="/api/appliance/cinema/proxy/iptv/iptv_1?url=https%3A%2F%2Fcdn.example.test%2Flive%2Fkeys%2Fenc.key"'
        in rewritten
    )
    assert (
        "/api/appliance/cinema/proxy/iptv/iptv_1?url=https%3A%2F%2Fcdn.example.test%2Flive%2Fseg001.ts"
        in rewritten
    )
    assert "169.254.169.254" not in rewritten


def test_streaming_channels_watchlist_iptv_and_stremio_end_to_end(tmp_path: Path) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path

        if host == "iptv.test":
            if path == "/cn.m3u":
                body = (
                    "#EXTM3U\n"
                    '#EXTINF:-1 tvg-id="demo1" tvg-logo="https://iptv.test/logo.png" group-title="卫视直播",测试卫视 1080P\n'
                    "https://iptv.test/hls/demo1.m3u8\n"
                )
                return httpx.Response(200, text=body)
            if path == "/hls/demo1.m3u8":
                return httpx.Response(
                    200,
                    headers={"Content-Type": "application/vnd.apple.mpegurl"},
                    text="#EXTM3U\n#EXTINF:4.0,\nseg1.ts\n",
                )

        if host == "stremio.test":
            if path == "/manifest.json":
                return httpx.Response(
                    200,
                    json={
                        "id": "org.test.addon",
                        "version": "1.2.0",
                        "name": "测试开放片单插件",
                        "resources": ["catalog", "meta", "stream"],
                        "types": ["movie", "series"],
                        "catalogs": [
                            {"type": "series", "id": "top", "name": "热门剧集"},
                            {
                                "type": "movie",
                                "id": "search-only",
                                "extra": [{"name": "search", "isRequired": True}],
                            },
                        ],
                    },
                )
            if path == "/catalog/series/top.json":
                return httpx.Response(
                    200,
                    json={
                        "metas": [
                            {
                                "id": "tt0903747",
                                "type": "series",
                                "name": "绝命毒师",
                                "releaseInfo": "2008-2013",
                                "imdbRating": "9.5",
                                "genres": ["Crime", "Drama"],
                                "poster": "https://img.stremio.test/bb.jpg",
                                "description": "高分美剧经典。",
                            }
                        ]
                    },
                )
            if path == "/meta/series/tt0903747.json":
                return httpx.Response(
                    200,
                    json={
                        "meta": {
                            "id": "tt0903747",
                            "name": "绝命毒师",
                            "videos": [
                                {
                                    "id": "tt0903747:1:1",
                                    "title": "试播集",
                                    "season": 1,
                                    "episode": 1,
                                },
                                {
                                    "id": "tt0903747:1:2",
                                    "title": "袋中之猫",
                                    "season": 1,
                                    "episode": 2,
                                },
                            ],
                        }
                    },
                )
            if path == "/stream/series/tt0903747:1:1.json":
                return httpx.Response(
                    200,
                    json={
                        "streams": [
                            {
                                "name": "HLS 主线路",
                                "title": "1080P 直连",
                                "url": "https://cdn.stremio.test/s01e01.m3u8",
                            },
                            {
                                "name": "外部官网",
                                "title": "跳转正版平台",
                                "externalUrl": "https://www.iqiyi.com/",
                            },
                            {"name": "非法协议", "url": "javascript:alert(1)"},
                        ]
                    },
                )

        return httpx.Response(404)

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=None,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth("local:bob")))
    client = TestClient(app)

    # 1. Twelve official streaming channel plugins enabled by default (6 CN + 6 Global) + channel SVG art
    plugins = {p["id"]: p for p in client.get("/api/appliance/cinema/plugins").json()["plugins"]}
    for cid in (
        "iqiyi",
        "tencent_video",
        "youku",
        "mgtv",
        "bilibili",
        "cctv",
        "netflix",
        "youtube",
        "disney_plus",
        "apple_tv_plus",
        "prime_video",
        "crunchyroll",
    ):
        assert plugins[cid]["enabled"] is True
        assert plugins[cid]["category"] == "streaming"
    assert plugins["max_hbo"]["enabled"] is False
    assert plugins["tubi"]["enabled"] is False
    assert "iptv_m3u" in plugins and "stremio_addon" in plugins

    art = client.get("/api/appliance/cinema/channel-art/iqiyi")
    assert art.status_code == 200 and "爱奇艺" in art.text
    netflix_art = client.get("/api/appliance/cinema/channel-art/netflix")
    assert netflix_art.status_code == 200 and "Netflix" in netflix_art.text

    # Toggling a streaming channel hides it from active channels
    toggle_off = client.post("/api/appliance/cinema/plugins/mgtv/toggle", json={"enabled": False})
    assert toggle_off.status_code == 200
    assert all(ch["id"] != "mgtv" for ch in toggle_off.json()["channels"])
    client.post("/api/appliance/cinema/plugins/mgtv/toggle", json={"enabled": True})

    # 2. Watchlist CRUD + validation
    bad_wl = client.post(
        "/api/appliance/cinema/watchlist",
        json={"title": "坏链接", "channel_id": "iqiyi", "url": "javascript:alert(1)"},
    )
    assert bad_wl.status_code == 400

    added = client.post(
        "/api/appliance/cinema/watchlist",
        json={
            "title": "庆余年 第二季",
            "channel_id": "tencent_video",
            "channel_name": "腾讯视频",
            "url": "https://v.qq.com/x/search/?q=%E5%BA%86%E4%BD%99%E5%B9%B4",
            "note": "杜比视界",
        },
    )
    assert added.status_code == 200
    wl_id = added.json()["item"]["id"]
    assert any(
        w["title"] == "庆余年 第二季"
        for w in client.get("/api/appliance/cinema/watchlist").json()["watchlist"]
    )

    # 3. Connect IPTV M3U source & Stremio Addon source
    iptv_save = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "中文测试 IPTV",
            "kind": "iptv",
            "url": "https://iptv.test/cn.m3u",
            "verify": True,
        },
    )
    assert iptv_save.status_code == 200
    iptv_sid = iptv_save.json()["source"]["id"]

    stremio_save = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "测试开放插件",
            "kind": "stremio",
            "url": "https://stremio.test/manifest.json",
            "verify": True,
        },
    )
    assert stremio_save.status_code == 200
    stremio_sid = stremio_save.json()["source"]["id"]

    # 4. Unified catalog merges IPTV live channels + Stremio metas + channels + watchlist
    catalog = client.get("/api/appliance/cinema/catalog").json()
    assert len(catalog["channels"]) == 12
    assert sum(1 for c in catalog["channels"] if c["region"] == "cn") == 6
    assert sum(1 for c in catalog["channels"] if c["region"] == "global") == 6
    assert any(w["id"] == wl_id for w in catalog["watchlist"])
    assert any(
        it["source_kind"] == "iptv" and it["title"] == "测试卫视 1080P" for it in catalog["items"]
    )
    assert any(
        it["source_kind"] == "stremio" and it["title"] == "绝命毒师" for it in catalog["items"]
    )

    # 5. IPTV proxy rewrites m3u8 segments cleanly & blocks metadata IP
    proxy_ok = client.get(
        f"/api/appliance/cinema/proxy/iptv/{iptv_sid}",
        params={"url": "https://iptv.test/hls/demo1.m3u8"},
    )
    assert proxy_ok.status_code == 200
    assert (
        f"/api/appliance/cinema/proxy/iptv/{iptv_sid}?url=https%3A%2F%2Fiptv.test%2Fhls%2Fseg1.ts"
        in proxy_ok.text
    )
    assert (
        client.get(
            f"/api/appliance/cinema/proxy/iptv/{iptv_sid}",
            params={"url": "http://169.254.169.254/meta"},
        ).status_code
        == 400
    )

    # 6. Stremio meta + lazy stream lookup
    meta_resp = client.get(f"/api/appliance/cinema/stremio/meta/{stremio_sid}/series/tt0903747")
    assert meta_resp.status_code == 200
    assert len(meta_resp.json()["episodes"]) == 2

    streams_resp = client.get(
        f"/api/appliance/cinema/stremio/streams/{stremio_sid}/series/tt0903747:1:1"
    )
    assert streams_resp.status_code == 200
    streams = streams_resp.json()["streams"]
    assert len(streams) == 2
    assert (
        streams[0]["url"] == "https://cdn.stremio.test/s01e01.m3u8" and streams[0]["is_hls"] is True
    )
    assert streams[1]["external_url"] == "https://www.iqiyi.com"

    # 7. Built-in demo M3U & demo Stremio endpoints + relative preset URL resolution
    assert "#EXTM3U" in client.get("/api/appliance/cinema/demo-iptv.m3u").text
    assert (
        client.get("/api/appliance/cinema/demo-stremio/manifest.json").json()["id"]
        == "org.echo.cinema.demo"
    )
    assert (
        len(
            client.get(
                "/api/appliance/cinema/demo-stremio/catalog/movie/echo-open-cinema.json"
            ).json()["metas"]
        )
        == 6
    )
    assert (
        client.get("/api/appliance/cinema/demo-stremio/stream/movie/echo:sintel.json")
        .json()["streams"][0]["url"]
        .endswith("/open-stream/sintel")
    )

    rel_toggle = client.post(
        "/api/appliance/cinema/plugins/stremio_addon/toggle",
        json={
            "enabled": True,
            "url": "/api/appliance/cinema/demo-stremio/manifest.json",
            "verify": False,
        },
    )
    assert rel_toggle.status_code == 200
    assert (
        rel_toggle.json()["source"]["url"]
        == "http://testserver/api/appliance/cinema/demo-stremio/manifest.json"
    )

    # Delete watchlist item
    assert client.delete(f"/api/appliance/cinema/watchlist/{wl_id}").status_code == 200
    assert client.get("/api/appliance/cinema/watchlist").json()["watchlist"] == []


def test_zero_key_cinemeta_bangumi_art_cache_and_manual_match(tmp_path: Path) -> None:
    nas_root = tmp_path / "nas"
    movies_dir = nas_root / "Movies"
    movies_dir.mkdir(parents=True)
    (movies_dir / "流浪地球.2019.4K.HDR.mkv").write_bytes(b"MOVIE")

    upstream_image_hits = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal upstream_image_hits
        host = (request.url.host or "").lower()
        path = request.url.path

        if host == "v3-cinemeta.strem.io":
            if path.startswith("/catalog/movie/top/search="):
                return httpx.Response(
                    200,
                    json={
                        "metas": [
                            {
                                "id": "tt7605074",
                                "imdb_id": "tt7605074",
                                "name": "The Wandering Earth",
                                "releaseInfo": "2019",
                                "imdbRating": "5.9",
                                "poster": "https://images.metahub.space/poster/small/tt7605074/img",
                                "background": "https://images.metahub.space/background/medium/tt7605074/img",
                            }
                        ]
                    },
                )
            if path == "/meta/movie/tt7605074.json":
                return httpx.Response(
                    200,
                    json={
                        "meta": {
                            "id": "tt7605074",
                            "name": "The Wandering Earth",
                            "releaseInfo": "2019",
                            "imdbRating": "5.9",
                            "runtime": "125 min",
                            "genres": ["Action", "Sci-Fi"],
                            "director": ["Frant Gwo"],
                            "cast": ["Wu Jing"],
                            "description": "Solar crisis forces humanity to propel Earth.",
                            "poster": "https://images.metahub.space/poster/small/tt7605074/img",
                            "background": "https://images.metahub.space/background/medium/tt7605074/img",
                        }
                    },
                )

        if host == "api.bgm.tv" and path.startswith("/search/subject/"):
            return httpx.Response(
                200,
                json={
                    "list": [
                        {
                            "id": 274208,
                            "type": 6,
                            "name": "流浪地球",
                            "name_cn": "流浪地球",
                            "air_date": "2019-02-05",
                            "summary": "太阳即将毁灭，人类开启流浪地球计划。",
                            "rating": {"score": 7.9},
                            "images": {"large": "http://lain.bgm.tv/pic/cover/l/wandering.jpg"},
                        }
                    ]
                },
            )

        if host in {"images.metahub.space", "lain.bgm.tv"}:
            upstream_image_hits += 1
            return httpx.Response(
                200,
                headers={"Content-Type": "image/jpeg"},
                content=b"\xff\xd8\xff\xe0REALPOSTER",
            )

        if host == "bad.test":
            return httpx.Response(
                200, headers={"Content-Type": "text/html"}, text="<html>bad</html>"
            )

        return httpx.Response(404)

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=nas_root,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    # 1. Manual full scrape runs Cinemeta + Bangumi with zero TMDB key
    scrape_res = client.post("/api/appliance/cinema/scrape", json={"force": False})
    assert scrape_res.status_code == 200
    assert scrape_res.json()["scraped"] >= 1

    cat = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert "scrape_status" in cat
    movie = next(it for it in cat["items"] if it["title"] == "流浪地球")
    assert movie["year"] == 2019
    assert movie["overview"] == "太阳即将毁灭，人类开启流浪地球计划。"
    assert movie["directors"] == ["Frant Gwo"]
    assert "/api/appliance/cinema/art-proxy?url=" in movie["poster_url"]
    assert "lain.bgm.tv" in movie["poster_url"]
    assert "images.metahub.space" in movie["backdrop_url"]

    # 2. /art-proxy caches on disk (pre-warmed or first fetch) and avoids duplicate upstream calls
    upstream_image_hits = 0
    proxy_url = "https://images.metahub.space/poster/medium/tt1727587/img"
    r1 = client.get("/api/appliance/cinema/art-proxy", params={"url": proxy_url})
    r2 = client.get("/api/appliance/cinema/art-proxy", params={"url": proxy_url})
    assert r1.status_code == 200 and r1.content == b"\xff\xd8\xff\xe0REALPOSTER"
    assert r2.status_code == 200 and r2.content == b"\xff\xd8\xff\xe0REALPOSTER"
    assert upstream_image_hits == 1

    # SSRF block, HTML rejection, and SVG fallback on down upstream
    assert (
        client.get(
            "/api/appliance/cinema/art-proxy", params={"url": "http://169.254.169.254/latest"}
        ).status_code
        == 400
    )
    assert (
        client.get(
            "/api/appliance/cinema/art-proxy", params={"url": "https://bad.test/page"}
        ).status_code
        == 502
    )
    fallback_art = client.get(
        "/api/appliance/cinema/art-proxy",
        params={
            "url": "https://down.test/missing.jpg",
            "fallback_slug": "sintel",
            "kind": "poster",
        },
    )
    assert (
        fallback_art.status_code == 200 and "image/svg+xml" in fallback_art.headers["content-type"]
    )

    # 3. Search candidates & apply custom match override
    search_resp = client.get(
        "/api/appliance/cinema/scrape/search", params={"q": "流浪地球", "media_type": "movie"}
    )
    assert search_resp.status_code == 200
    cands = search_resp.json()["candidates"]
    assert len(cands) >= 1 and all(
        c["poster_url"].startswith("/api/appliance/cinema/art-proxy") for c in cands
    )

    apply_resp = client.post(
        "/api/appliance/cinema/scrape/apply",
        json={
            "item_id": movie["id"],
            "media_type": "movie",
            "provider": "manual",
            "title": "流浪地球（重制海报）",
            "overview": "手动指定新海报与简介",
            "year": 2019,
            "rating": 8.8,
            "poster_path": "https://images.metahub.space/poster/medium/tt7605074/img",
            "backdrop_path": "https://images.metahub.space/background/medium/tt7605074/img",
        },
    )
    assert apply_resp.status_code == 200
    cat_after = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    updated_movie = next(it for it in cat_after["items"] if it["id"] == movie["id"])
    assert updated_movie["title"] == "流浪地球（重制海报）"
    assert "tt7605074" in updated_movie["poster_url"]

    # 4. Scrape status & auto_scrape config toggle
    assert (
        client.get("/api/appliance/cinema/scrape/status").json()["scrape_status"]["running"]
        is False
    )
    upd = client.post("/api/appliance/cinema/scraper", json={"auto_scrape": False}).json()
    assert upd["scraper"]["auto_scrape"] is False


def test_scraper_rejects_unrelated_bangumi_and_preserves_chinese_title() -> None:
    import asyncio

    import httpx
    from appliance.cinema.scraper import scrape_bangumi_metadata, scrape_unified_metadata

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "api.bgm.tv/search/subject/" in url:
            return httpx.Response(
                200,
                json={
                    "list": [
                        {
                            "id": 211048,
                            "type": 2,
                            "name": "Rainbow Sea",
                            "name_cn": "星游记之风暴法米拉",
                            "air_date": "2017-08-11",
                            "images": {"large": "https://lain.bgm.tv/pic/cover/l/demo.jpg"},
                        }
                    ]
                },
            )
        if "v3-cinemeta.strem.io/meta/movie/tt1727587.json" in url:
            return httpx.Response(
                200,
                json={
                    "meta": {
                        "id": "tt1727587",
                        "name": "Sintel",
                        "releaseInfo": "2010",
                        "imdbRating": "7.4",
                        "poster": "https://images.metahub.space/poster/medium/tt1727587/img",
                        "background": "https://images.metahub.space/background/medium/tt1727587/img",
                    }
                },
            )
        return httpx.Response(404, json={})

    async def _run() -> None:
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            bgm = await scrape_bangumi_metadata("辛特尔 · 寻龙记", 2010, "movie", client=client)
            assert bgm is None

            unified = await scrape_unified_metadata(
                "辛特尔 · 寻龙记",
                2010,
                "movie",
                original_title="Sintel",
                imdb_id="tt1727587",
                scraper_cfg={},
                plugin_states={"tvmaze_scraper": True},
                client=client,
            )
            assert unified is not None
            assert unified["title"] == "辛特尔 · 寻龙记"
            assert unified["original_title"] == "Sintel"
            assert unified["imdb_id"] == "tt1727587"
            assert (
                unified["poster_path"] == "https://images.metahub.space/poster/medium/tt1727587/img"
            )

    asyncio.run(_run())


def test_tmdb_dual_auth_and_key_verification(tmp_path: Path) -> None:
    import asyncio

    from appliance.cinema.sources import build_tmdb_auth, scrape_tmdb_metadata

    bearer_token = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJlY2hvLXR2In0.signature123"
    assert build_tmdb_auth("valid-v3-key") == (
        {"api_key": "valid-v3-key"},
        {"Accept": "application/json"},
        "api_key",
    )
    assert build_tmdb_auth(f"Bearer {bearer_token}") == (
        {},
        {"Accept": "application/json", "Authorization": f"Bearer {bearer_token}"},
        "bearer",
    )

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        auth_header = request.headers.get("authorization", "")
        api_key_param = request.url.params.get("api_key", "")

        if path == "/3/configuration":
            if api_key_param == "valid-v3-key" or auth_header == f"Bearer {bearer_token}":
                return httpx.Response(
                    200,
                    json={"images": {"secure_base_url": "https://image.tmdb.org/t/p/"}},
                )
            return httpx.Response(401, json={"status_message": "Invalid API key"})

        if path == "/3/search/movie" and auth_header == f"Bearer {bearer_token}":
            return httpx.Response(200, json={"results": [{"id": 12345, "title": "流浪地球"}]})

        if path == "/3/movie/12345" and auth_header == f"Bearer {bearer_token}":
            return httpx.Response(
                200,
                json={
                    "id": 12345,
                    "title": "流浪地球",
                    "original_title": "The Wandering Earth",
                    "release_date": "2019-02-05",
                    "vote_average": 7.9,
                    "poster_path": "/poster.jpg",
                    "backdrop_path": "/backdrop.jpg",
                    "credits": {"crew": [], "cast": []},
                },
            )
        return httpx.Response(404, json={})

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=tmp_path / "nas",
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    r_v3 = client.post(
        "/api/appliance/cinema/scraper/test-tmdb", json={"tmdb_api_key": "valid-v3-key"}
    )
    assert r_v3.status_code == 200
    assert r_v3.json()["auth_mode"] == "api_key"

    r_v4 = client.post(
        "/api/appliance/cinema/scraper/test-tmdb",
        json={"tmdb_api_key": f"Bearer {bearer_token}"},
    )
    assert r_v4.status_code == 200
    assert r_v4.json()["auth_mode"] == "bearer"

    r_bad = client.post("/api/appliance/cinema/scraper/test-tmdb", json={"tmdb_api_key": "bad-key"})
    assert r_bad.status_code == 400
    assert "无效" in r_bad.json()["detail"]

    saved = client.post(
        "/api/appliance/cinema/scraper", json={"tmdb_api_key": f"Bearer {bearer_token}"}
    )
    assert saved.status_code == 200
    assert saved.json()["scraper"]["has_tmdb_api_key"] is True

    r_stored = client.post("/api/appliance/cinema/scraper/test-tmdb", json={"tmdb_api_key": ""})
    assert r_stored.status_code == 200
    assert r_stored.json()["auth_mode"] == "bearer"

    async def _scrape_v4() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            meta = await scrape_tmdb_metadata("流浪地球", 2019, "movie", bearer_token, client=c)
            assert meta is not None
            assert meta["tmdb_id"] == "12345"
            assert meta["poster_path"] == "/poster.jpg"

    asyncio.run(_scrape_v4())


def test_cinema_favorites_and_watched_state_persistence(tmp_path: Path) -> None:
    nas_root = tmp_path / "nas"
    movies_dir = nas_root / "Movies"
    movies_dir.mkdir(parents=True)
    (movies_dir / "Interstellar.2014.4K.mkv").write_bytes(b"MOVIE")

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(store=store, nas_root=nas_root)

    app_alice = FastAPI()
    app_alice.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client_alice = TestClient(app_alice)

    app_bob = FastAPI()
    app_bob.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:bob"))
    )
    client_bob = TestClient(app_bob)

    cat0 = client_alice.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    movie_id = cat0["items"][0]["id"]
    assert cat0["items"][0]["is_favorite"] is False
    assert cat0["items"][0]["completed"] is False
    assert cat0["stats"]["favorites_count"] == 0

    # Save progress so it shows in continue_watching first
    client_alice.post(
        "/api/appliance/cinema/progress",
        json={"media_id": movie_id, "position": 120, "duration": 3600},
    )
    cat_cw = client_alice.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert len(cat_cw["continue_watching"]) == 1

    # Mark favorite + watched for alice
    upd = client_alice.post(
        "/api/appliance/cinema/item-state",
        json={"item_id": movie_id, "favorite": True, "watched": True},
    )
    assert upd.status_code == 200
    assert upd.json()["is_favorite"] is True
    assert upd.json()["completed"] is True

    cat1 = client_alice.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert cat1["items"][0]["is_favorite"] is True
    assert cat1["items"][0]["completed"] is True
    assert cat1["stats"]["favorites_count"] == 1
    assert cat1["continue_watching"] == []

    # Per-actor isolation: bob has untouched favorite/watched state
    cat_bob = client_bob.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert cat_bob["items"][0]["is_favorite"] is False
    assert cat_bob["items"][0]["completed"] is False
    assert cat_bob["stats"]["favorites_count"] == 0

    # Unmark favorite + watched for alice
    upd2 = client_alice.post(
        "/api/appliance/cinema/item-state",
        json={"item_id": movie_id, "favorite": False, "watched": False},
    )
    assert upd2.status_code == 200
    assert upd2.json()["is_favorite"] is False
    assert upd2.json()["completed"] is False


def test_plugin_save_retry_and_disable_use_the_same_persisted_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "cinema.json"
    store = CinemaStateStore(path)
    service = CinemaLibraryService(store=store)
    fetch = AsyncMock(return_value=([], "user"))
    monkeypatch.setattr("appliance.cinema.service.emby_fetch_catalog_items", fetch)
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)
    endpoint = "/api/appliance/cinema/plugins/jellyfin/toggle"
    data = {"url": "http://192.168.1.40:8096", "username": "alice", "enabled": True}
    first = client.post(endpoint, json={**data, "password": "example"}).json()["source"]
    retry = client.post(endpoint, json={**data, "url": data["url"] + "/"}).json()["source"]
    assert retry["id"] == first["id"]
    assert retry["has_password"]
    assert len(store.list_sources()) == 1
    catalog = "/api/appliance/cinema/catalog?refresh=true"
    assert client.get(catalog).json()["stats"]["sources_connected"] == 1
    assert fetch.await_count == 1

    off = client.post(endpoint, json={"enabled": False}).json()
    assert not next(p for p in off["plugins"] if p["id"] == "jellyfin")["enabled"]
    assert client.get(catalog).json()["stats"]["sources_connected"] == 0
    assert fetch.await_count == 1
    reloaded = CinemaStateStore(path)
    assert not reloaded.list_sources()[0]["enabled"]
    assert not next(
        p
        for p in CinemaLibraryService(store=reloaded).list_plugins_with_status()
        if p["id"] == "jellyfin"
    )["connected_count"]
    on = client.post(endpoint, json={"enabled": True}).json()
    assert next(p for p in on["plugins"] if p["id"] == "jellyfin")["connected_count"] == 1
    assert store.get_source(first["id"])["enabled"]
    assert store.get_source(first["id"])["url"].rstrip("/") == data["url"]
    assert client.get(catalog).json()["stats"]["sources_connected"] == 1
    assert fetch.await_count == 2


def test_plugin_toggle_keeps_separate_webdav_mounts_and_legacy_sources(tmp_path: Path) -> None:
    store = CinemaStateStore(tmp_path / "cinema.json")
    app = FastAPI()
    app.include_router(
        create_cinema_router(
            service=CinemaLibraryService(store=store), authenticator=_StubAuth("local:alice")
        )
    )
    client = TestClient(app)
    endpoint = "/api/appliance/cinema/plugins"
    for plugin in ("alist", "webdav_nas"):
        response = client.post(
            f"{endpoint}/{plugin}/toggle",
            json={
                "url": "http://192.168.1.40",
                "base_path": "/dav",
                "enabled": True,
            },
        )
        assert response.status_code == 200
    assert len(store.list_sources()) == 2
    client.post(f"{endpoint}/webdav_nas/toggle", json={"enabled": False})
    assert [s["enabled"] for s in store.list_sources()] == [True, False]
    legacy = store.upsert_source({"kind": "emby", "url": "http://192.168.1.41:8096"})
    client.post(f"{endpoint}/emby/toggle", json={"enabled": False})
    assert not store.get_source(legacy["id"])["enabled"]


def test_community_custom_plugin_studio_share_import_stars_and_artwork(tmp_path: Path) -> None:
    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(store=store, nas_root=None)

    app_alice = FastAPI()
    app_alice.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client_alice = TestClient(app_alice)

    app_bob = FastAPI()
    app_bob.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:bob"))
    )
    client_bob = TestClient(app_bob)

    # 1. Built-in plugin cards all serve bespoke dark-glass SVG covers
    for built_in_id in ("open_cinema", "jellyfin", "pikpak", "tmdb_scraper"):
        art_resp = client_alice.get(f"/api/appliance/cinema/channel-art/{built_in_id}")
        assert art_resp.status_code == 200
        assert "image/svg+xml" in art_resp.headers["content-type"]

    # 2. Alice authors a custom streaming channel plugin -> persisted, visible in channels & gets SVG cover
    created = client_alice.post(
        "/api/appliance/cinema/plugins/custom",
        json={
            "name": "4K 纪录片剧场",
            "source_kind": "channel",
            "region": "global",
            "author": "影迷Alice",
            "summary": "精选全球 4K 自然与科技纪录片大屏直达。",
            "accent": "#14b8a6",
            "badge": "4K 纪录",
            "tags": ["4K", "纪录片", "海外"],
            "home_url": "https://docs.example.test/",
            "search_url_template": "https://docs.example.test/search?q={query}",
        },
    )
    assert created.status_code == 200
    created_body = created.json()
    custom_plugin = created_body["plugin"]
    custom_id = custom_plugin["id"]
    share_code = created_body["share_code"]
    assert custom_id.startswith("custom_")
    assert share_code.startswith("echo-cinema://v1/")
    assert any(
        ch["id"] == custom_id and ch["region"] == "global" for ch in created_body["channels"]
    )

    custom_art = client_alice.get(f"/api/appliance/cinema/channel-art/{custom_id}")
    assert custom_art.status_code == 200
    assert "image/svg+xml" in custom_art.headers["content-type"]
    assert "4K 纪录片剧场" in custom_art.text

    # 3. Starring plugin aggregates per-actor stars cleanly
    star_res = client_alice.post(f"/api/appliance/cinema/plugins/{custom_id}/star")
    assert star_res.status_code == 200
    assert star_res.json()["starred"] is True
    assert star_res.json()["star_count"] == 1
    bob_star = client_bob.post(f"/api/appliance/cinema/plugins/{custom_id}/star")
    assert bob_star.status_code == 200
    assert bob_star.json()["starred"] is True
    assert bob_star.json()["star_count"] == 2

    # 4. Import share code into Bob's separate store & test security rejection on unsafe URLs
    bob_store = CinemaStateStore(tmp_path / "state" / "bob_cinema.json")
    bob_service = CinemaLibraryService(store=bob_store, nas_root=None)
    bob_app = FastAPI()
    bob_app.include_router(
        create_cinema_router(service=bob_service, authenticator=_StubAuth("local:bob"))
    )
    bob_import_client = TestClient(bob_app)

    imported = bob_import_client.post(
        "/api/appliance/cinema/plugins/import",
        json={"code": share_code, "auto_connect": True},
    )
    assert imported.status_code == 200
    imp_plugin = imported.json()["plugin"]
    assert imp_plugin["name"] == "4K 纪录片剧场"
    assert imp_plugin["community_origin"] == "community"
    assert any(ch["id"] == imp_plugin["id"] for ch in imported.json()["channels"])

    bad_xss = bob_import_client.post(
        "/api/appliance/cinema/plugins/import",
        json={
            "manifest": {
                "name": "XSS 插件",
                "source_kind": "channel",
                "home_url": "javascript:alert(1)",
            }
        },
    )
    assert bad_xss.status_code == 400

    bad_ssrf = bob_import_client.post(
        "/api/appliance/cinema/plugins/import",
        json={
            "manifest": {
                "name": "SSRF 插件",
                "source_kind": "iptv",
                "preset_url": "http://169.254.169.254/latest",
            }
        },
    )
    assert bad_ssrf.status_code == 400

    # 5. Delete custom plugin removes it from catalog and channels
    deleted = client_alice.delete(f"/api/appliance/cinema/plugins/custom/{custom_id}")
    assert deleted.status_code == 200
    assert all(ch["id"] != custom_id for ch in deleted.json()["channels"])
    assert all(p["id"] != custom_id for p in deleted.json()["plugins"])


def test_ssrf_dns_redirect_and_iptv_allowlist_guards(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for blocked in (
        "http://127.0.0.1/secret",
        "http://localhost/admin",
        "http://192.168.1.10/nas",
        "http://10.0.0.5/internal",
        "http://169.254.169.254/latest",
    ):
        with pytest.raises(ValueError):
            validate_remote_url(blocked, require_public=True)

    orig_getaddrinfo = socket.getaddrinfo

    def fake_getaddrinfo(host: str, port: object, *args: object, **kwargs: object):
        if host == "rebind.example.test":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]
        return orig_getaddrinfo(host, port, *args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(ValueError):
        validate_remote_url("https://rebind.example.test/poster.jpg", require_public=True)

    def handler(request: httpx.Request) -> httpx.Response:
        host = (request.url.host or "").lower()
        if host == "redir.example.test":
            return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest"})
        if host == "iptv.example.test":
            if request.url.path == "/list.m3u":
                return httpx.Response(
                    200, text="#EXTM3U\n#EXTINF:-1,CH1\nhttps://iptv.example.test/live/ch1.m3u8\n"
                )
            if request.url.path == "/live/ch1.m3u8":
                return httpx.Response(
                    200,
                    text="#EXTM3U\n#EXTINF:5,\nseg0.ts\n",
                    headers={"Content-Type": "application/vnd.apple.mpegurl"},
                )
        return httpx.Response(404)

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=None,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    redir_resp = client.get(
        "/api/appliance/cinema/art-proxy", params={"url": "https://redir.example.test/img.jpg"}
    )
    assert redir_resp.status_code == 400

    src_resp = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "IPTV",
            "kind": "iptv",
            "url": "https://iptv.example.test/list.m3u",
            "verify": False,
        },
    )
    assert src_resp.status_code == 200
    sid = src_resp.json()["source"]["id"]

    ok_proxy = client.get(
        f"/api/appliance/cinema/proxy/iptv/{sid}",
        params={"url": "https://iptv.example.test/live/ch1.m3u8"},
    )
    assert ok_proxy.status_code == 200
    bad_proxy = client.get(
        f"/api/appliance/cinema/proxy/iptv/{sid}", params={"url": "http://10.0.0.1/secret"}
    )
    assert bad_proxy.status_code == 400


def test_art_cache_lru_eviction_and_subtitle_hardening(tmp_path: Path) -> None:
    from appliance.cinema.scraper import CinemaArtCache

    cache = CinemaArtCache(tmp_path / "art", max_entries=2, max_total_bytes=20)
    u1, u2, u3 = (
        "https://img.example.test/1.jpg",
        "https://img.example.test/2.jpg",
        "https://img.example.test/3.jpg",
    )
    cache.put_cached(u1, b"12345678", "image/jpeg")
    cache.put_cached(u2, b"abcdefgh", "image/jpeg")
    os.utime(cache._entry_paths(u1)[0], (100.0, 100.0))
    os.utime(cache._entry_paths(u2)[0], (200.0, 200.0))
    assert cache.get_cached(u1) is not None  # refreshes u1 mtime to current time
    cache.put_cached(u3, b"zzzzzzzz", "image/jpeg")
    assert cache.get_cached(u1) is not None
    assert cache.get_cached(u2) is None
    assert cache.get_cached(u3) is not None

    srt = b"1\n0:01:02,50 --> 0:01:05,5\n{\\an8}Alpha --> Beta\n"
    vtt = convert_subtitle_to_webvtt(srt, ".srt")
    assert "00:01:02.500 --> 00:01:05.500" in vtt
    assert "Alpha --> Beta" in vtt
    assert "\\an8" not in vtt

    with pytest.raises(ValueError):
        convert_subtitle_to_webvtt(b"x" * (4 * 1024 * 1024 + 1), ".srt")


def test_webdav_xxe_lang_stremio_imdb_and_plex_discovery(tmp_path: Path) -> None:
    from appliance.cinema.discovery import _probe_plex
    from appliance.cinema.open_protocols import stremio_fetch_catalog_items
    from appliance.cinema.sources import _parse_propfind_xml, webdav_crawl_items

    with pytest.raises(ValueError):
        _parse_propfind_xml(
            '<?xml version="1.0"?><!DOCTYPE foo><D:multistatus xmlns:D="DAV:"/>', "http://wd.local/"
        )

    def handler(request: httpx.Request) -> httpx.Response:
        host = (request.url.host or "").lower()
        if host == "wd.local":
            xml = """<?xml version="1.0" encoding="utf-8"?>
            <D:multistatus xmlns:D="DAV:">
              <D:response><D:href>/Movies/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
              <D:response><D:href>/Movies/Arrival.2016.4K.mkv</D:href><D:propstat><D:prop><D:displayname>Arrival.2016.4K.mkv</D:displayname></D:prop></D:propstat></D:response>
              <D:response><D:href>/Movies/Arrival.2016.4K.en.srt</D:href><D:propstat><D:prop><D:displayname>Arrival.2016.4K.en.srt</D:displayname></D:prop></D:propstat></D:response>
            </D:multistatus>"""
            return httpx.Response(207, text=xml)
        if host == "stremio.local":
            if request.url.path == "/manifest.json":
                return httpx.Response(
                    200,
                    json={
                        "id": "demo",
                        "name": "Demo",
                        "catalogs": [{"type": "movie", "id": "top"}],
                    },
                )
            if request.url.path == "/catalog/movie/top.json":
                return httpx.Response(
                    200, json={"metas": [{"id": "tt2543164", "type": "movie", "name": "Arrival"}]}
                )
        if host == "plex.local":
            return httpx.Response(200, text='<MediaContainer machineIdentifier="plex-1" />')
        return httpx.Response(404)

    async def _run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            wd_items = await webdav_crawl_items(
                {
                    "id": "wd1",
                    "name": "WD",
                    "kind": "webdav",
                    "url": "http://wd.local",
                    "base_path": "/Movies",
                },
                client,
                ffmpeg_available=True,
            )
            assert len(wd_items) == 1
            assert wd_items[0]["subtitles"][0]["lang"] == "en"
            assert wd_items[0]["fallback_stream_url"].startswith(
                "/api/appliance/cinema/proxy/remux/wd1?"
            )

            st_items = await stremio_fetch_catalog_items(
                {
                    "id": "st1",
                    "name": "ST",
                    "kind": "stremio",
                    "url": "http://stremio.local/manifest.json",
                },
                client,
            )
            assert st_items[0]["imdb_id"] == "tt2543164"
            assert st_items[0]["tmdb_id"] is None

            plex_info = await _probe_plex("plex.local", 32400, client)
            assert plex_info is not None and plex_info["kind"] == "plex"

    asyncio.run(_run())


def test_catalog_cache_invalidation_and_emby_auth_cache_401_retry(tmp_path: Path) -> None:
    from appliance.cinema.sources import emby_fetch_catalog_items, invalidate_emby_auth_cache

    invalidate_emby_auth_cache()
    auth_calls = 0
    items_calls = 0
    current_token = "tok-v1"

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal auth_calls, items_calls, current_token
        path = request.url.path
        if path == "/Users/AuthenticateByName":
            auth_calls += 1
            return httpx.Response(200, json={"AccessToken": current_token, "User": {"Id": "u1"}})
        if path == "/System/Info":
            return httpx.Response(200, json={"ServerName": "MockEmby"})
        if path == "/Users/u1/Items":
            if request.headers.get("X-Emby-Token") != current_token:
                return httpx.Response(401)
            items_calls += 1
            return httpx.Response(
                200,
                json={
                    "Items": [
                        {"Id": "m1", "Name": "TestFilm", "Type": "Movie", "ProductionYear": 2024}
                    ]
                },
            )
        return httpx.Response(404)

    store = CinemaStateStore(tmp_path / "state" / "cinema_state.json")
    service = CinemaLibraryService(
        store=store,
        nas_root=None,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    app = FastAPI()
    app.include_router(
        create_cinema_router(service=service, authenticator=_StubAuth("local:alice"))
    )
    client = TestClient(app)

    src_resp = client.post(
        "/api/appliance/cinema/sources",
        json={
            "name": "Emby",
            "kind": "emby",
            "url": "http://emby-cache.local:8096",
            "username": "u",
            "password": "p",
            "verify": True,
        },
    )
    assert src_resp.status_code == 200
    auth_after_add = auth_calls
    items_before = items_calls

    assert client.get("/api/appliance/cinema/catalog").status_code == 200
    assert client.get("/api/appliance/cinema/catalog").status_code == 200
    assert items_calls == items_before + 1  # second call served from 30s catalog cache
    assert auth_calls == auth_after_add  # reused cached Emby auth token

    # Mutation invalidates catalog cache immediately
    client.post(
        "/api/appliance/cinema/item-state",
        json={"item_id": f"remote:{src_resp.json()['source']['id']}:m1", "favorite": True},
    )
    assert client.get("/api/appliance/cinema/catalog").status_code == 200
    assert items_calls == items_before + 2

    # Simulate upstream token rotation returning 401 -> emby_fetch_catalog_items invalidates cache & retries once
    current_token = "tok-v2"
    raw_src = store.get_source(src_resp.json()["source"]["id"])
    assert raw_src is not None
    fetched, _ = asyncio.run(emby_fetch_catalog_items(raw_src, service._create_client()))
    assert len(fetched) == 1
    assert auth_calls == auth_after_add + 1
