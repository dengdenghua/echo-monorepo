"""Tests for expanded media, shader, archive, and local /api/fs/content previews."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway._untrusted_content import SANDBOX_CSP, guess_media_type
from runtime.sensing.gateway.fs_router import create_fs_router
from runtime.sensing.gateway.workspaces_router import create_workspaces_router


def test_guess_media_type_covers_video_audio_svg_shader_and_ndjson() -> None:
    assert guess_media_type("Cinema_15s.mp4") == "video/mp4"
    assert guess_media_type("clip.webm") == "video/webm"
    assert guess_media_type("cover.webp") == "image/webp"
    assert guess_media_type("diagram.svg") == "image/svg+xml"
    assert guess_media_type("track.flac") == "audio/flac"
    assert guess_media_type("Cinema.frag") == "text/plain"
    assert guess_media_type("wx_page.jsonl") == "application/x-ndjson"
    assert guess_media_type("Cinema_source.zip") == "application/zip"


def test_workspace_output_supports_mp4_range_requests_and_new_formats(tmp_path: Path) -> None:
    app = FastAPI()
    app.include_router(create_workspaces_router(workspace_root=tmp_path))
    client = TestClient(app)
    client.get("/api/workspaces/th-media")
    final_dir = tmp_path.resolve() / "th-media" / "output" / "final"

    mp4_bytes = b"0123456789abcdef" * 4
    (final_dir / "Cinema_15s.mp4").write_bytes(mp4_bytes)
    (final_dir / "Cinema.frag").write_bytes(b"void main() {}\n")
    (final_dir / "wx_page.jsonl").write_bytes(b'{"ok":true}\n')
    (final_dir / "chart.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        encoding="utf-8",
    )
    (final_dir / "Cinema_source.zip").write_bytes(b"PK\x05\x06" + b"\x00" * 18)

    range_resp = client.get(
        "/api/threads/th-media/outputs/Cinema_15s.mp4?area=final",
        headers={"Range": "bytes=0-15"},
    )
    assert range_resp.status_code == 206
    assert range_resp.content == b"0123456789abcdef"
    assert range_resp.headers["content-type"].startswith("video/mp4")

    frag_resp = client.get("/api/threads/th-media/outputs/Cinema.frag?area=final")
    assert frag_resp.status_code == 200
    assert frag_resp.text == "void main() {}\n"

    jsonl_resp = client.get("/api/threads/th-media/outputs/wx_page.jsonl?area=final")
    assert jsonl_resp.status_code == 200
    assert jsonl_resp.headers["content-type"].startswith("application/x-ndjson")

    svg_resp = client.get("/api/threads/th-media/outputs/chart.svg?area=final")
    assert svg_resp.status_code == 200
    assert svg_resp.headers["content-security-policy"] == SANDBOX_CSP
    assert svg_resp.headers["x-content-type-options"] == "nosniff"

    zip_resp = client.get("/api/threads/th-media/outputs/Cinema_source.zip?area=final")
    assert zip_resp.status_code == 200
    assert zip_resp.headers["content-type"].startswith("application/zip")


def test_fs_content_and_preview_serve_media_svg_sandbox_and_download(
    tmp_path: Path,
    monkeypatch,
) -> None:
    runtime_state = tmp_path / "runtime"
    runtime_state.mkdir()
    monkeypatch.setenv("ECHO_HOME", str(runtime_state))
    monkeypatch.setenv("ECHO_FS_ALLOWED_ROOTS", str(tmp_path))

    ws_dir = tmp_path / "ws"
    ws_dir.mkdir()
    jpg_file = ws_dir / "cover.jpg"
    jpg_file.write_bytes(b"\xff\xd8\xff\xe0demo")
    mp4_file = ws_dir / "video.mp4"
    mp4_file.write_bytes(b"ftypmp42" * 4)
    svg_file = ws_dir / "icon.svg"
    svg_file.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', encoding="utf-8"
    )

    app = FastAPI()
    app.include_router(create_fs_router(workspace_root=tmp_path))
    client = TestClient(app)

    jpg_resp = client.get("/api/fs/content", params={"path": str(jpg_file)})
    assert jpg_resp.status_code == 200
    assert jpg_resp.content == b"\xff\xd8\xff\xe0demo"
    assert jpg_resp.headers["content-type"].startswith("image/jpeg")

    mp4_resp = client.get("/api/fs/content", params={"path": str(mp4_file)})
    assert mp4_resp.status_code == 200
    assert mp4_resp.headers["content-type"].startswith("video/mp4")

    svg_resp = client.get("/api/fs/preview", params={"path": str(svg_file)})
    assert svg_resp.status_code == 200
    assert svg_resp.headers["content-type"].startswith("image/svg+xml")
    assert svg_resp.headers["content-security-policy"] == SANDBOX_CSP
    assert svg_resp.headers["x-content-type-options"] == "nosniff"

    dl_resp = client.get("/api/fs/content", params={"path": str(jpg_file), "download": "true"})
    assert dl_resp.status_code == 200
    assert dl_resp.headers["content-disposition"].startswith("attachment")
