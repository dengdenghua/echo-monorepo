"""Server-owned media adapter. No credential or endpoint arguments from the agent."""

from __future__ import annotations

import contextlib
import os
from typing import Any
from urllib.parse import quote, urlparse

import httpx


def _env_gateway_set() -> bool:
    return bool(os.environ.get("ECHO_MEDIA_BASE_URL") or os.environ.get("ECHO_MEDIA_API_KEY"))


def _plugin_gateway_config() -> dict[str, Any]:
    if _env_gateway_set():
        return {}
    try:
        from runtime.platform.plugins.bundled.echo_media import active_echo_media_config
        from runtime.platform.plugins.bundled.echo_media.config_store import (
            DEFAULT_PROVIDER_MODELS,
            load_runtime_media_config,
        )
        from runtime.platform.plugins.bundled.echo_media.oct_bridge import oct_gateway_credentials

        active_cfg = active_echo_media_config()
        cfg = active_cfg if active_cfg is not None else load_runtime_media_config()
    except (ImportError, OSError, RuntimeError, ValueError):
        return {}

    provider = str(cfg.get("provider") or "auto")
    if (
        provider in {"auto", "echo_gateway"}
        and str(cfg.get("base_url") or "").strip()
        and str(cfg.get("api_key") or "").strip()
    ):
        return {**cfg, "mode": "echo_gateway"}

    # Only read linked OCT account when echo_media is actively loaded or explicitly pinned.
    if (active_cfg is not None or provider == "echo_account") and provider in {
        "auto",
        "echo_account",
    }:
        oct_creds = oct_gateway_credentials()
        if oct_creds is not None:
            defaults = DEFAULT_PROVIDER_MODELS["echo_account"]
            image_models = list(cfg.get("image_models") or defaults["image"])
            video_models = list(cfg.get("video_models") or defaults["video"])
            return {
                **cfg,
                **oct_creds,
                "mode": "echo_account",
                "image_model": str(cfg.get("image_model") or defaults["image"][0]),
                "image_models": image_models,
                "video_model": str(cfg.get("video_model") or defaults["video"][0]),
                "video_models": video_models,
            }
    return {}


def _gateway_settings(kind: str) -> tuple[str, str, str, list[str], dict[str, Any]]:
    if _env_gateway_set():
        base = os.environ.get("ECHO_MEDIA_BASE_URL", "").strip()
        api_key = os.environ.get("ECHO_MEDIA_API_KEY", "").strip()
        default = os.environ.get(f"ECHO_{kind.upper()}_MODEL", "").strip()
        extras = [x.strip() for x in os.environ.get(f"ECHO_{kind.upper()}_MODELS", "").split(",")]
        meta: dict[str, Any] = {"mode": "env"}
    else:
        cfg = _plugin_gateway_config()
        base = str(cfg.get("base_url") or "").strip()
        api_key = str(cfg.get("api_key") or "").strip()
        default = str(cfg.get(f"{kind}_model") or "").strip()
        raw_models = cfg.get(f"{kind}_models")
        extras = [str(x).strip() for x in raw_models] if isinstance(raw_models, list) else []
        meta = {"mode": cfg.get("mode", ""), "actor": cfg.get("actor"), "store": cfg.get("store")}
    models = list(dict.fromkeys(x for x in [default, *extras] if x))
    return base, api_key, default, models, meta


def selected() -> bool:
    return bool(_env_gateway_set() or _plugin_gateway_config())


def model_catalog() -> dict:
    result = {}
    for kind in ("image", "video"):
        _, _, default, models, _ = _gateway_settings(kind)
        result[kind] = {
            "default": default or None,
            "models": models,
            "available": not bool(configuration_error(kind)),
        }
    return result


def configuration_error(kind: str) -> str:
    base, api_key, default, _, _ = _gateway_settings(kind)
    parsed = urlparse(base)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.netloc
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        return "Echo 生成服务地址未配置或无效"
    if not api_key:
        return "Echo 生成服务凭据未配置"
    if not default:
        return "Echo 生成服务默认模型未配置"
    return ""


