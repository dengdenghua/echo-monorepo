"""
Config router · identity-lock + providers + custom-models.

Carved out of the monolithic ``runtime/platform/ui/app.py`` (which
owned 48 endpoints in a single 2324-line factory). This router owns
the "configuration surface" that the frontend Settings / ModelPicker
panels speak to:

    GET    /api/config/identity-lock       · privacy-filter state
    PUT    /api/config/identity-lock       · admin toggle
    GET    /api/providers                  · LLM provider capability list
    GET    /api/config/custom-models       · list user-added models
    PUT    /api/config/custom-models/{id}  · upsert + persist + register
    DELETE /api/config/custom-models/{id}  · remove + persist + unregister

Public API is a single factory ``create_config_router(...)``. It
returns a ``ConfigRouter`` thin wrapper that exposes:

    .router           — FastAPI APIRouter to include on the main app
    .custom_models    — live dict, shared with app.py's /api/llm-models
                        merge endpoint so the existing merge logic
                        doesn't need duplicating here

Design notes
------------

* **State ownership moves with the routes.** The ``custom_models``
  dict used to be a local in ``create_app``; now it's owned by the
  router. app.py reads it through the returned wrapper when composing
  the model catalog.
* **Disk format unchanged.** Path and JSON shape stay the same so an
  in-place deploy doesn't lose user config. Integration tests in
  ``tests/test_app_config_endpoints.py`` pin this contract.
* **Dispatcher is optional.** Without a ``stack.planner.router``,
  register/unregister degrade to no-ops with a reason field —
  matches the pre-split behavior. Tests rely on this to exercise
  persistence without needing a full execution stack.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from contextlib import asynccontextmanager
from dataclasses import dataclass
from functools import wraps
from pathlib import Path
from typing import Any

from runtime.execution.codebuddy_account import CodeBuddyAccountService
from runtime.execution.codebuddy_credits import CodeBuddyCredits
from runtime.execution.codex_backend.account import CodexAccountService
from runtime.execution.codex_backend.model_profile import CodexModelPreferenceStore
from runtime.execution.codex_backend.paths import resolve_codex_state_root
from runtime.execution.codex_backend.upstream_update import CodexUpstreamUpdateService
from runtime.platform.models.custom_model_selection import selections_for_entry
from runtime.platform.process.paths import app_paths

try:
    from fastapi import APIRouter, Depends, HTTPException, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment, misc]
    Depends = None  # type: ignore[assignment, misc]
    HTTPException = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]

from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway._config_endpoints import (
    _build_endpoints,
    _ConfigCtx,
)
from runtime.sensing.gateway._config_helpers import (
    _entry_model_id,
    _entry_route_ids,
    _entry_upstreams,
)
from runtime.sensing.gateway._config_models import (
    ConstitutionProfilePutBody,
    ConstitutionProfileResponse,
    CustomModelDeleteResponse,
    CustomModelEntry,
    CustomModelsList,
    CustomModelTestResponse,
    CustomModelUpsertResponse,
    CustomModelUpsertStatus,
    IdentityLockPutBody,
    IdentityLockResponse,
    ProviderCapabilitiesWire,
    ProvidersResponse,
)

# ═══════════════════════════════════════════════════════════
# Wrapper · holds router + shared mutable state
# ═══════════════════════════════════════════════════════════


@dataclass
class ConfigRouter:
    """Bundle returned by ``create_config_router``.

    ╔════════════════════════════════════════════════════════════════════╗
    ║ config_router.py · navigation map (1265 lines).                    ║
    ║                                                                    ║
    ║   §1 ConfigRouter dataclass                       ~L180            ║
    ║   §2 create_config_router (factory)               ~L198            ║
    ║       §2.1 /api/config (root + put)               ~L426            ║
    ║       §2.2 /api/providers                         ~L489            ║
    ║       §2.3 /api/config/custom-models (CRUD)       ~L528            ║
    ║       §2.4 /api/config/local-models/scan|import   ~L650            ║
    ║       §2.5 /api/llm-models (merged catalog)       ~L996            ║
    ║       §2.6 /api/feature-flags                     ~L1112           ║
    ║       §2.7 /api/smart-routing                     ~L1140           ║
    ║       §2.8 /api/ai-mode                           ~L1178           ║
    ║       §2.9 /api/path-denylist                     ~L1230           ║
    ╚════════════════════════════════════════════════════════════════════╝

    ``custom_models`` is the canonical in-memory view of the
    persisted ``custom_models.json`` — callers outside this module
    (app.py's /api/llm-models merge) read it directly. Mutations
    happen only through the PUT/DELETE handlers so the on-disk file
    stays authoritative.
    """

    router: Any
    custom_models: dict[str, dict[str, Any]]
    codex_accounts: CodexAccountService
    codex_preferences: CodexModelPreferenceStore
    codex_updates: CodexUpstreamUpdateService
    model_provider_plugins: Any


# ═══════════════════════════════════════════════════════════
# Factory
# ═══════════════════════════════════════════════════════════


def _resolve_identity_from_request(
    request: Request,
    *,
    require_auth: bool,
    identity_store: Any,
    jwt_secret: str | None,
    jwt_issuer: str | None,
    jwt_audience: str | None,
) -> Any:
    """Resolve the full Identity (with roles) for admin checks."""
    if not require_auth or identity_store is None:
        return None
    from runtime.safety.auth.credential import request_credential

    token = request_credential(request)
    if not token:
        return None
    if jwt_secret and token.count(".") == 2:
        try:
            identity = identity_store.verify_jwt(
                token,
                secret=jwt_secret,
                required_issuer=jwt_issuer,
                required_audience=jwt_audience,
            )
            if identity is not None:
                return identity
        except Exception:  # noqa: BLE001 — fall through to api-key check
            pass
    try:
        return identity_store.verify_api_key(token)
    except Exception:  # noqa: BLE001 — unresolved identity → no roles
        return None


def _build_codex_services(
    *,
    codex_account_service: CodexAccountService | None,
    codex_preference_store: CodexModelPreferenceStore | None,
    codex_update_service: CodexUpstreamUpdateService | None,
    codex_state_root: Path | str | None,
    codex_preferences_path: Path | str | None,
    codex_legacy_source_home: Path | str | None,
    deployment_mode: str | None,
) -> tuple[CodexAccountService, CodexModelPreferenceStore, CodexUpstreamUpdateService]:
    resolved_codex_root = resolve_codex_state_root(codex_state_root)
    resolved_deployment = (
        str(deployment_mode or os.environ.get("ECHO_DEPLOYMENT_MODE") or "local").strip().casefold()
    )
    legacy_codex_home: Path | str | None = None
    if resolved_deployment == "local":
        legacy_codex_home = (
            codex_legacy_source_home
            if codex_legacy_source_home is not None
            else os.environ.get("ECHO_CODEX_SOURCE_HOME") or Path.home() / ".codex"
        )
    codex_accounts = codex_account_service or CodexAccountService(
        resolved_codex_root,
        legacy_source_home=legacy_codex_home,
        allow_local_principal_inheritance=resolved_deployment == "local",
        cooperative_lease_timeout_s=(
            8.0 if resolved_deployment == "local" and os.environ.get("ECHO_DESKTOP") == "1" else 0
        ),
    )
    codex_preferences = codex_preference_store or CodexModelPreferenceStore(
        Path(codex_preferences_path).expanduser().resolve(strict=False)
        if codex_preferences_path is not None
        else resolved_codex_root / "model_profile.json"
    )
    codex_updates = codex_update_service or CodexUpstreamUpdateService(
        resolved_codex_root / "upstream_update.json",
        check_interval_seconds=float(
            os.environ.get("ECHO_CODEX_UPDATE_CHECK_INTERVAL_SECONDS") or 6 * 60 * 60
        ),
        initial_check_delay_seconds=float(
            os.environ.get("ECHO_CODEX_UPDATE_INITIAL_DELAY_SECONDS") or 15
        ),
        allow_unavailable=True,
    )
    return codex_accounts, codex_preferences, codex_updates


def _disk_custom_models(path: Path) -> dict[str, dict[str, Any]]:
    """Entries currently on disk, or an empty mapping if unreadable."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(data, dict):
        return {}
    return {k: v for k, v in data.items() if isinstance(v, dict)}


def _save_custom_models(
    path: Path,
    lock: threading.RLock,
    state: dict[str, dict[str, Any]],
    *touched: str,
) -> None:
    """Persist, writing through only the ids this request changed."""
    with lock:
        merged = _disk_custom_models(path)
        for model_id in touched:
            entry = state.get(model_id)
            if entry is None:
                merged.pop(model_id, None)
            else:
                merged[model_id] = entry
        temp_path: Path | None = None
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=path.parent,
                prefix=f".{path.name}.",
                suffix=".tmp",
                delete=False,
            ) as handle:
                temp_path = Path(handle.name)
                json.dump(merged, handle, ensure_ascii=False, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_path, path)
            temp_path = None
        except OSError as exc:  # noqa: BLE001 — in-memory mutation already succeeded
            logging.getLogger(__name__).error(
                "failed to persist custom model config to %s: %s",
                path,
                exc,
            )
        finally:
            if temp_path is not None:
                try:
                    temp_path.unlink(missing_ok=True)
                except OSError:
                    logging.getLogger(__name__).debug(
                        "failed to remove temporary custom model config %s",
                        temp_path,
                        exc_info=True,
                    )


