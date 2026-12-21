"""Local-model discovery + one-click import endpoints for the config router.

Pure structural split of ``_config_endpoints.py`` — no logic changes.
``_register_local_models`` attaches the ``/scan`` and ``/import`` endpoints
that back the "本地模型" collapsible in the settings page, reading shared
state through the injected ``_ConfigCtx``.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

from fastapi import Depends

from runtime.sensing.gateway._config_helpers import _custom_model_wire_entry

if TYPE_CHECKING:
    from ._config_endpoints import _ConfigCtx


def _probe_local_model_endpoint(
    base: str,
    path: str,
    timeout: float = 0.6,
) -> tuple[list[str], str | None]:
    url = base.rstrip("/") + path
    try:
        from runtime.safety.auth.url_guard import safe_httpx_request

        resp = safe_httpx_request(
            "GET",
            url,
            headers={"Accept": "application/json"},
            timeout=timeout,
            allow_private=True,
            follow_redirects=False,
            read_cap_bytes=256_000,
        )
        if not (200 <= resp.status_code < 300):
            return [], f"http {resp.status_code}"
        payload = resp.content.decode("utf-8", errors="replace")
    except Exception as e:  # noqa: BLE001 - each probe is best-effort
        return [], f"connection: {type(e).__name__}"
    try:
        data = json.loads(payload)
    except json.JSONDecodeError:
        return [], "invalid json"
    if isinstance(data, dict) and isinstance(data.get("data"), list):
        ids = [
            model_id
            for m in data["data"]
            if isinstance(m, dict) and isinstance(model_id := m.get("id"), str)
        ]
        return ids, None
    if isinstance(data, dict) and isinstance(data.get("models"), list):
        names = [
            model_name
            for m in data["models"]
            if isinstance(m, dict) and isinstance(model_name := m.get("name"), str)
        ]
        return names, None
    return [], "unexpected schema"


def _scan_local_model_services(targets: str | None) -> dict[str, Any]:
    import concurrent.futures

    if targets:
        candidates = [
            ("openai", raw.strip().rstrip("/"), "/v1/models")
            for raw in targets.split(",")
            if raw.strip().rstrip("/")
        ]
    else:
        candidates = [
            ("openai", "http://127.0.0.1:11434", "/v1/models"),
            ("openai", "http://127.0.0.1:1234", "/v1/models"),
            ("openai", "http://127.0.0.1:8000", "/v1/models"),
            ("openai", "http://127.0.0.1:8001", "/v1/models"),
            ("openai", "http://127.0.0.1:8080", "/v1/models"),
        ]
    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        futures = {
            ex.submit(_probe_local_model_endpoint, base, path): (base, path)
            for (_, base, path) in candidates
        }
        for fut in concurrent.futures.as_completed(futures):
            base, path = futures[fut]
            ids, err = fut.result()
            if err is not None and "connection" in err:
                continue
            results.append(
                {
                    "provider": "openai",
                    "base_url": base.rstrip("/") + "/v1",
                    "probe_path": path,
                    "models": ids,
                    "status": "ok" if ids else "empty",
                    **({"error": err} if err else {}),
                }
            )
    if not any(r["base_url"].startswith("http://127.0.0.1:11434") for r in results):
        ids, err = _probe_local_model_endpoint("http://127.0.0.1:11434", "/api/tags")
        if err is None:
            results.append(
                {
                    "provider": "openai",
                    "base_url": "http://127.0.0.1:11434/v1",
                    "probe_path": "/api/tags",
                    "models": ids,
                    "status": "ok" if ids else "empty",
                }
            )
    return {"services": results}


def _import_local_model_entry(ctx: _ConfigCtx, body: dict[str, Any]) -> dict[str, Any]:
    from urllib.parse import urlparse

    custom_models_state = ctx.custom_models
    base_url = str(body.get("base_url") or "").rstrip("/")
    if not base_url:
        return {"ok": False, "error": "base_url required"}
    raw_models = body.get("models")
    if not isinstance(raw_models, list):
        return {"ok": False, "error": "models list required"}
    models = [str(m).strip() for m in raw_models if str(m or "").strip()]
    if not models:
        return {"ok": False, "error": "at least one model id required"}
    display_name = str(body.get("display_name") or models[0])
    parsed = urlparse(base_url)
    host = parsed.hostname or "localhost"
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    id_seed = f"local-{host}-{port}".replace(".", "-")
    provided_id = body.get("id")
    if isinstance(provided_id, str) and provided_id.strip():
        id_seed = provided_id.strip()
    model_id = id_seed
    suffix = 1
    while (
        model_id in custom_models_state
        and custom_models_state[model_id].get("base_url") != base_url
    ):
        suffix += 1
        model_id = f"{id_seed}-{suffix}"
    entry = {
        "id": model_id,
        "name": model_id,
        "provider": "openai",
        "base_url": base_url,
        "api_key": "",
        "models": models,
        "display_name": display_name,
        "supports_thinking": False,
        "supports_vision": False,
        "supports_tool_use": True,
        "omit_sampling_parameters": None,
        "compat_profile": None,
        "thinking_request_style": None,
        "drop_tool_choice": None,
        "strict_tool_schema": None,
        "max_temperature": None,
        "unsupported_request_fields": None,
        "default_headers": {},
    }
    previous = custom_models_state.get(model_id)
    if previous:
        ctx.unregister_entry(previous, fallback_id=model_id)
    custom_models_state[model_id] = entry
    ctx.save(model_id)
    status = ctx.rebuild_routes().get(
        model_id,
        {"ok": False, "error": "local model disappeared during route rebuild"},
    )
    return {
        "ok": True,
        "model_id": model_id,
        "entry": _custom_model_wire_entry(entry),
        "_status": status,
    }


def _register_local_models(router: Any, ctx: _ConfigCtx) -> None:
    require_admin = ctx.require_admin

    @router.get(
        "/api/config/local-models/scan",
        dependencies=[Depends(require_admin)],
    )
    def api_scan_local_models(targets: str | None = None) -> dict[str, Any]:
        """Probe common local LLM server ports in parallel."""
        return _scan_local_model_services(targets)

    @router.post(
        "/api/config/local-models/import",
        dependencies=[Depends(require_admin)],
    )
    @ctx.serialize_custom_models
    def api_import_local_model(body: dict[str, Any]) -> dict[str, Any]:
        """Take one row from ``/scan`` and write it into ``custom_models_state``."""
        return _import_local_model_entry(ctx, body)