def _handle_gateway_http_error(
    exc: httpx.HTTPError, *, task_id: str, meta: dict[str, Any]
) -> dict[str, Any]:
    if isinstance(exc, httpx.HTTPStatusError):
        status = getattr(exc.response, "status_code", 0)
        if status == 401 and meta.get("mode") == "echo_account":
            store = meta.get("store")
            actor = meta.get("actor")
            if store is not None and actor:
                with contextlib.suppress(Exception):
                    store.mark_token_invalid(actor, "TOKEN_EXPIRED")
            return {
                "ok": False,
                "error": "Echo 账号登录已过期，请重新登录",
                "task_id": task_id or None,
            }
        if status == 402:
            return {
                "ok": False,
                "error": "Echo 积分不足，请充值或开通会员",
                "task_id": task_id or None,
            }
    # Never automatically repeat a possibly billed creation request.
    return {
        "ok": False,
        "error": "Echo 生成服务请求失败，请检查服务任务记录后再重试",
        "task_id": task_id or None,
    }


def _format_gateway_response(
    kind: str, data: dict[str, Any], *, chosen: str, task_id: str
) -> dict[str, Any]:
    if kind == "image":
        images = data.get("data", [])
        urls = (
            [
                item["url"]
                for item in images
                if isinstance(item, dict) and isinstance(item.get("url"), str)
            ]
            if isinstance(images, list)
            else []
        )
        if not urls:
            return {"ok": False, "error": "Echo 图片服务未返回图片 URL"}
        return {"ok": True, "provider": "echo", "model": chosen, "url": urls[0], "urls": urls}
    result = {key: data[key] for key in ("status", "progress", "video_url", "url") if key in data}
    identifier = data.get("task_id") or data.get("id") or task_id
    if not identifier and not result.get("video_url") and not result.get("url"):
        return {"ok": False, "error": "Echo 视频服务未返回任务或视频 URL"}
    return {
        "ok": data.get("status") not in {"failed", "cancelled", "canceled"},
        "provider": "echo",
        "model": chosen,
        "task_id": identifier,
        **result,
    }


def generate(kind: str, prompt: str, *, model: str | None = None, task_id: str = "", **parameters):
    if kind not in {"image", "video"}:
        return {"ok": False, "error": "unsupported_media_kind"}
    error = configuration_error(kind)
    if error:
        return {"ok": False, "error": error}
    base, api_key, default, models, meta = _gateway_settings(kind)
    allowed = set(models)
    from runtime.platform.process.session import current_session

    session = current_session()
    preferences = session.metadata.get("design_capabilities", {}) if session else {}
    pinned = preferences.get(f"{kind}_model") if isinstance(preferences, dict) else None
    chosen = pinned or model or default
    if chosen not in allowed:
        return {"ok": False, "error": "所选模型未在 Echo 生成服务中启用"}
    path = (
        "/videos/" + quote(task_id, safe="")
        if task_id and kind == "video"
        else ("/images/generations" if kind == "image" else "/videos/generations")
    )
    if task_id and kind != "video":
        return {"ok": False, "error": "unsupported_media_task"}
    payload = {
        "model": chosen,
        "prompt": prompt,
        **{k: v for k, v in parameters.items() if v is not None},
    }
    try:
        with httpx.Client(timeout=120, follow_redirects=False) as client:
            headers = {"Authorization": f"Bearer {api_key}"}
            response = (
                client.get(base.rstrip("/") + path, headers=headers)
                if task_id
                else client.post(base.rstrip("/") + path, headers=headers, json=payload)
            )
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPError as exc:
        return _handle_gateway_http_error(exc, task_id=task_id, meta=meta)
    except ValueError:
        return {"ok": False, "error": "Echo 生成服务返回格式无效", "task_id": task_id or None}
    if not isinstance(data, dict):
        return {"ok": False, "error": "Echo 生成服务返回格式无效"}
    return _format_gateway_response(kind, data, chosen=chosen, task_id=task_id)