def _load_custom_models(
    path: Path,
    lock: threading.RLock,
    state: dict[str, dict[str, Any]],
) -> None:
    with lock:
        try:
            raw = path.read_text(encoding="utf-8")
            data = json.loads(raw)
            if isinstance(data, dict):
                for entry in data.values():
                    if isinstance(entry, dict):
                        entry.pop("max_tokens", None)
                state.update({k: v for k, v in data.items() if isinstance(v, dict)})
                _save_custom_models(path, lock, state, *state)
        except (OSError, json.JSONDecodeError):  # noqa: BLE001
            pass


def _build_provider_routers(
    *,
    provider: str,
    model_id: str,
    entry: dict[str, Any],
    primary_model: str,
    api_key: str,
    base_url: str,
    default_headers: dict[str, Any],
    responses_models: set[str],
) -> tuple[Any, Any | None]:
    responses_router: Any | None = None
    if provider in ("anthropic", "claude"):
        from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter

        sub_router: Any = AnthropicModelRouter(
            api_key=api_key,
            default_model=primary_model,
            base_url=(base_url or None),
        )
    elif provider in ("gemini", "google"):
        from runtime.sensing.model_router.gemini_router import GeminiModelRouter

        sub_router = GeminiModelRouter(
            api_key=api_key,
            default_model=primary_model,
            base_url=(base_url or "https://generativelanguage.googleapis.com/v1beta"),
            extra_headers=default_headers,
        )
    else:
        from runtime.sensing.model_router.openai_router import OpenAIModelRouter

        if not base_url:
            raise ValueError("base_url required for openai-compat")
        sub_router = OpenAIModelRouter(
            base_url=base_url,
            api_key=api_key or "dummy",
            default_model=primary_model,
            extra_headers=default_headers,
            custom_model_entry=entry,
        )
        if responses_models:
            from runtime.sensing.model_router.openai_responses_router import (
                OpenAIResponsesModelRouter,
            )

            responses_router = OpenAIResponsesModelRouter(
                base_url=base_url,
                api_key=api_key or "dummy",
                default_model=next(iter(responses_models)),
                extra_headers=default_headers,
                provider_name=str(entry.get("compat_profile") or model_id),
            )
    return sub_router, responses_router


