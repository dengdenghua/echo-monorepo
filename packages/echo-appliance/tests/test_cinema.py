"""Unit & FastAPI integration tests for Echo TV Cinema backend engine."""

from __future__ import annotations

import hashlib
from pathlib import Path
from types import SimpleNamespace

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
import httpx

from appliance.cinema import (
    CinemaLibraryService,
    CinemaStateStore,
    convert_subtitle_to_webvtt,
    create_cinema_router,
    parse_media_filename,
    parse_nfo_xml,
    validate_remote_url,
)
from appliance.data_access import DataAccessScope, DataPathRule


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
    ).encode("utf-8")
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
                return httpx.Response(200, json={"ServerName": "LivingRoom Emby", "Version": "4.8.0"})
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
                                            {"Type": "Video", "Height": 2160, "Codec": "HEVC", "VideoRange": "HDR"},
                                            {"Type": "Subtitle", "Index": 2, "Language": "chi", "DisplayTitle": "简中特效"},
                                        ],
                                    }
                                ],
                                "UserData": {"PlaybackPositionTicks": 1_200_000_000},
                            }
                        ]
                    },
                )
            if request.url.path == "/Items/m-emby-1/Images/Primary":
                return httpx.Response(200, content=b"FAKEJPEG", headers={"content-type": "image/jpeg"})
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
                return httpx.Response(200, content=b"VIDEOSTEAM", headers={"content-type": "video/mp4"})
            if request.url.path.endswith("/Stream.vtt"):
                return httpx.Response(200, content=b"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nEmby Sub\n")

        # WebDAV mock
        if host == "webdav.local":
            if request.method == "PROPFIND" and request.url.path in {"/", ""}:
                if request.headers.get("depth") == "0":
                    return httpx.Response(207, text="<D:multistatus xmlns:D='DAV:'></D:multistatus>")
                xml = """<?xml version="1.0" encoding="utf-8"?>
                <D:multistatus xmlns:D="DAV:">
                  <D:response><D:href>/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
                  <D:response><D:href>/Oppenheimer.2023.4K.HDR.mkv</D:href><D:propstat><D:prop><D:displayname>Oppenheimer.2023.4K.HDR.mkv</D:displayname><D:getcontentlength>4096</D:getcontentlength></D:prop></D:propstat></D:response>
                  <D:response><D:href>/Oppenheimer.2023.4K.HDR.zh.srt</D:href><D:propstat><D:prop><D:displayname>Oppenheimer.2023.4K.HDR.zh.srt</D:displayname></D:prop></D:propstat></D:response>
                </D:multistatus>"""
                return httpx.Response(207, text=xml)
            if request.url.path == "/Oppenheimer.2023.4K.HDR.zh.srt":
                return httpx.Response(200, content=b"1\n00:00:02,000 --> 00:00:04,000\nWebDAV Sub\n")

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
                        "credits": {"crew": [{"job": "Director", "name": "Christopher Nolan"}], "cast": []},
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


def test_cinema_router_end_to_end_local_remote_scrape_subtitles_and_progress(tmp_path: Path) -> None:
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
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth("local:alice")))
    client = TestClient(app)

    # 1. Add Emby + WebDAV sources (and verify secret redaction)
    r_emby = client.post(
        "/api/appliance/cinema/sources",
        json={"name": "客厅 Emby", "kind": "emby", "url": "http://emby.local:8096", "username": "u", "password": "secret"},
    )
    assert r_emby.status_code == 200
    emby_src = r_emby.json()["source"]
    assert "password" not in emby_src
    assert emby_src["has_password"] is True
    assert emby_src["user_id"] == "u1"

    r_wd = client.post(
        "/api/appliance/cinema/sources",
        json={"name": "Alist 网盘", "kind": "webdav", "url": "http://webdav.local:5244", "base_path": "/"},
    )
    assert r_wd.status_code == 200
    wd_src = r_wd.json()["source"]

    # 2. Configure TMDB & scrape structured items
    assert client.post("/api/appliance/cinema/scraper", json={"tmdb_api_key": "tmdb-key-123456"}).status_code == 200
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
    art_resp = client.get("/api/appliance/cinema/local-art", params={"path": "Movies/Dune 2 (2024)/poster.jpg"})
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
                    json={"ServerName": "Home Jellyfin", "ProductName": "Jellyfin Server", "Version": "10.9.1"},
                )
            if path == "/QuickConnect/Initiate":
                return httpx.Response(200, json={"Secret": "qc-sec-1", "Code": "849201", "Authenticated": False})
            if path == "/QuickConnect/Connect":
                return httpx.Response(200, json={"Authenticated": True})
            if path == "/Users/AuthenticateWithQuickConnect":
                return httpx.Response(200, json={"AccessToken": "jf-qc-token", "User": {"Id": "jf-u1"}})

        if host == "127.0.0.1" and port == 5244:
            if path == "/api/public/settings":
                return httpx.Response(200, json={"code": 200, "data": {"site_title": "家庭 Alist"}})
            if path == "/api/fs/list":
                return httpx.Response(200, json={"code": 200, "data": {"content": [{"name": "阿里云盘", "is_dir": True}]}})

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
                        "cast": [{"person": {"name": "Adam Scott"}, "character": {"name": "Mark S."}}]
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
    app.include_router(create_cinema_router(service=service, authenticator=_StubAuth("local:alice")))
    client = TestClient(app)

    # 1. Plugins list contains zero-config & preset providers
    plugins_resp = client.get("/api/appliance/cinema/plugins")
    assert plugins_resp.status_code == 200
    pids = {p["id"]: p for p in plugins_resp.json()["plugins"]}
    for expected in ("open_cinema", "jellyfin", "emby", "alist", "aliyun_pan", "quark_pan", "pan_115", "baidu_pan", "tvmaze_scraper"):
        assert expected in pids
    assert pids["tvmaze_scraper"]["enabled"] is True

    # 2. Zero-config Open Cinema plugin toggle + same-origin SVG artwork
    assert client.post("/api/appliance/cinema/plugins/open_cinema/toggle", json={"enabled": True}).status_code == 200
    cat_open = client.get("/api/appliance/cinema/catalog", params={"refresh": "false"}).json()
    assert any(it["source_kind"] == "plugin" and "辛特尔" in it["title"] for it in cat_open["items"])
    art_ok = client.get("/api/appliance/cinema/open-art/sintel", params={"kind": "poster"})
    assert art_ok.status_code == 200
    assert "image/svg+xml" in art_ok.headers["content-type"]
    assert "辛特尔" in art_ok.text
    assert client.get("/api/appliance/cinema/open-art/unknown").status_code == 404
    assert client.post("/api/appliance/cinema/plugins/open_cinema/toggle", json={"enabled": False}).status_code == 200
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
    qc_init = client.post("/api/appliance/cinema/quick-connect/initiate", json={"url": "http://127.0.0.1:8096"}).json()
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
    assert sev["poster_url"] == "https://img.tvmaze.test/severance.jpg"

