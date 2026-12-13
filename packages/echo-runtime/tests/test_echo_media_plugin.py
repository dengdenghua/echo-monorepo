"""Tests for the ``echo_media`` bundled image & video generation plugin."""

from __future__ import annotations

import json
import struct
import sys
import zlib
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.adapters.integrations.oct.links import OctLink, OctLinkStore
from runtime.core.cerebrum.capability_router import activate_capabilities
from runtime.execution.misc import image_generation as ig
from runtime.execution.suckers import kimi_media_skills, media_gateway
from runtime.execution.suckers.registry import Skill, SkillRegistry
from runtime.execution.tool_engine.host_tool_broker import _advertised_name
from runtime.platform import media_config, media_oct
from runtime.platform.plugins.bundled import echo_media as echo_media_pkg
from runtime.platform.plugins.bundled.echo_media.config_store import (
    load_raw_config,
    public_config,
    save_config,
)
from runtime.platform.plugins.plugin_base import ModuleContext
from runtime.platform.plugins.plugin_hub import PluginHub
from runtime.sensing.gateway.plugin_hub_router import create_plugin_hub_router

BUNDLED = Path(__file__).parents[1] / "runtime/platform/plugins/bundled"

_MEDIA_ENV_KEYS = (
    "ECHO_MEDIA_BASE_URL",
    "ECHO_MEDIA_API_KEY",
    "ECHO_IMAGE_MODEL",
    "ECHO_IMAGE_MODELS",
    "ECHO_VIDEO_MODEL",
    "ECHO_VIDEO_MODELS",
    "ECHO_OCT_BASE_URL",
    "ECHO_IMAGE_GEN_PROVIDER",
    "VOLCANO_API_KEY",
    "ARK_API_KEY",
    "AGNES_API_KEY",
    "OPENAI_API_KEY",
)


def _minimal_png() -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 6, 0, 0, 0)
    raw_scanlines = b"\x00" + b"\x00\x00\x00\x00" * 2
    idat = zlib.compress(raw_scanlines * 2)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


@pytest.fixture(autouse=True)
def _isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    home = tmp_path / "isolated_home"
    home.mkdir(exist_ok=True)
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))
    monkeypatch.setenv("ECHO_HOME", str(home / ".echo"))
    for key in _MEDIA_ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(media_config, "_active_directory", None)
    yield home
    monkeypatch.setattr(media_config, "_active_directory", None)


def _build_hub(
    tmp_path: Path,
    *,
    registry: SkillRegistry | None = None,
    app: FastAPI | None = None,
) -> tuple[PluginHub, SkillRegistry, Path]:
    reg = registry or SkillRegistry()
    data = tmp_path / "data"
    hub = PluginHub(
        plugin_dir=data / "plugins",
        bundled_plugin_dir=BUNDLED,
        skill_registry=reg,
        fastapi_app=app,
        activation_root=data / "plugins" / "workbench",
        data_root=data,
    )
    return hub, reg, data


def test_echo_media_install_lifecycle_registers_and_restores_non_dotted_skills(
    tmp_path: Path,
) -> None:
    app = FastAPI()
    reg = SkillRegistry()
    previous_skill = Skill(
        name="generate_image",
        description="previous bundled image generator",
        summary="previous",
        trusted_source="builtin://test",
        handler=lambda **_kw: {"ok": True, "source": "previous"},
    )
    reg.register(previous_skill, verify_tests=False)

    hub, reg, _data = _build_hub(tmp_path, registry=reg, app=app)
    app.include_router(create_plugin_hub_router(hub))
    client = TestClient(app)

    discovered = {item["id"]: item for item in hub.discover()}
    assert discovered["echo_media"]["optional"] is True
    assert discovered["echo_media"]["installed"] is False
    assert client.get("/api/plugins/echo-media/status").status_code == 404

    installed = hub.install_plugin("echo_media")
    assert installed["loaded"] is True
    listed = {item["id"]: item for item in hub.list_plugins()}
    cap_names = {cap["name"] for cap in listed["echo_media"]["capabilities"]}
    assert {"generate_image", "generate_video", "poll_video", "echo_media_status"} <= cap_names
    assert echo_media_pkg.active_echo_media_config() is not None

    for skill_name in ("generate_image", "generate_video", "poll_video", "echo_media_status"):
        assert reg.has(skill_name)
        assert reg.get(skill_name).trusted_source == "plugin://echo_media"
        assert _advertised_name(skill_name, set()) == skill_name

    status_resp = client.get("/api/plugins/echo-media/status")
    assert status_resp.status_code == 200
    body = status_resp.json()
    assert body["plugin"] == "echo_media"
    assert "presets" in body
    assert "echo_account" in body["presets"]
    assert "oct_account" in body

    hub.uninstall_plugin("echo_media")
    assert reg.get("generate_image") is previous_skill
    assert not reg.has("echo_media_status")
    assert echo_media_pkg.active_echo_media_config() is None
    assert client.get("/api/plugins/echo-media/status").status_code == 404