def _build_upstream_rewrite_wrapper(
    *,
    sub_router: Any,
    upstreams: list[str],
    selection_models: dict[str, str],
    responses_router: Any | None,
    responses_models: set[str],
    entry: dict[str, Any],
    deferred_credentials: bool,
    credential_store: Any,
    build_routers_fn: Any,
) -> Any:
    from runtime.sensing.model_router.models import (
        ModelRequest as _MR,  # noqa: N814
    )
    from runtime.sensing.model_router.models import (
        ModelRouter as _MRR,  # noqa: N814
    )

    class _UpstreamModelRewrite(_MRR):
        """Dispatch wrapper mapping request models to upstream slots."""

        def __init__(self) -> None:
            self._inner = sub_router
            self._responses_inner = responses_router
            self._responses_models = set(responses_models)
            self._upstreams = list(upstreams)
            self._selection_models = dict(selection_models)
            self._default = self._upstreams[0] if self._upstreams else ""

        def _resolve(self, request: _MR) -> str:
            selected = self._selection_models.get(request.model)
            if selected is not None:
                return selected
            requested = request.model.removesuffix("::1m")
            if requested in self._upstreams:
                return requested
            return self._default

        def call(self, request: _MR):
            resolved = self._resolve(request)
            rewritten = request.model_copy(update={"model": resolved})
            inner = self._request_router(resolved)
            return inner.call(rewritten)

        def _request_router(self, resolved: str) -> _MRR:
            inner, responses = self._inner, self._responses_inner
            if deferred_credentials:
                from runtime.platform.models.model_provider_plugin import (
                    resolve_model_provider_api_key,
                )
                from runtime.sensing.model_router.models import LLMResponseFormatError

                key = resolve_model_provider_api_key(entry, credential_store=credential_store)
                if not key:
                    raise LLMResponseFormatError("当前用户尚未连接模型插件，请在插件设置中连接。")
                inner, responses = build_routers_fn(key)
            return (
                responses if responses is not None and resolved in self._responses_models else inner
            )

        def call_stream(self, request: _MR):
            resolved = self._resolve(request)
            rewritten = request.model_copy(update={"model": resolved})
            inner = self._request_router(resolved)
            yield from inner.call_stream(rewritten)

        @property
        def default_model(self) -> str:
            return self._default

        @property
        def capabilities(self):
            from dataclasses import replace

            caps = getattr(self._inner, "capabilities", None) or getattr(
                self._responses_inner, "capabilities", None
            )
            if caps is None:
                return None
            if entry.get("supports_tool_use") is False:
                return replace(caps, supports_tool_use=False)
            return caps

    return _UpstreamModelRewrite()


