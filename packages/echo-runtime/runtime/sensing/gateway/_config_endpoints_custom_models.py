"""Custom-model lifecycle endpoints for the config router.

Pure structural split of ``_config_endpoints.py`` — no logic changes.
``_register_custom_models`` attaches the upsert / delete / test endpoints
for user-added models to the injected router, reading shared state through
the injected ``_ConfigCtx``.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import Depends, HTTPException

from runtime.sensing.gateway._config_helpers import (
    _custom_model_wire_entry,
    _entry_1m_enabled,
)
from runtime.sensing.gateway._config_models import (
    CustomModelDeleteResponse,
    CustomModelTestResponse,
)

# Minimal 1×1 transparent PNG — the cheapest payload that lets an
# OpenAI-compatible / Anthropic / Gemini endpoint confirm a model
# actually accepts image input.
_TINY_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
    "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


def _probe_vision_support(router: Any, *, model: str) -> bool | None:
    """Confirm whether a custom model accepts image input.

    Sends a minimal image canary through ``router``. The config-test
    caller has already validated the endpoint + key with a text ping,
    so an upstream ``4xx`` on the image payload means the model itself
    rejects images (no vision); a transport-level failure at that point
    is inconclusive.

    Returns
    -------
    bool | None
        ``True``  — image canary accepted (model supports vision).
        ``False`` — upstream rejected the image payload (no vision).
        ``None``  — probe inconclusive (transport error, etc.).
    """
    from runtime.sensing.model_router.models import Message, ModelRequest

    try:
        router.call(
            ModelRequest(
                model=model,
                messages=[Message(role="user", content="ping")],
                images_b64=[_TINY_PNG_B64],
                max_tokens=1,
            )
        )
        return True
    except Exception as exc:  # noqa: BLE001 — canary failures are classification input
        # Routers surface upstream rejections as ``http_<code>``-prefixed
        # messages. Anything else (httpx timeouts, DNS, 5xx) we can't
        # attribute to the model rejecting images → inconclusive.
        if any(code in str(exc) for code in ("400", "422")):
            return False
        return None


_DEFAULT_REASONING_EFFORTS = {"off", "high", "max", "none"}


def _normalize_models_list(model_id: str, body: dict[str, Any], prev: dict[str, Any]) -> list[str]:
    raw_models = body.get("models")
    models: list[str]
    if isinstance(raw_models, list):
        models = [str(m).strip() for m in raw_models if str(m or "").strip()]
    else:
        models = []
        if "model" in body and isinstance(body["model"], str) and body["model"].strip():
            models.append(body["model"].strip())
        if (
            "model_performance" in body
            and isinstance(body["model_performance"], str)
            and body["model_performance"].strip()
            and body["model_performance"].strip() not in models
        ):
            models.append(body["model_performance"].strip())
    if not models and isinstance(prev.get("models"), list) and prev["models"]:
        models = [str(m).strip() for m in prev["models"] if str(m or "").strip()]
    if not models:
        legacy_primary = prev.get("model")
        if isinstance(legacy_primary, str) and legacy_primary.strip():
            models.append(legacy_primary.strip())
    return models or [model_id]


def _build_custom_model_entry(
    model_id: str, body: dict[str, Any], prev: dict[str, Any]
) -> dict[str, Any]:
    default_headers = body.get("default_headers")
    if default_headers is None:
        default_headers = prev.get("default_headers") or {}
    if not isinstance(default_headers, dict):
        default_headers = {}
    if "default_reasoning_effort" in body:
        raw_effort = body["default_reasoning_effort"]
        normalized_effort = (
            str(raw_effort).strip().lower()
            if raw_effort is not None
            and str(raw_effort).strip().lower() in _DEFAULT_REASONING_EFFORTS
            else None
        )
    else:
        normalized_effort = prev.get("default_reasoning_effort")

    models = _normalize_models_list(model_id, body, prev)
    raw_context_window = (
        body.get("context_window") if "context_window" in body else prev.get("context_window")
    )
    try:
        parsed_window = int(raw_context_window) if raw_context_window is not None else 0
    except (TypeError, ValueError):
        parsed_window = 0
    context_window: int | None = parsed_window if 8_192 <= parsed_window <= 2_000_000 else None
    enable_1m_context = (
        bool(body["enable_1m_context"])
        if "enable_1m_context" in body
        else _entry_1m_enabled(prev, models)
    )
    raw_codex_wire = (
        body.get("codex_wire_api") if "codex_wire_api" in body else prev.get("codex_wire_api") or ""
    )
    return {
        "id": model_id,
        "name": body.get("name") or model_id,
        "provider": body.get("provider") or prev.get("provider") or "openai",
        "base_url": body.get("base_url") or prev.get("base_url") or "",
        "api_key": body.get("api_key") or prev.get("api_key") or "",
        "credential_ref": (
            body["credential_ref"] if "credential_ref" in body else prev.get("credential_ref")
        ),
        "managed_by_plugin": (
            body["managed_by_plugin"]
            if "managed_by_plugin" in body
            else prev.get("managed_by_plugin")
        ),
        "models": models,
        "context_window": context_window,
        "enable_1m_context": enable_1m_context,
        "display_name": (body.get("display_name") or body.get("name") or model_id),
        "supports_thinking": (
            body["supports_thinking"]
            if "supports_thinking" in body
            else prev.get("supports_thinking", False)
        ),
        "default_reasoning_effort": normalized_effort,
        "supports_vision": (
            body["supports_vision"] if "supports_vision" in body else prev.get("supports_vision")
        ),
        "supports_tool_use": (
            body["supports_tool_use"]
            if "supports_tool_use" in body
            else prev.get("supports_tool_use", True)
        ),
        "omit_sampling_parameters": (
            body["omit_sampling_parameters"]
            if "omit_sampling_parameters" in body
            else prev.get("omit_sampling_parameters")
        ),
        "compat_profile": (
            body["compat_profile"] if "compat_profile" in body else prev.get("compat_profile")
        ),
        "thinking_request_style": (
            body["thinking_request_style"]
            if "thinking_request_style" in body
            else prev.get("thinking_request_style")
        ),
        "drop_tool_choice": (
            body["drop_tool_choice"] if "drop_tool_choice" in body else prev.get("drop_tool_choice")
        ),
        "strict_tool_schema": (
            body["strict_tool_schema"]
            if "strict_tool_schema" in body
            else prev.get("strict_tool_schema")
        ),
        "max_temperature": (
            body["max_temperature"] if "max_temperature" in body else prev.get("max_temperature")
        ),
        "unsupported_request_fields": (
            body["unsupported_request_fields"]
            if "unsupported_request_fields" in body
            else prev.get("unsupported_request_fields")
        ),
        "wire_api": (
            "responses" if body.get("wire_api", prev.get("wire_api")) == "responses" else None
        ),
        "codex_wire_api": (
            "responses" if str(raw_codex_wire).strip().casefold() == "responses" else None
        ),
        "default_headers": default_headers,
    }


def _resolve_test_upstream_model(model_id: Any, body: dict[str, Any], prev: dict[str, Any]) -> str:
    if isinstance(body.get("model"), str) and body["model"].strip():
        return body["model"].strip()
    raw = body.get("models")
    if isinstance(raw, list):
        for m in raw:
            if isinstance(m, str) and m.strip():
                return m.strip()
    if isinstance(prev.get("models"), list):
        for m in prev["models"]:
            if isinstance(m, str) and m.strip():
                return m.strip()
    if isinstance(prev.get("model"), str) and prev["model"].strip():
        return prev["model"].strip()
    return model_id if isinstance(model_id, str) else ""


def _build_test_router(
    *,
    provider: str,
    base_url: str,
    api_key: str,
    upstream_model: str,
    default_headers: dict[str, Any],
    body: dict[str, Any],
    prev: dict[str, Any],
) -> tuple[Any, str]:
    if provider in ("anthropic", "claude"):
        from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter

        return (
            AnthropicModelRouter(
                api_key=api_key,
                default_model=upstream_model,
                base_url=(base_url or None),
            ),
            "anthropic",
        )
    if provider in ("gemini", "google"):
        from runtime.sensing.model_router.gemini_router import GeminiModelRouter

        return (
            GeminiModelRouter(
                api_key=api_key,
                default_model=upstream_model,
                base_url=(base_url or "https://generativelanguage.googleapis.com/v1beta"),
                extra_headers=default_headers,
            ),
            "gemini",
        )
    if body.get("wire_api", prev.get("wire_api")) == "responses":
        from runtime.sensing.model_router.openai_responses_router import (
            OpenAIResponsesModelRouter,
        )

        provider_name = str(prev.get("compat_profile") or "openai_responses")
        return (
            OpenAIResponsesModelRouter(
                base_url=base_url,
                api_key=api_key,
                default_model=upstream_model,
                extra_headers=default_headers,
                timeout_seconds=15.0,
                provider_name=provider_name,
            ),
            provider_name,
        )
    from runtime.sensing.model_router.openai_router import OpenAIModelRouter

    return (
        OpenAIModelRouter(
            base_url=base_url,
            api_key=api_key,
            default_model=upstream_model,
            extra_headers=default_headers,
            timeout_seconds=15.0,
        ),
        "openai",
    )


def _run_custom_model_test(
    custom_models_state: dict[str, Any], body: dict[str, Any]
) -> dict[str, Any]:
    import time

    model_id = body.get("id")
    prev = (custom_models_state.get(model_id) if isinstance(model_id, str) else {}) or {}
    provider = str(body.get("provider") or prev.get("provider") or "openai").lower()
    base_url = str(body.get("base_url") or prev.get("base_url") or "")
    api_key = str(body.get("api_key") or prev.get("api_key") or "")
    if not api_key and prev.get("credential_ref"):
        from runtime.platform.models.model_provider_plugin import resolve_model_provider_api_key

        api_key = resolve_model_provider_api_key(prev)
    upstream_model = _resolve_test_upstream_model(model_id, body, prev)
    default_headers = body.get("default_headers")
    if default_headers is None:
        default_headers = prev.get("default_headers") or {}
    if not isinstance(default_headers, dict):
        default_headers = {}

    if not upstream_model:
        raise HTTPException(400, "model is required")
    if not api_key:
        raise HTTPException(400, "api_key is required")
    if provider not in ("anthropic", "claude") and not base_url:
        raise HTTPException(400, "base_url is required")

    try:
        from runtime.sensing.model_router.models import Message, ModelRequest

        router_for_test, provider_name = _build_test_router(
            provider=provider,
            base_url=base_url,
            api_key=api_key,
            upstream_model=upstream_model,
            default_headers=default_headers,
            body=body,
            prev=prev,
        )
        started = time.perf_counter()
        resp = router_for_test.call(
            ModelRequest(
                model=upstream_model,
                messages=[Message(role="user", content="ping")],
                max_tokens=8,
                temperature=0,
            )
        )
        latency_ms = int((time.perf_counter() - started) * 1000)
        supports_vision = (
            None
            if provider_name in {"echo_hotspot", "echo_team"}
            else _probe_vision_support(router_for_test, model=upstream_model)
        )
        return {
            "ok": True,
            "provider": provider_name,
            "model": upstream_model,
            "latency_ms": latency_ms,
            "message": (resp.text or "").strip()[:120] or "ok",
            "supports_vision": supports_vision,
        }
    except Exception as e:  # noqa: BLE001
        return {
            "ok": False,
            "provider": provider,
            "model": upstream_model,
            "latency_ms": None,
            "error": f"{type(e).__name__}: {e}",
        }


def _register_custom_models(router: Any, ctx: _ConfigCtx) -> None:
    custom_models_state = ctx.custom_models
    save = ctx.save
    unregister_entry = ctx.unregister_entry
    rebuild_routes = ctx.rebuild_routes
    require_admin = ctx.require_admin

    @router.put(
        "/api/config/custom-models/{model_id}",
        dependencies=[Depends(require_admin)],
    )
    @ctx.serialize_custom_models
    def api_upsert_custom_model(model_id: str, body: dict[str, Any]) -> dict[str, Any]:
        prev = custom_models_state.get(model_id, {})
        entry = _build_custom_model_entry(model_id, body, prev)
        if prev:
            unregister_entry(prev, fallback_id=model_id)
        custom_models_state[model_id] = entry
        save(model_id)
        status = rebuild_routes().get(
            model_id,
            {"ok": False, "error": "custom model disappeared during route rebuild"},
        )
        return {"model": _custom_model_wire_entry(entry), "_status": status}

    @router.delete(
        "/api/config/custom-models/{model_id}",
        response_model=CustomModelDeleteResponse,
        dependencies=[Depends(require_admin)],
    )
    @ctx.serialize_custom_models
    def api_delete_custom_model(model_id: str) -> dict[str, Any]:
        prev = custom_models_state.pop(model_id, None)
        save(model_id)
        removed = unregister_entry(prev, fallback_id=model_id)
        rebuild_routes()
        return {"ok": True, "removed": removed}

    @router.post(
        "/api/config/custom-models/test",
        response_model=CustomModelTestResponse,
        dependencies=[Depends(require_admin)],
    )
    def api_test_custom_model(body: dict[str, Any]) -> dict[str, Any]:
        """Run a tiny real chat completion against a custom model."""
        return _run_custom_model_test(custom_models_state, body)