def test_gateway_reads_live_config_across_overlapping_unloads(tmp_path: Path) -> None:
    first, second = echo_media_pkg.EchoMediaPlugin(), echo_media_pkg.EchoMediaPlugin()
    contexts = [
        ModuleContext("echo_media", str(BUNDLED), None, data_dir=str(tmp_path / name))
        for name in ("first", "second")
    ]
    for plugin, ctx in zip((first, second), contexts, strict=True):
        assert ctx.data_dir is not None
        model = Path(ctx.data_dir).name
        plugin.on_load(ctx)
        plugin.update_runtime_config(
            {
                "provider": "echo_gateway",
                "base_url": "https://gateway.test/v1",
                "api_key": "fixture",
                "image_model": model,
            }
        )
        assert media_gateway.model_catalog()["image"]["default"] == model

    first.on_unload(contexts[0])
    assert media_gateway.model_catalog()["image"]["default"] == "second"
    second.update_runtime_config({"image_model": "updated"})
    assert media_gateway.model_catalog()["image"]["default"] == "updated"
    second.on_unload(contexts[1])
    assert echo_media_pkg.active_echo_media_config() is None
    assert not media_gateway.selected()


def test_gateway_without_plugin_only_checks_oct_when_explicit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, echo_media_pkg.__name__, None)
    monkeypatch.setattr(media_config, "default_data_dir", lambda: tmp_path)
    lookups: list[bool] = []

    def credentials() -> dict[str, str]:
        lookups.append(True)
        return {"api_key": "fixture", "base_url": "https://gateway.test/v1"}

    monkeypatch.setattr(media_oct, "oct_gateway_credentials", credentials)
    assert media_gateway.selected() is False
    assert not lookups
    save_config({"provider": "echo_account"})
    assert media_gateway.selected() is True
    assert len(lookups) == 1
    monkeypatch.setenv("ECHO_MEDIA_BASE_URL", "https://env.test")
    assert media_gateway.configuration_error("image")
    assert len(lookups) == 1


def test_echo_media_config_store_preserves_and_hides_api_key(tmp_path: Path) -> None:
    app = FastAPI()
    hub, _reg, data = _build_hub(tmp_path, app=app)
    app.include_router(create_plugin_hub_router(hub))
    hub.install_plugin("echo_media")
    client = TestClient(app)

    bad_url = client.put(
        "/api/plugin-hub/plugins/echo_media/config",
        json={"provider": "echo_gateway", "base_url": "ftp://bad.example"},
    )
    assert bad_url.status_code == 400

    resp = client.put(
        "/api/plugin-hub/plugins/echo_media/config",
        json={
            "provider": "volcano",
            "base_url": "https://ark.test/api/plan/v3",
            "api_key": "sk-secret-1234",
            "image_model": "doubao-seedream-5.0-lite",
            "video_model": "doubao-seedance-1.5-pro",
        },
    )
    assert resp.status_code == 200

    fetched = client.get("/api/plugin-hub/plugins/echo_media/config")
    assert fetched.status_code == 200
    payload = fetched.json()
    assert payload["provider"] == "volcano"
    assert payload["api_key_configured"] is True
    assert payload["api_key_hint"] == "sk-…1234"
    assert "sk-secret-1234" not in json.dumps(payload)

    # Updating other fields without api_key keeps the stored secret intact.
    update_no_key = client.put(
        "/api/plugin-hub/plugins/echo_media/config",
        json={"provider": "echo_account", "image_model": "agnes-image-2.5-flash"},
    )
    assert update_no_key.status_code == 200
    raw = load_raw_config(data / "plugin-data" / "echo_media")
    assert raw["provider"] == "echo_account"
    assert raw["api_key"] == "sk-secret-1234"

    clear_resp = client.put(
        "/api/plugin-hub/plugins/echo_media/config",
        json={"clear_api_key": True},
    )
    assert clear_resp.status_code == 200
    after_clear = client.get("/api/plugin-hub/plugins/echo_media/config").json()
    assert after_clear["api_key_configured"] is False
    assert after_clear["api_key_hint"] == ""