def _register_custom_model_entry(
    dispatcher: Any,
    entry: dict[str, Any],
    *,
    credential_store: Any,
) -> dict[str, Any]:
    if dispatcher is None or not hasattr(dispatcher, "register"):
        return {"ok": False, "error": "planner has no ModelDispatchRouter"}
    model_id = _entry_model_id(entry)
    if not model_id:
        return {"ok": False, "error": "id required"}
    provider = (entry.get("provider") or "openai").lower()
    base_url = entry.get("base_url") or ""
    api_key = entry.get("api_key") or ""
    deferred_credentials = not api_key and bool(entry.get("credential_ref"))
    upstreams = _entry_upstreams(entry, model_id)
    if not upstreams:
        return {"ok": False, "error": "models list is empty"}
    primary_model = upstreams[0]
    from runtime.platform.models.model_provider_plugin import model_provider_responses_models

    responses_models = set(model_provider_responses_models(entry, upstreams))
    default_headers = entry.get("default_headers") or {}
    if not isinstance(default_headers, dict):
        default_headers = {}

    def _build(key: str) -> tuple[Any, Any | None]:
        return _build_provider_routers(
            provider=provider,
            model_id=model_id,
            entry=entry,
            primary_model=primary_model,
            api_key=key,
            base_url=base_url,
            default_headers=default_headers,
            responses_models=responses_models,
        )

    try:
        sub_router, responses_router = _build(api_key)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"router init failed: {e}"}

    selection_models = {
        selection.selection_id: selection.model
        for selection in selections_for_entry(model_id, entry)
    }
    wrapper = _build_upstream_rewrite_wrapper(
        sub_router=sub_router,
        upstreams=upstreams,
        selection_models=selection_models,
        responses_router=responses_router,
        responses_models=responses_models,
        entry=entry,
        deferred_credentials=deferred_credentials,
        credential_store=credential_store,
        build_routers_fn=_build,
    )
    for route_id in _entry_route_ids(entry, model_id):
        dispatcher.register(route_id, wrapper)
    return {"ok": True, "model_id": model_id}


