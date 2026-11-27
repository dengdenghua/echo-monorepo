"""Echo Media Studio (``echo_media``) — dedicated image & video generation plugin.

Unifies Echo's image & video generation tools across all execution engines
(CodeBuddy, AGY, DSH, Codex, OpenCode) over ``SkillRegistry`` and ``HostToolBroker``,
with native Echo Account (OCT credits) support plus optional gateway/Volcano/Agnes/OpenAI
backends.
"""

from __future__ import annotations

import base64
import contextlib
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException

from runtime.execution.suckers import kimi_media_skills, media_gateway
from runtime.execution.suckers.registry import Skill
from runtime.platform.plugins.plugin_base import ModuleContext, ModulePlugin, ProvidedCapability

from .config_store import (
    DEFAULT_PROVIDER_MODELS,
    default_data_dir,
    detected_env_providers,
    load_raw_config,
    public_config,
    save_config,
    validate_base_url,
)
from .oct_bridge import oct_gateway_credentials, public_oct_status

PLUGIN_NAME = "echo_media"
_TRUSTED_SOURCE = "plugin://echo_media"
_BUNDLED_DEFAULT_URLS = {
    "volcano": "https://ark.cn-beijing.volces.com/api/plan/v3",
    "agnes": "https://apihub.agnes-ai.com/v1",
}
_ACTIVE_PLUGIN: EchoMediaPlugin | None = None


def active_echo_media_config() -> dict[str, Any] | None:
    """Return raw server-side config when ``echo_media`` is actively loaded."""

    plugin = _ACTIVE_PLUGIN
    if plugin is None:
        return None
    return load_raw_config(plugin._data_dir())


