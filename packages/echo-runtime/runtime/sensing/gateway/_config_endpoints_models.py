"""Model listing & compatibility endpoints for the config router.

Pure structural split of ``_config_endpoints.py`` — no logic changes.
``_register_models`` attaches the provider-catalog, custom-model listing,
compat-diagnostics, compat-profile and merged ``/api/llm-models`` endpoints
to the injected router, reading ``custom_models_state`` through the injected
``_ConfigCtx``. ``_register_opencode`` adds OpenCode's reasoning variants and
engine prewarm.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Request

from runtime.platform.models.custom_model_selection import custom_model_selection_id
from runtime.sensing.gateway._config_helpers import (
    _builtin_openai_compat_catalog,
    _compat_diagnostic_for_entry,
    _custom_model_wire_entry,
    _entry_1m_enabled,
    _entry_context_window,
    _entry_model_id,
    _entry_supported_efforts,
)
from runtime.sensing.gateway._config_models import (
    CustomModelsList,
    OpenCodePrewarmResponse,
    ProvidersResponse,
)

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


def _register_opencode(router: Any, stack: Any) -> None:
    """The OpenCode engine's model questions, answered by the process the
    conversations of that identity share (``server_directory``)."""

    @router.get("/api/opencode/reasoning-variants")
    async def api_opencode_reasoning_variants(request: Request, model: str) -> dict[str, Any]:
        from runtime.execution import opencode_backend as backend
        from runtime.execution.opencode_roles import prewarm_shared_turn
        from runtime.safety.auth.scope import scope_from_request

        scope = scope_from_request(request)
        try:
            resolved = backend.resolve_zen_model(model, backend.zen_catalog())
            command = backend.executable()
            if not command:
                raise backend.OpenCodeError("OpenCode 尚未安装")
            # The conversations' own engine root: asking warms the process the
            # next reply uses instead of keeping a second one alive.
            async with backend.managed_server(
                command,
                backend.server_directory(scope),
                backend.model_key(scope, resolved),
                resolved,
                shared_turn=prewarm_shared_turn(stack, scope, resolved),
            ) as client:
                variants = await backend.reasoning_variants(client, resolved)
            return {"reasoning_efforts": ["off" if v == "none" else v for v in variants]}
        except backend.OpenCodeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from None

    @router.post("/api/opencode/prewarm", response_model=OpenCodePrewarmResponse)
    async def api_opencode_prewarm(
        request: Request, model: str | None = None
    ) -> OpenCodePrewarmResponse:
        """Start the engine a conversation's next OpenCode reply will use.

        Best effort, so the first reply after idle skips ``opencode serve``'s
        cold start, Echo-routed models included. Any engine or model problem
        answers ``warm: false`` and is left for the turn itself to report.
        """
        from runtime.execution import opencode_backend as backend
        from runtime.execution.opencode_roles import prewarm_shared_turn
        from runtime.safety.auth.scope import scope_from_request

        scope = scope_from_request(request)
        try:
            resolved = backend.resolve_zen_model(model, backend.zen_catalog())
            command = backend.executable()
            if not command or not backend.inspect_readiness(scope)["available"]:
                return OpenCodePrewarmResponse(warm=False)
            warm = await backend.prewarm_text_server(
                command,
                backend.server_directory(scope),
                backend.model_key(scope, resolved),
                resolved,
                shared_turn=prewarm_shared_turn(stack, scope, resolved),
            )
        except (backend.OpenCodeError, OSError):
            return OpenCodePrewarmResponse(warm=False)
        return OpenCodePrewarmResponse(warm=warm)


def _expand_custom_model_variants(entry: dict[str, Any]) -> list[dict[str, Any]]:
    entry_id = entry["id"]
    entry_label = entry.get("display_name") or entry.get("name") or entry_id
    provider = entry.get("provider") or "openai"
    supports_thinking = bool(entry.get("supports_thinking"))
    supports_vision = bool(entry.get("supports_vision"))
    supports_tool_use = bool(entry.get("supports_tool_use", True))
    omit_sampling_parameters = entry.get("omit_sampling_parameters")

    raw_models = entry.get("models")
    variants: list[str] = []
    if isinstance(raw_models, list):
        variants = [str(m).strip() for m in raw_models if str(m or "").strip()]
    if not variants:
        legacy = entry.get("model")
        if isinstance(legacy, str) and legacy.strip():
            variants = [legacy.strip()]
    if not variants:
        variants = [entry_id]

    rows: list[dict[str, Any]] = []
    for variant in variants:
        context_window = _entry_context_window(entry, [variant])
        enable_1m_context = _entry_1m_enabled(entry, [variant])
        display = entry_label if len(variants) == 1 else (variant or entry_label)
        row = {
            "id": variant,
            "name": variant,
            "model": variant,
            "display_name": display,
            "source_display_name": entry_label,
            "provider": provider,
            "supports_thinking": supports_thinking,
            "supports_vision": supports_vision,
            "supports_tool_use": supports_tool_use,
            "is_free": bool(
                (entry.get("model_free_status") or {}).get(variant, entry.get("is_free", False))
            ),
            "context_window": context_window,
            "context_profile": "default",
            "omit_sampling_parameters": (
                bool(omit_sampling_parameters) if omit_sampling_parameters is not None else None
            ),
            "compat_profile": entry.get("compat_profile"),
            "thinking_request_style": entry.get("thinking_request_style"),
            "reasoning_efforts": _entry_supported_efforts(entry, variant),
            "drop_tool_choice": entry.get("drop_tool_choice"),
            "strict_tool_schema": entry.get("strict_tool_schema"),
            "max_temperature": entry.get("max_temperature"),
            "custom": True,
            "entry_id": entry_id,
            "selection_id": custom_model_selection_id(entry_id, variant, "default"),
        }
        rows.append(row)
        if enable_1m_context:
            rows.append(
                {
                    **row,
                    "id": f"{variant}::1m",
                    "name": f"{variant}::1m",
                    "context_window": 1_000_000,
                    "context_profile": "1m",
                    "selection_id": custom_model_selection_id(entry_id, variant, "1m"),
                }
            )
    return rows


def _register_models(router: Any, ctx: _ConfigCtx) -> None:
    custom_models_state = ctx.custom_models

    @router.get("/api/providers", response_model=ProvidersResponse)
    def api_list_providers() -> dict[str, Any]:
        providers: list[dict[str, Any]] = []
        specs: list[tuple[str, str, str]] = [
            ("anthropic", "runtime.sensing.model_router.anthropic_router", "AnthropicModelRouter"),
            ("openai", "runtime.sensing.model_router.openai_router", "OpenAIModelRouter"),
            ("gemini", "runtime.sensing.model_router.gemini_router", "GeminiModelRouter"),
        ]
        for name, modpath, classname in specs:
            try:
                mod = __import__(modpath, fromlist=[classname])
                cls = getattr(mod, classname, None)
                caps = getattr(cls, "capabilities", None) if cls is not None else None
                if caps is None:
                    continue
                providers.append(
                    {
                        "name": getattr(cls, "provider_name", name),
                        "supports_vision": caps.supports_vision,
                        "supports_tool_use": caps.supports_tool_use,
                        "supports_streaming": caps.supports_streaming,
                        "supports_prompt_cache": caps.supports_prompt_cache,
                        "supports_structured_output": caps.supports_structured_output,
                        "default_model": caps.default_model,
                        "pricing_hint": caps.pricing_hint,
                    }
                )
            except (OSError, ValueError, AttributeError):  # noqa: BLE001
                continue
        return {"providers": providers}

    @router.get("/api/config/custom-models", response_model=CustomModelsList)
    @ctx.serialize_custom_models
    def api_list_custom_models() -> dict[str, Any]:
        return {
            "models": [_custom_model_wire_entry(entry) for entry in custom_models_state.values()],
        }

    @router.get("/api/config/custom-models/compat-diagnostics")
    @ctx.serialize_custom_models
    def api_custom_model_compat_diagnostics(model_id: str | None = None) -> dict[str, Any]:
        entries = [
            entry
            for entry in custom_models_state.values()
            if model_id is None or _entry_model_id(entry) == model_id
        ]
        return {
            "schema": "echo.openai_compat_diagnostics.v1",
            "total": len(entries),
            "diagnostics": [_compat_diagnostic_for_entry(entry) for entry in entries],
        }

    @router.get("/api/config/openai-compat-profiles")
    def api_openai_compat_profiles() -> dict[str, Any]:
        from runtime.sensing.model_router.openai_compat_smoke_matrix import (
            openai_compat_smoke_readiness,
        )

        diagnostics = _builtin_openai_compat_catalog()
        return {
            "schema": "echo.openai_compat_profile_catalog.v1",
            "total": len(diagnostics),
            "diagnostics": diagnostics,
            "live_smoke": openai_compat_smoke_readiness(),
        }

    @router.get("/api/llm-models")
    @ctx.serialize_custom_models
    def api_llm_models() -> dict[str, Any]:
        custom: list[dict[str, Any]] = []
        for entry in custom_models_state.values():
            custom.extend(_expand_custom_model_variants(entry))
        return {"models": custom}