def test_echo_media_skills_drive_gateway_and_respect_env_priority(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = FastAPI()
    hub, reg, data = _build_hub(tmp_path, app=app)
    hub.install_plugin("echo_media")
    hub.update_plugin_config(
        "echo_media",
        {
            "provider": "echo_gateway",
            "base_url": "https://gw.test/v1",
            "api_key": "plugin-secret-key",
            "image_model": "gw-image-1",
            "video_model": "gw-video-1",
        },
    )
    assert "plugin-secret-key" not in str(public_config(data / "plugin-data" / "echo_media"))
    assert load_raw_config(data / "plugin-data" / "echo_media")["api_key"] == "plugin-secret-key"

    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/images/generations"):
            return httpx.Response(200, json={"data": [{"url": "https://cdn.test/out.png"}]})
        if request.url.path.endswith("/videos/generations"):
            return httpx.Response(200, json={"id": "vid-task-1", "status": "queued"})
        if request.url.path.endswith("/videos/vid-task-1"):
            return httpx.Response(
                200,
                json={
                    "id": "vid-task-1",
                    "status": "succeeded",
                    "video_url": "https://cdn.test/v.mp4",
                },
            )
        return httpx.Response(404, json={"error": "not found"})

    client_factory = httpx.Client
    monkeypatch.setattr(
        media_gateway.httpx,
        "Client",
        lambda **kw: client_factory(transport=httpx.MockTransport(handler), **kw),
    )

    img = reg.get("generate_image").handler(prompt="一只在宇宙看书的猫")
    assert img["ok"] is True
    assert img["url"] == "https://cdn.test/out.png"
    assert requests[-1].url.host == "gw.test"
    assert requests[-1].headers["Authorization"] == "Bearer plugin-secret-key"

    vid = reg.get("generate_video").handler(prompt="霓虹雨夜穿行")
    assert vid["ok"] is True
    assert vid["task_id"] == "vid-task-1"

    polled = reg.get("poll_video").handler(task_id="vid-task-1")
    assert polled["ok"] is True
    assert polled["video_url"] == "https://cdn.test/v.mp4"
    assert requests[-1].method == "GET"

    monkeypatch.setenv("ECHO_MEDIA_BASE_URL", "https://env-gateway.test/v1")
    monkeypatch.setenv("ECHO_MEDIA_API_KEY", "env-secret")
    monkeypatch.setenv("ECHO_IMAGE_MODEL", "env-image-1")
    env_img = reg.get("generate_image").handler(prompt="日落海岸")
    assert env_img["ok"] is True
    assert requests[-1].url.host == "env-gateway.test"
    assert requests[-1].headers["Authorization"] == "Bearer env-secret"


def test_oct_account_bridge_powers_status_and_handles_401_402(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    links_path = tmp_path / "oct_links.json"

    class _IsolatedOctStore(OctLinkStore):
        def __init__(self, path: Path | None = None) -> None:  # noqa: ARG002
            super().__init__(path=links_path)

    store = _IsolatedOctStore()
    store.put(
        OctLink(
            echo_user_id="local",
            oct_user_id="oct-u1",
            oct_token="jwt-super-secret",
            email="creator@echo.ai",
            credits_snapshot={"surplusCredits": 350},
        )
    )
    monkeypatch.setattr("runtime.adapters.integrations.oct.links.OctLinkStore", _IsolatedOctStore)

    # Ambient OCT links do not activate media_gateway when echo_media isn't loaded/configured.
    assert media_gateway.selected() is False

    app = FastAPI()
    hub, reg, _data = _build_hub(tmp_path, app=app)
    hub.install_plugin("echo_media")

    cfg = hub.get_plugin_config("echo_media")
    assert cfg["image_available"] is True
    assert cfg["video_available"] is True
    assert cfg["oct_account"] == {
        "linked": True,
        "email": "creator@echo.ai",
        "token_invalid": False,
        "surplus_credits": 350.0,
    }
    assert "jwt-super-secret" not in json.dumps(cfg)
    assert media_gateway.selected() is True

    next_status = {"code": 402}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.echo-age.com"
        assert request.headers["Authorization"] == "Bearer jwt-super-secret"
        return httpx.Response(next_status["code"], json={"error": "failed"}, request=request)

    client_factory = httpx.Client
    monkeypatch.setattr(
        media_gateway.httpx,
        "Client",
        lambda **kw: client_factory(transport=httpx.MockTransport(handler), **kw),
    )

    err_402 = reg.get("generate_image").handler(prompt="霓虹灯")
    assert err_402["ok"] is False
    assert "积分" in err_402["error"]
    assert _IsolatedOctStore().get("local").token_invalid is False

    next_status["code"] = 401
    err_401 = reg.get("generate_image").handler(prompt="霓虹灯")
    assert err_401["ok"] is False
    assert "过期" in err_401["error"]
    assert _IsolatedOctStore().get("local").token_invalid is True
    assert hub.get_plugin_config("echo_media")["oct_account"]["token_invalid"] is True


def test_echo_media_test_endpoint_checks_connectivity_and_pins_oct_host(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    links_path = tmp_path / "oct_links.json"

    class _IsolatedOctStore(OctLinkStore):
        def __init__(self, path: Path | None = None) -> None:  # noqa: ARG002
            super().__init__(path=links_path)

    _IsolatedOctStore().put(
        OctLink(
            echo_user_id="local",
            oct_user_id="oct-u1",
            oct_token="jwt-pin-secret",
            email="creator@echo.ai",
            credits_snapshot={"surplusCredits": 100},
        )
    )
    monkeypatch.setattr("runtime.adapters.integrations.oct.links.OctLinkStore", _IsolatedOctStore)

    app = FastAPI()
    hub, _reg, _data = _build_hub(tmp_path, app=app)
    hub.install_plugin("echo_media")
    client = TestClient(app)

    seen_hosts: list[str] = []
    seen_auths: list[str] = []
    next_response = {"status": 200, "json": {"data": [{"id": "m1"}, {"id": "m2"}]}}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/models")
        seen_hosts.append(request.url.host)
        seen_auths.append(request.headers.get("Authorization", ""))
        return httpx.Response(next_response["status"], json=next_response["json"], request=request)

    client_factory = httpx.Client
    monkeypatch.setattr(
        kimi_media_skills,
        "_client",
        lambda timeout_s=8.0: client_factory(
            transport=httpx.MockTransport(handler), timeout=timeout_s
        ),
    )

    bad = client.post(
        "/api/plugins/echo-media/test",
        json={"provider": "echo_gateway", "base_url": "ftp://evil.local", "api_key": "k"},
    )
    assert bad.status_code == 400

    # OCT JWT must never be forwarded to an untrusted base_url from draft config.
    oct_resp = client.post(
        "/api/plugins/echo-media/test",
        json={"provider": "echo_account", "base_url": "https://evil.example/v1"},
    )
    assert oct_resp.status_code == 200
    assert oct_resp.json()["ok"] is True
    assert seen_hosts[-1] == "api.echo-age.com"
    assert seen_auths[-1] == "Bearer jwt-pin-secret"

    ok_resp = client.post(
        "/api/plugins/echo-media/test",
        json={"provider": "echo_gateway", "base_url": "https://gw.test/v1", "api_key": "k"},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["ok"] is True
    assert ok_resp.json()["models_found"] == 2
    assert seen_hosts[-1] == "gw.test"

    next_response["status"] = 401
    next_response["json"] = {"error": "unauthorized"}
    auth_fail = client.post(
        "/api/plugins/echo-media/test",
        json={"provider": "echo_gateway", "base_url": "https://gw.test/v1", "api_key": "bad"},
    )
    assert auth_fail.status_code == 200
    assert auth_fail.json()["ok"] is False
    assert auth_fail.json()["status_code"] == 401


def test_capability_router_activates_echo_media_only_when_installed(tmp_path: Path) -> None:
    hub, reg, _data = _build_hub(tmp_path)
    inactive = activate_capabilities("帮我生成一张赛博朋克城市夜景图片", registry=reg)
    assert "generate_image" not in inactive.priority_skills

    hub.install_plugin("echo_media")
    active = activate_capabilities("帮我生成一张赛博朋克城市夜景图片", registry=reg)
    assert "generate_image" in active.priority_skills
    assert "generate_video" in active.priority_skills
    assert active.priority_skills[0] == "generate_image"


def test_generate_agent_visuals_routes_through_echo_media(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    png_bytes = _minimal_png()
    monkeypatch.setattr(
        ig,
        "_postprocess_agent_visual",
        lambda _path: SimpleNamespace(),
    )
    monkeypatch.setattr(
        ig,
        "_postprocess_avatar_image",
        lambda _path: SimpleNamespace(),
    )

    def fake_gen(**kwargs: object) -> dict[str, object]:
        out = Path(str(kwargs["output_path"]))
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(png_bytes)
        return {"ok": True, "provider": "echo", "path": str(out)}

    monkeypatch.setattr(kimi_media_skills, "_generate_image", fake_gen)
    result = ig.generate_agent_visuals(
        agent_id="nova",
        display_name="Nova",
        description="Visual designer",
        output_dir=tmp_path / "visuals",
        provider="echo_media",
    )
    assert result.provider == "echo_media"
    assert (tmp_path / "visuals" / "front.png").is_file()
    assert (tmp_path / "visuals" / "side.png").is_file()
    assert (tmp_path / "visuals" / "back.png").is_file()
    assert (tmp_path / "avatar.png").is_file()