def _apply_team_catalog_entries(
    connection: dict[str, Any],
    models: list[dict[str, Any]],
    *,
    lock: threading.RLock,
    state: dict[str, dict[str, Any]],
    load_fn: Any,
    save_fn: Any,
    unregister_fn: Any,
    rebuild_routes_fn: Any,
) -> None:
    prefix = "echo_team_" + connection["id"] + "_"
    entries = {}
    for model in models:
        entry_id = prefix + model["id"]
        entries[entry_id] = {
            "id": entry_id,
            "name": "团队 · " + model["display_name"],
            "display_name": "团队 · " + model["display_name"],
            "provider": "openai",
            "base_url": connection["base_url"],
            "api_key": connection["token"],
            "models": [model["id"]],
            "wire_api": "responses" if model["wire_api"] == "responses" else None,
            "codex_wire_api": "responses" if model["wire_api"] == "responses" else None,
            "compat_profile": "echo_team",
            "supports_tool_use": True,
        }
    with lock:
        load_fn()
        existing = {key: value for key, value in state.items() if key.startswith(prefix)}
        if existing == entries:
            return
        for key, value in existing.items():
            unregister_fn(value, fallback_id=key)
            state.pop(key, None)
        state.update(entries)
        save_fn(*set(existing).union(entries))
        statuses = rebuild_routes_fn()
        if any(not statuses[key].get("ok") for key in entries):
            raise ValueError("团队模型路由未生效")