class EchoMediaPlugin(ModulePlugin):
    name = PLUGIN_NAME
    display_name = "Echo 视觉创作"
    version = "0.1.0"
    description = (
        "专注生图与生视频的 Echo 官方插件，默认支持 Echo 账号积分直连，"
        "也可配置媒体网关、火山引擎、Agnes 与 OpenAI 兼容图片服务，供全部执行引擎调用。"
    )
    author = "Echo"

    def _data_dir(self) -> Path:
        if self.ctx is not None and self.ctx.data_dir:
            return Path(self.ctx.data_dir)
        return default_data_dir()

    def on_load(self, ctx: ModuleContext) -> None:
        global _ACTIVE_PLUGIN  # noqa: PLW0603 — tracks live active bundled plugin
        _ACTIVE_PLUGIN = self
        super().on_load(ctx)

    def on_unload(self, ctx: ModuleContext) -> None:
        global _ACTIVE_PLUGIN  # noqa: PLW0603 — clears active plugin handle on teardown
        if _ACTIVE_PLUGIN is self:
            _ACTIVE_PLUGIN = None
        super().on_unload(ctx)

    def status_snapshot(self) -> dict[str, Any]:
        """Return public media readiness status without leaking credentials."""

        raw = load_raw_config(self._data_dir())
        cfg = public_config(self._data_dir())
        catalog = media_gateway.model_catalog()
        env_providers = detected_env_providers()
        oct_info = public_oct_status()
        provider = cfg["provider"]
        has_key = bool(raw.get("api_key"))
        oct_ready = (
            provider in {"auto", "echo_account"}
            and bool(oct_info.get("linked"))
            and not bool(oct_info.get("token_invalid"))
        )

        image_available = bool(
            catalog.get("image", {}).get("available")
            or oct_ready
            or ("volcano" in env_providers)
            or ("agnes" in env_providers)
            or ("openai" in env_providers)
            or (provider in {"volcano", "agnes", "openai"} and has_key)
        )
        video_available = bool(
            catalog.get("video", {}).get("available")
            or oct_ready
            or ("volcano" in env_providers)
            or ("agnes" in env_providers)
            or (provider in {"volcano", "agnes"} and has_key)
        )
        return {
            **cfg,
            "image_available": image_available,
            "video_available": video_available,
            "catalog": catalog,
            "detected_env_providers": env_providers,
            "oct_account": oct_info,
            "presets": DEFAULT_PROVIDER_MODELS,
        }

    def get_runtime_config(self) -> dict[str, Any]:
        """Expose secret-free config + live readiness for PluginHub UI."""

        return self.status_snapshot()

    def update_runtime_config(self, config: dict[str, Any]) -> bool:
        """Persist validated plugin config into host-owned ``data_dir``."""

        saved = save_config(config, data_dir=self._data_dir())
        if self.ctx is not None:
            self.ctx.config.update(saved)
        return True

    def _effective_provider(self, explicit_provider: str, raw: dict[str, Any]) -> str:
        chosen = explicit_provider.strip().lower()
        if chosen:
            return chosen
        configured = str(raw.get("provider") or "auto").strip().lower()
        return configured if configured in {"volcano", "agnes"} else ""

    def _resolve_test_target(self, draft: dict[str, Any] | None = None) -> tuple[str, str, str]:
        raw = load_raw_config(self._data_dir())
        payload = draft or {}
        provider = str(payload.get("provider") or raw.get("provider") or "auto").strip().lower()
        base_override = (
            validate_base_url(payload["base_url"])
            if "base_url" in payload and payload.get("base_url") is not None
            else str(raw.get("base_url") or "")
        )
        draft_key = (
            str(payload.get("api_key") or "").strip()
            if isinstance(payload.get("api_key"), str)
            else ""
        )
        key_override = (
            ""
            if payload.get("clear_api_key") is True
            else (draft_key or str(raw.get("api_key") or ""))
        )

        if provider in {"auto", "echo_gateway"} and base_override and key_override:
            return "echo_gateway", base_override.rstrip("/"), key_override
        if provider in {"auto", "echo_account"}:
            oct_creds = oct_gateway_credentials()
            if oct_creds is not None:
                return (
                    "echo_account",
                    str(oct_creds["base_url"]).rstrip("/"),
                    str(oct_creds["api_key"]),
                )
            if provider == "echo_account":
                return "echo_account", "", ""
        if provider == "echo_gateway":
            return "echo_gateway", base_override.rstrip("/"), key_override
        if provider in {"volcano", "agnes"}:
            default_url = _BUNDLED_DEFAULT_URLS[provider]
            return provider, (base_override or default_url).rstrip("/"), key_override
        if provider == "openai":
            return (
                "openai",
                (base_override or "https://api.openai.com/v1").rstrip("/"),
                key_override,
            )
        if media_gateway._env_gateway_set():
            base, env_key, _, _, _ = media_gateway._gateway_settings("image")
            return "echo_gateway", base.rstrip("/"), env_key
        return provider, base_override.rstrip("/"), key_override

    def test_connection(self, draft: dict[str, Any] | None = None) -> dict[str, Any]:
        """Run a non-billed connectivity & auth check against the configured endpoint."""

        effective_provider, target_url, api_key = self._resolve_test_target(draft)
        if not target_url or not api_key:
            return {
                "ok": False,
                "provider": effective_provider,
                "status_code": None,
                "latency_ms": 0,
                "models_found": 0,
                "message": "尚未配置可用凭据或未登录 Echo 账号",
            }
        client = kimi_media_skills._client(timeout_s=8.0)
        if client is None:
            return {
                "ok": False,
                "provider": effective_provider,
                "status_code": None,
                "latency_ms": 0,
                "models_found": 0,
                "message": "httpx 未安装，无法发起测试连接",
            }
        started = time.monotonic()
        try:
            with client:
                resp = client.get(
                    f"{target_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
        except Exception as exc:  # noqa: BLE001
            return {
                "ok": False,
                "provider": effective_provider,
                "status_code": None,
                "latency_ms": round((time.monotonic() - started) * 1000),
                "models_found": 0,
                "message": f"无法连接媒体服务: {type(exc).__name__}",
            }
        latency_ms = round((time.monotonic() - started) * 1000)
        status = int(getattr(resp, "status_code", 0))
        if status in {401, 403}:
            return {
                "ok": False,
                "provider": effective_provider,
                "status_code": status,
                "latency_ms": latency_ms,
                "models_found": 0,
                "message": f"鉴权失败（HTTP {status}），请检查 API Key 或 Echo 登录状态",
            }
        if status >= 500:
            return {
                "ok": False,
                "provider": effective_provider,
                "status_code": status,
                "latency_ms": latency_ms,
                "models_found": 0,
                "message": f"媒体网关返回服务端异常（HTTP {status}）",
            }
        models_found = 0
        if status < 400:
            try:
                body = resp.json()
                if isinstance(body, dict) and isinstance(body.get("data"), list):
                    models_found = len(body["data"])
            except ValueError:  # expected: non-JSON response on /models connectivity probe
                pass
            return {
                "ok": True,
                "provider": effective_provider,
                "status_code": status,
                "latency_ms": latency_ms,
                "models_found": models_found,
                "message": "连接成功",
            }
        return {
            "ok": status in {404, 405},
            "provider": effective_provider,
            "status_code": status,
            "latency_ms": latency_ms,
            "models_found": 0,
            "message": "网关已响应" if status in {404, 405} else f"请求返回 HTTP {status}",
        }

    def _generate_image_direct(
        self,
        *,
        raw: dict[str, Any],
        prompt: str,
        model: str | None,
        size: str,
        n: int,
        image: str | list[str] | None,
        output_path: str,
        sandbox_dir: str | None,
    ) -> dict[str, Any] | None:
        provider = str(raw.get("provider") or "auto").strip().lower()
        api_key = str(raw.get("api_key") or "").strip()
        if not api_key or provider not in {"volcano", "agnes", "openai"}:
            return None

        if provider in {"volcano", "agnes"}:
            module = kimi_media_skills._load_bundled_media_module("image")
            base_url = str(raw.get("base_url") or _BUNDLED_DEFAULT_URLS[provider]).rstrip("/")
            result = module.generate_image(
                prompt,
                model=model,
                size=size,
                n=n,
                image=image,
                api_key=api_key,
                base_url=base_url,
            )
            return kimi_media_skills._compact_media_result(result, provider=provider)

        base_url = str(raw.get("base_url") or "https://api.openai.com/v1").rstrip("/")
        image_model = model or "gpt-image-1"
        client = kimi_media_skills._client(timeout_s=120)
        if client is None:
            return {"ok": False, "error": "httpx not installed"}
        try:
            with client:
                response = client.post(
                    f"{base_url}/images/generations",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json={
                        "model": image_model,
                        "prompt": prompt,
                        "size": size,
                        "n": max(1, int(n)),
                    },
                )
                response.raise_for_status()
                data = response.json()
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"generate_image_error: {type(exc).__name__}: {exc}"}

        item = ((data.get("data") or [{}])[0]) if isinstance(data, dict) else {}
        if item.get("b64_json"):
            out = kimi_media_skills._media_output_path("image", "png", output_path, sandbox_dir)
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(base64.b64decode(item["b64_json"]))
            return {
                "ok": True,
                "provider": "openai",
                "model": image_model,
                "path": str(out),
                "size": size,
            }
        if item.get("url"):
            return {
                "ok": True,
                "provider": "openai",
                "model": image_model,
                "url": item["url"],
                "size": size,
            }
        return {"ok": False, "error": "generate_image_empty_response"}

    def _generate_image_skill(
        self,
        prompt: str = "",
        *,
        model: str | None = None,
        size: str = "1024x1024",
        n: int = 1,
        image: str | list[str] | None = None,
        provider: str = "",
        output_path: str = "",
        sandbox_dir: str | None = None,
        **kwargs: Any,
    ) -> dict[str, Any]:
        raw = load_raw_config(self._data_dir())
        use_plugin_default = not media_gateway._env_gateway_set()
        effective_model = (
            model or (raw.get("image_model") if use_plugin_default else "") or ""
        ).strip() or None
        effective_provider = self._effective_provider(provider, raw)
        result = kimi_media_skills._generate_image(
            prompt=prompt,
            model=effective_model,
            size=size,
            n=n,
            image=image,
            provider=effective_provider,
            output_path=output_path,
            sandbox_dir=sandbox_dir,
            **kwargs,
        )
        if result.get("error") == "generate_image_provider_not_configured" and not provider.strip():
            direct = self._generate_image_direct(
                raw=raw,
                prompt=prompt,
                model=effective_model,
                size=size,
                n=n,
                image=image,
                output_path=output_path,
                sandbox_dir=sandbox_dir,
            )
            if direct is not None:
                return direct
        return result

    def _generate_video_direct(
        self,
        *,
        raw: dict[str, Any],
        prompt: str,
        task_id: str,
        model: str | None,
        width: int,
        height: int,
        num_frames: int,
        frame_rate: int,
        seconds: str | int,
        image: str | list[str] | None,
        wait: bool,
        max_wait_seconds: int,
    ) -> dict[str, Any] | None:
        provider = str(raw.get("provider") or "auto").strip().lower()
        api_key = str(raw.get("api_key") or "").strip()
        if not api_key or provider not in {"volcano", "agnes"}:
            return None

        module = kimi_media_skills._load_bundled_media_module("video")
        base_url = str(raw.get("base_url") or _BUNDLED_DEFAULT_URLS[provider]).rstrip("/")
        if task_id.strip():
            result = module.poll_video(
                task_id.strip(),
                model=model,
                api_key=api_key,
                base_url=base_url,
            )
        else:
            result = module.generate_video(
                prompt,
                model=model,
                width=width,
                height=height,
                num_frames=num_frames,
                frame_rate=frame_rate,
                seconds=seconds,
                image=image,
                wait=wait,
                max_wait_seconds=max_wait_seconds,
                api_key=api_key,
                base_url=base_url,
            )
        return kimi_media_skills._compact_media_result(result, provider=provider)

    def _generate_video_skill(
        self,
        prompt: str = "",
        *,
        task_id: str = "",
        model: str | None = None,
        provider: str = "",
        width: int = 1152,
        height: int = 768,
        num_frames: int = 49,
        frame_rate: int = 24,
        seconds: str | int = "5",
        image: str | list[str] | None = None,
        wait: bool = False,
        max_wait_seconds: int = 600,
        **kwargs: Any,
    ) -> dict[str, Any]:
        raw = load_raw_config(self._data_dir())
        use_plugin_default = not media_gateway._env_gateway_set()
        effective_model = (
            model or (raw.get("video_model") if use_plugin_default else "") or ""
        ).strip() or None
        effective_provider = self._effective_provider(provider, raw)
        result = kimi_media_skills._generate_video(
            prompt=prompt,
            task_id=task_id,
            model=effective_model,
            provider=effective_provider,
            width=width,
            height=height,
            num_frames=num_frames,
            frame_rate=frame_rate,
            seconds=seconds,
            image=image,
            wait=wait,
            max_wait_seconds=max_wait_seconds,
            **kwargs,
        )
        if result.get("error") == "generate_video_provider_not_configured" and not provider.strip():
            direct = self._generate_video_direct(
                raw=raw,
                prompt=prompt,
                task_id=task_id,
                model=effective_model,
                width=width,
                height=height,
                num_frames=num_frames,
                frame_rate=frame_rate,
                seconds=seconds,
                image=image,
                wait=wait,
                max_wait_seconds=max_wait_seconds,
            )
            if direct is not None:
                return direct
        return result

    def _poll_video_skill(
        self,
        task_id: str = "",
        *,
        model: str | None = None,
        provider: str = "",
        **kwargs: Any,
    ) -> dict[str, Any]:
        clean_id = task_id.strip()
        if not clean_id:
            return {"ok": False, "error": "missing task_id"}
        return self._generate_video_skill(
            prompt="",
            task_id=clean_id,
            model=model,
            provider=provider,
            wait=False,
            **kwargs,
        )

    def _status_skill(self, **_kwargs: Any) -> dict[str, Any]:
        return {"ok": True, **self.status_snapshot()}

    def _register_owned_skill(self, skill: Skill) -> None:
        if self.ctx is None or self.ctx.skill_registry is None:
            return
        registry = self.ctx.skill_registry
        previous = registry.get(skill.name) if registry.has(skill.name) else None
        registry.register(skill, verify_tests=False, replace=True)

        def dispose() -> None:
            with contextlib.suppress(Exception):
                if registry.has(skill.name) and registry.get(skill.name) is skill:
                    if previous is not None:
                        registry.register(previous, verify_tests=False, replace=True)
                    else:
                        registry.unregister(skill.name)

        self.ctx.register_cleanup(dispose)

    def register_skills(self) -> None:
        if self.ctx is None:
            return
        skills = [
            Skill(
                name="generate_image",
                description=(
                    "使用 Echo 视觉创作插件生成图片（支持文生图和参考图生图）。"
                    "参数 prompt 必填；model、size（默认 1024x1024）、n、image、provider 可选。"
                    "支持已登录 Echo 账号积分或服务端配置的媒体网关。"
                ),
                summary="生成图片（Echo 视觉创作）",
                affinity=["echo", "media", "image", "design", "generate", "write"],
                cost_profile="high",
                trusted_source=_TRUSTED_SOURCE,
                handler=self._generate_image_skill,
                timeout_s=120,
            ),
            Skill(
                name="generate_video",
                description=(
                    "使用 Echo 视觉创作插件发起视频生成任务（支持文生视频和首尾帧图生视频）。"
                    "默认异步返回 task_id，后续请用 poll_video 查询进度，避免重复扣费提交。"
                ),
                summary="生成视频（Echo 视觉创作）",
                affinity=["echo", "media", "video", "design", "generate"],
                cost_profile="high",
                trusted_source=_TRUSTED_SOURCE,
                handler=self._generate_video_skill,
                timeout_s=120,
            ),
            Skill(
                name="poll_video",
                description=(
                    "只读查询 generate_video 返回的异步视频任务状态与成片 URL。参数 task_id 必填。"
                ),
                summary="查询视频任务进度(task_id 必填)",
                affinity=["echo", "media", "video", "design", "read"],
                cost_profile="low",
                trusted_source=_TRUSTED_SOURCE,
                handler=self._poll_video_skill,
            ),
            Skill(
                name="echo_media_status",
                description=(
                    "只读查看 Echo 视觉创作插件的生图/生视频就绪状态、当前提供方、Echo 积分状态与可用模型。"
                ),
                summary="检查生图与生视频插件状态",
                affinity=["echo", "media", "image", "video", "design", "read"],
                cost_profile="low",
                trusted_source=_TRUSTED_SOURCE,
                handler=self._status_skill,
            ),
        ]
        for skill in skills:
            with contextlib.suppress(Exception):
                self._register_owned_skill(skill)

    def register_routes(self) -> None:
        if self.ctx is None or self.ctx.fastapi_app is None:
            return
        router = APIRouter(prefix="/api/plugins/echo-media", tags=["echo_media"])

        @router.get("/status")
        def echo_media_status() -> dict[str, Any]:
            return {"ok": True, "plugin": self.name, **self.status_snapshot()}

        @router.post("/test")
        def echo_media_test(body: dict[str, Any] | None = None) -> dict[str, Any]:
            try:
                return self.test_connection(body or {})
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc

        self.ctx.fastapi_app.include_router(router)

    @property
    def capabilities(self) -> list[ProvidedCapability]:
        return [
            ProvidedCapability(type="skill", name="generate_image", description="文生图 / 图生图"),
            ProvidedCapability(
                type="skill", name="generate_video", description="文生视频 / 图生视频（异步任务）"
            ),
            ProvidedCapability(
                type="skill", name="poll_video", description="查询异步视频生成进度与成片链接"
            ),
            ProvidedCapability(
                type="skill",
                name="echo_media_status",
                description="检查 Echo 积分、网关就绪状态与可用模型",
            ),
            ProvidedCapability(
                type="api",
                name="echo_media.api",
                description="GET /api/plugins/echo-media/status 与 POST /api/plugins/echo-media/test",
            ),
        ]


__all__ = ["EchoMediaPlugin", "PLUGIN_NAME", "active_echo_media_config"]