def create_config_router(
    *,
    stack: Any = None,
    custom_models_path: Path | str | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    codex_account_service: CodexAccountService | None = None,
    codex_preference_store: CodexModelPreferenceStore | None = None,
    codex_update_service: CodexUpstreamUpdateService | None = None,
    codex_state_root: Path | str | None = None,
    codex_preferences_path: Path | str | None = None,
    codex_legacy_source_home: Path | str | None = None,
    deployment_mode: str | None = None,
    credential_store: Any = None,
) -> ConfigRouter:
    """Build the FastAPI router + state bundle."""
    require_fastapi(__name__)

    def _auth_dep(request: Request) -> None:
        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )  # AUTH-OK: actor-agnostic; dependency authenticates; endpoint handlers enforce scope and roles

    def _require_admin(request: Request) -> None:
        if not require_auth:
            return
        identity = _resolve_identity_from_request(
            request,
            require_auth=require_auth,
            identity_store=identity_store,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        roles = getattr(identity, "roles", ()) or ()
        if "admin" not in {str(r).lower() for r in roles}:
            raise HTTPException(403, "admin role required")

    path = (
        Path(custom_models_path)
        if custom_models_path is not None
        else app_paths().custom_models_path
    )
    custom_models_state: dict[str, dict[str, Any]] = {}
    custom_models_lock = threading.RLock()
    codex_accounts, codex_preferences, codex_updates = _build_codex_services(
        codex_account_service=codex_account_service,
        codex_preference_store=codex_preference_store,
        codex_update_service=codex_update_service,
        codex_state_root=codex_state_root,
        codex_preferences_path=codex_preferences_path,
        codex_legacy_source_home=codex_legacy_source_home,
        deployment_mode=deployment_mode,
    )
    codebuddy_accounts = CodeBuddyAccountService()
    codebuddy_credits = CodeBuddyCredits()

    @asynccontextmanager
    async def _config_lifespan(_app: Any):
        codex_accounts.start_idle_reaper()
        codex_updates.start()
        try:
            yield
        finally:
            await codebuddy_credits.close()
            await codebuddy_accounts.close_all()
            await codex_updates.close()
            await codex_accounts.close_all()

    router = APIRouter(
        tags=["config"],
        dependencies=[Depends(_auth_dep)],
        lifespan=_config_lifespan,
    )

    def _serialize_custom_models(handler: Any) -> Any:
        @wraps(handler)
        def _locked(*args: Any, **kwargs: Any) -> Any:
            with custom_models_lock:
                return handler(*args, **kwargs)

        return _locked

    def _custom_models_snapshot() -> dict[str, dict[str, Any]]:
        with custom_models_lock:
            return {model_id: dict(entry) for model_id, entry in custom_models_state.items()}

    def _save(*touched: str) -> None:
        _save_custom_models(path, custom_models_lock, custom_models_state, *touched)

    def _load() -> None:
        _load_custom_models(path, custom_models_lock, custom_models_state)

    def _dispatcher() -> Any:
        return getattr(getattr(stack, "planner", None) if stack else None, "router", None)

    def _unregister_entry(entry: dict[str, Any] | None, *, fallback_id: str = "") -> bool:
        dispatcher = _dispatcher()
        if dispatcher is None or not hasattr(dispatcher, "unregister"):
            return False
        route_ids = (
            _entry_route_ids(entry, fallback_id)
            if isinstance(entry, dict)
            else ([fallback_id] if fallback_id else [])
        )
        removed = False
        for route_id in route_ids:
            removed = bool(dispatcher.unregister(route_id)) or removed
        return removed

    def _register(entry: dict[str, Any]) -> dict[str, Any]:
        return _register_custom_model_entry(_dispatcher(), entry, credential_store=credential_store)

    def _rebuild_routes() -> dict[str, dict[str, Any]]:
        return {model_id: _register(entry) for model_id, entry in custom_models_state.items()}

    from runtime.platform.models.model_provider_plugin import ModelProviderPluginManager

    model_provider_plugins = ModelProviderPluginManager(
        custom_models=custom_models_state,
        lock=custom_models_lock,
        save=_save,
        unregister_entry=_unregister_entry,
        rebuild_routes=_rebuild_routes,
        credential_store=credential_store,
    )

    _load()
    for _entry in custom_models_state.values():
        _register(_entry)

    _build_endpoints(
        _ConfigCtx(
            router=router,
            custom_models=custom_models_state,
            custom_models_snapshot=_custom_models_snapshot,
            save=_save,
            load=_load,
            register=_register,
            unregister_entry=_unregister_entry,
            rebuild_routes=_rebuild_routes,
            serialize_custom_models=_serialize_custom_models,
            require_admin=_require_admin,
            stack=stack,
            codex_accounts=codex_accounts,
            codex_preferences=codex_preferences,
            codex_updates=codex_updates,
            codebuddy_accounts=codebuddy_accounts,
            codebuddy_credits=codebuddy_credits,
        )
    )

    from runtime.sensing.gateway.team_connections import TeamConnections
    from runtime.sensing.gateway.team_control import mount_team_control

    def apply_team_catalog(connection, models):
        _apply_team_catalog_entries(
            connection,
            models,
            lock=custom_models_lock,
            state=custom_models_state,
            load_fn=_load,
            save_fn=_save,
            unregister_fn=_unregister_entry,
            rebuild_routes_fn=_rebuild_routes,
        )

    team_connections = TeamConnections(
        path.with_name(path.stem + ".team-connections.db"), apply_team_catalog
    )
    mount_team_control(router, _require_admin, team_connections)
    router.add_event_handler("startup", team_connections.start_worker)
    router.add_event_handler("shutdown", team_connections.stop_worker)

    return ConfigRouter(
        router=router,
        custom_models=custom_models_state,
        codex_accounts=codex_accounts,
        codex_preferences=codex_preferences,
        codex_updates=codex_updates,
        model_provider_plugins=model_provider_plugins,
    )


__all__ = [
    "ConstitutionProfilePutBody",
    "ConstitutionProfileResponse",
    "ConfigRouter",
    "CustomModelDeleteResponse",
    "CustomModelEntry",
    "CustomModelsList",
    "CustomModelTestResponse",
    "CustomModelUpsertResponse",
    "CustomModelUpsertStatus",
    "IdentityLockPutBody",
    "IdentityLockResponse",
    "ProviderCapabilitiesWire",
    "ProvidersResponse",
    "create_config_router",
]
