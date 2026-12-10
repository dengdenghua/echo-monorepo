"""Local creative-workbench integrations used by the Design canvas."""

from __future__ import annotations

import asyncio  # noqa: F401 - used by _design_studio_comfyui_routes & route handlers
import hashlib
import json
import os
import re
import threading
import time
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse
from uuid import uuid4

import httpx  # noqa: F401 - patched on module by ComfyUI tests
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse

from runtime.platform.process.comfyui_manager import (
    cancel_manager_job,  # noqa: F401 - patched on module by tests
    list_managed_models,  # noqa: F401 - patched on module by tests
    list_model_backups,  # noqa: F401 - patched on module by tests
    list_node_backups,  # noqa: F401 - patched on module by tests
    managed_home,
    manager_status,
    remove_managed_model,  # noqa: F401 - patched on module by tests
    restore_managed_model,  # noqa: F401 - patched on module by tests
    rollback_managed_node,  # noqa: F401 - patched on module by tests
    start_manager_job,  # noqa: F401 - patched on module by tests
    uninstall_managed_node,  # noqa: F401 - patched on module by tests
)
from runtime.platform.process.paths import app_paths
from runtime.platform.process.state import SQLiteBackend, StateStore
from runtime.sensing.gateway._design_studio_comfyui_routes import (
    _register_comfyui_manager_routes,
    _register_comfyui_model_routes,
    _register_queue_routes,
    _register_workflow_routes,
)
from runtime.sensing.gateway._design_studio_models import (
    _COMFY_MODEL_GROUPS,
    CanvasPresenceHeartbeat,
    CanvasSave,
    DesignCapabilityRequest,
    PluginNodeStatePut,
)
from runtime.sensing.gateway._design_studio_security import extract_design_asset_pack_sync
from runtime.sensing.gateway._untrusted_content import untrusted_file_response
from runtime.sensing.gateway.comfyui_supervisor import (
    process_status as comfyui_process_status,  # noqa: F401 - patched on module by tests
)
from runtime.sensing.gateway.comfyui_supervisor import (
    resolve_comfyui_home,
    start_comfyui,  # noqa: F401 - patched on module by tests
    stop_comfyui,  # noqa: F401 - patched on module by tests
)

_SAFE_NAME = re.compile(r"[^a-zA-Z0-9._\-\u4e00-\u9fff]+")
_SAFE_PROJECT_ID = re.compile(r"^[a-zA-Z0-9._-]{1,160}$")
_CANVAS_LOCK = threading.RLock()
_CANVAS_PRESENCE_LOCK = threading.RLock()
_CANVAS_PRESENCE: dict[str, dict[str, dict[str, Any]]] = {}
_CANVAS_PRESENCE_TTL_SECONDS = 8.0
_MAX_CANVAS_BYTES = 2 * 1024 * 1024
_MAX_PROJECT_ASSET_BYTES = 64 * 1024 * 1024
_ASSET_CATEGORIES = frozenset({"角色", "场景", "风格包", "道具", "自定义"})
_SKILL_PREVIEW_SUFFIXES = frozenset({".md", ".json", ".yaml", ".yml", ".txt"})
_MAX_PLUGIN_NODE_VALUE_BYTES = 256 * 1024
_MAX_PLUGIN_NODE_BYTES = 2 * 1024 * 1024
_MAX_PLUGIN_NODE_KEYS = 64
_PLUGIN_NODE_STATE_LOCK = threading.RLock()
_SAFE_STATE_COMPONENT = re.compile(r"^[a-zA-Z0-9._:-]{1,160}$")
_COMFY_MODEL_SUFFIXES = frozenset({".safetensors", ".ckpt", ".pt", ".pth", ".bin"})
_COMFY_REGISTRY_URL = "https://api.comfy.org"


def _comfyui_url() -> str:
    raw = os.environ.get("ECHO_COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
    parsed = urlparse(raw)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise RuntimeError("ECHO_COMFYUI_URL must point to a local HTTP service")
    return raw


def _comfyui_home() -> Path | None:
    return resolve_comfyui_home()


def _comfyui_dependencies() -> dict[str, Any]:
    """Summarize user-managed ComfyUI assets without modifying the installation."""
    home = _comfyui_home()
    configured = bool(os.environ.get("ECHO_COMFYUI_HOME", "").strip())
    model_counts = {group: 0 for group in _COMFY_MODEL_GROUPS}
    custom_nodes: list[str] = []
    if home is not None:
        models_dir = home / "models"
        for group in _COMFY_MODEL_GROUPS:
            directory = models_dir / group
            if not directory.is_dir():
                continue
            model_counts[group] = sum(
                1
                for path in directory.rglob("*")
                if path.is_file() and path.suffix.lower() in _COMFY_MODEL_SUFFIXES
            )
        nodes_dir = home / "custom_nodes"
        if nodes_dir.is_dir():
            custom_nodes = sorted(
                path.name
                for path in nodes_dir.iterdir()
                if path.is_dir() and not path.name.startswith((".", "_"))
            )[:200]
    managed = manager_status()
    return {
        "detected": home is not None,
        "configured": configured,
        "path": str(home) if home is not None else None,
        "model_counts": model_counts,
        "total_models": sum(model_counts.values()),
        "custom_nodes": custom_nodes,
        "total_custom_nodes": len(custom_nodes),
        "managed": bool(managed.get("installed")) and home == managed_home(),
        "manager": managed,
    }


def _workflow_dir() -> Path:
    target = app_paths().data_dir / "design" / "comfyui-workflows"
    target.mkdir(parents=True, exist_ok=True)
    return target


def _bundled_workflow_dir() -> Path:
    return (
        Path(__file__).resolve().parents[2]
        / "platform"
        / "plugins"
        / "bundled"
        / "comfyui_bridge"
        / "workflows"
    )


def _canvas_dir() -> Path:
    target = app_paths().data_dir / "design" / "project-canvases"
    target.mkdir(parents=True, exist_ok=True)
    return target


def _default_plugin_node_state_store() -> StateStore:
    target = app_paths().data_dir / "design" / "plugin-node-state.sqlite3"
    return StateStore(backend=SQLiteBackend(str(target)))


def _plugin_node_namespace(project_id: str, plugin_id: str, node_id: str) -> str:
    if not _SAFE_PROJECT_ID.fullmatch(project_id):
        raise HTTPException(404, "project not found")
    if not _SAFE_STATE_COMPONENT.fullmatch(plugin_id):
        raise HTTPException(422, "invalid plugin id")
    if not _SAFE_STATE_COMPONENT.fullmatch(node_id):
        raise HTTPException(422, "invalid plugin node id")
    return f"design.plugin-node.{project_id}.{plugin_id}.{node_id}"


def _plugin_node_key(key: str) -> str:
    if not _SAFE_STATE_COMPONENT.fullmatch(key):
        raise HTTPException(422, "invalid plugin state key")
    return key


def _canvas_path(project_id: str) -> Path:
    if not _SAFE_PROJECT_ID.fullmatch(project_id):
        raise HTTPException(404, "project not found")
    return _canvas_dir() / f"{project_id}.json"


def _project_asset_dir(project_id: str) -> Path:
    if not _SAFE_PROJECT_ID.fullmatch(project_id):
        raise HTTPException(404, "project not found")
    target = app_paths().data_dir / "design" / "project-assets" / project_id
    target.mkdir(parents=True, exist_ok=True)
    return target


def _asset_library_dir() -> Path:
    target = app_paths().data_dir / "design" / "asset-library"
    target.mkdir(parents=True, exist_ok=True)
    return target


def _creative_skill_dir(skill_id: str) -> Path:
    if not re.fullmatch(r"creative-[a-z0-9-]{2,120}", skill_id):
        raise HTTPException(404, "skill not found")
    root = Path(__file__).resolve().parents[2] / "execution" / "all_skills"
    target = root / skill_id
    if not target.is_dir() or target.is_symlink() or not (target / "SKILL.md").is_file():
        raise HTTPException(404, "skill not found")
    return target


def _asset_owner_key(request: Request) -> str:
    principal = getattr(request.state, "design_principal", None)
    if principal is None:
        return "local"
    identity = f"{getattr(principal, 'tenant_id', '')}:{getattr(principal, 'actor_id', '')}"
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()[:24]


def _asset_owner_dir(request: Request, persona_id: str | None = None) -> Path:
    target = _asset_library_dir() / _asset_owner_key(request)
    if persona_id:
        normalized = persona_id.strip()
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}", normalized):
            raise HTTPException(422, "invalid persona id")
        target = target / "personas" / normalized
    target.mkdir(parents=True, exist_ok=True)
    return target


def _asset_metadata(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _write_asset_metadata(path: Path, payload: dict[str, Any]) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    temporary.replace(path)


def _asset_kind(filename: str, content_type: str | None) -> str:
    marker = f"{filename.lower()} {(content_type or '').lower()}"
    if re.search(r"\.(png|jpe?g|webp|gif|svg)$|image/", marker):
        return "image"
    if re.search(r"\.(mp4|mov|webm|mkv)$|video/", marker):
        return "video"
    if re.search(r"\.(mp3|wav|m4a|aac|flac)$|audio/", marker):
        return "audio"
    if re.search(r"\.(csv|xlsx?|ods)$", marker):
        return "table"
    return "file"


def _read_canvas(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(500, "project canvas is unreadable") from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("document"), dict):
        raise HTTPException(500, "project canvas is invalid")
    return payload


def _presence_now() -> float:
    return time.monotonic()


def _presence_color_index(identity: str) -> int:
    """Slot on the UI's categorical ramp (``--cat-1``..``--cat-6``, sent 0-based); never a hex."""
    return int(hashlib.sha256(identity.encode("utf-8")).hexdigest()[:8], 16) % 6


def _active_presence(project_id: str, *, now: float) -> list[dict[str, Any]]:
    project = _CANVAS_PRESENCE.get(project_id, {})
    expired = [
        key
        for key, item in project.items()
        if now - float(item.get("seen_at_monotonic") or 0) > _CANVAS_PRESENCE_TTL_SECONDS
    ]
    for key in expired:
        project.pop(key, None)
    if not project:
        _CANVAS_PRESENCE.pop(project_id, None)
        return []
    return [
        {key: value for key, value in item.items() if key != "seen_at_monotonic"}
        for item in sorted(project.values(), key=lambda value: str(value.get("id")))
    ]


def _workflow_payload(path: Path) -> dict[str, Any] | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict) or not isinstance(payload.get("workflow"), dict):
        return None
    return payload


def create_design_studio_router(
    *,
    skill_registry: Any = None,
    project_store: Any = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
    plugin_node_state_store: StateStore | None = None,
) -> APIRouter:
    node_state_store = plugin_node_state_store

    def _node_state_store() -> StateStore:
        nonlocal node_state_store
        if node_state_store is None:
            node_state_store = _default_plugin_node_state_store()
        return node_state_store

    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        request.state.design_principal = principal

    def _scoped_project_store(request: Request) -> Any:
        if project_store is None:
            return None
        principal = getattr(request.state, "design_principal", None)
        if principal is None:
            return project_store
        from runtime.safety.auth.scope import scope_from_principal

        allow_cross_tenant = bool(principal.roles.intersection({"admin", "operator"}))
        with_scope = getattr(project_store, "with_scope", None)
        return (
            with_scope(
                scope_from_principal(
                    principal,
                    allow_cross_tenant=allow_cross_tenant,
                )
            )
            if callable(with_scope)
            else project_store
        )

    def _require_project(request: Request, project_id: str) -> None:
        scoped = _scoped_project_store(request)
        if scoped is None:
            return
        getter = getattr(scoped, "get_project", None)
        if not callable(getter) or getter(project_id) is None:
            raise HTTPException(404, "project not found")

    def _require_operator_dep(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin", "operator"),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    router = APIRouter(
        prefix="/api/design",
        tags=["design-studio"],
        dependencies=[Depends(_auth_dep)],
    )

    # Registration order is FastAPI's path-matching priority — keep it.
    # ``resolve_capabilities`` awaits ``comfyui_status``, which registers
    # further down; the lambda resolves it at request time as before.
    _register_canvas_routes(router, skill_registry, _require_project, lambda: comfyui_status())
    _register_plugin_node_routes(router, _require_project, _node_state_store)
    _register_asset_library_routes(router)
    _register_asset_pack_routes(router)
    _register_project_asset_routes(router, _require_project, _scoped_project_store)
    comfyui_status = _register_comfyui_manager_routes(router, _require_operator_dep)
    _register_comfyui_model_routes(router, _require_operator_dep)
    _register_workflow_routes(router, _require_operator_dep)
    _register_queue_routes(router, _require_operator_dep)

    return router


def _register_canvas_routes(
    router: APIRouter,
    skill_registry: Any,
    _require_project: Callable[[Request, str], None],
    comfyui_status: Callable[[], Awaitable[dict[str, Any]]],
) -> None:
    """Capability resolution, the shared project canvas, and live presence."""

    @router.post("/capabilities/resolve")
    async def resolve_capabilities(
        body: DesignCapabilityRequest, request: Request
    ) -> dict[str, Any]:
        from runtime.core.cerebrum.design_capabilities import resolve_design_plan
        from runtime.memory.journal.journal_context import journal_context

        principal = request.state.design_principal
        with journal_context(tenant_id=getattr(principal, "tenant_id", None)):
            plan = resolve_design_plan(
                body.goal,
                context={"agent_mode": "uxui", "design_capabilities": body.preferences},
                registry=skill_registry,
            )
            plugins: dict[str, dict[str, Any]] = {}
            for name in skill_registry.all_names() if skill_registry is not None else []:
                skill = skill_registry.get(name)
                source = str(getattr(skill, "trusted_source", ""))
                if not source.startswith("plugin://"):
                    continue
                if not set(getattr(skill, "affinity", [])).intersection(
                    {"design", "image", "video", "audio"}
                ):
                    continue
                plugin_id = source.removeprefix("plugin://").split("/", 1)[0]
                item = plugins.setdefault(plugin_id, {"id": plugin_id, "available": False})
                item["available"] = item["available"] or skill_registry.is_enabled(name)
            plan["available_plugins"] = list(plugins.values())
            from runtime.execution.suckers.media_gateway import model_catalog

            plan["media_models"] = model_catalog()
        plan["connection_checked"] = False
        if body.check_connection and "comfyui_bridge" in plan["plugins"] and plan["ready"]:
            status = await comfyui_status()
            plan["connection_checked"] = True
            if not status.get("online"):
                plan["blockers"].append("ComfyUI 未连接，请在设计工作流设置中启动或配置本机服务")
                plan["ready"] = False
        return plan

    @router.get("/projects/{project_id}/canvas")
    def get_project_canvas(request: Request, project_id: str) -> dict[str, Any]:
        _require_project(request, project_id)
        path = _canvas_path(project_id)
        with _CANVAS_LOCK:
            payload = _read_canvas(path)
        if payload is None:
            return {
                "project_id": project_id,
                "revision": 0,
                "document": None,
                "updated_at": None,
            }
        return {"project_id": project_id, **payload}

    @router.put("/projects/{project_id}/canvas")
    def save_project_canvas(
        request: Request,
        project_id: str,
        body: CanvasSave,
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        encoded_document = json.dumps(body.document, ensure_ascii=False).encode("utf-8")
        if len(encoded_document) > _MAX_CANVAS_BYTES:
            raise HTTPException(413, "project canvas is too large")
        path = _canvas_path(project_id)
        with _CANVAS_LOCK:
            current = _read_canvas(path)
            current_revision = int(current.get("revision") or 0) if isinstance(current, dict) else 0
            if body.expected_revision != current_revision:
                raise HTTPException(
                    409,
                    {
                        "code": "CANVAS_REVISION_CONFLICT",
                        "revision": current_revision,
                    },
                )
            payload = {
                "revision": current_revision + 1,
                "document": body.document,
                "updated_at": datetime.now(UTC).isoformat(),
            }
            temporary = path.with_suffix(".json.tmp")
            temporary.write_text(
                json.dumps(payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            temporary.replace(path)
        return {"project_id": project_id, **payload}

    @router.get("/projects/{project_id}/presence")
    def get_project_presence(request: Request, project_id: str) -> dict[str, Any]:
        _require_project(request, project_id)
        _canvas_path(project_id)
        with _CANVAS_PRESENCE_LOCK:
            items = _active_presence(project_id, now=_presence_now())
        return {"project_id": project_id, "items": items, "ttl_seconds": 8}

    @router.post("/projects/{project_id}/presence")
    def heartbeat_project_presence(
        request: Request,
        project_id: str,
        body: CanvasPresenceHeartbeat,
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        _canvas_path(project_id)
        principal = getattr(request.state, "design_principal", None)
        actor_id = str(getattr(principal, "actor_id", "") or f"local:{body.client_id}")
        identity = f"{actor_id}:{body.client_id}"
        participant_id = hashlib.sha256(identity.encode("utf-8")).hexdigest()[:16]
        display_name = re.sub(r"[\x00-\x1f\x7f]+", " ", body.display_name).strip()
        now = _presence_now()
        with _CANVAS_PRESENCE_LOCK:
            active = _active_presence(project_id, now=now)
            project = _CANVAS_PRESENCE.setdefault(project_id, {})
            if identity not in project and len(active) >= 64:
                raise HTTPException(429, "project presence is full")
            project[identity] = {
                "id": participant_id,
                "client_id": body.client_id,
                "display_name": display_name or "协作者",
                "x": body.x,
                "y": body.y,
                "section": body.section,
                "color_index": _presence_color_index(identity),
                "updated_at": datetime.now(UTC).isoformat(),
                "seen_at_monotonic": now,
            }
            items = _active_presence(project_id, now=now)
        return {
            "project_id": project_id,
            "self_id": participant_id,
            "items": items,
            "ttl_seconds": 8,
        }

    @router.delete("/projects/{project_id}/presence/{client_id}")
    def leave_project_presence(
        request: Request,
        project_id: str,
        client_id: str,
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        _canvas_path(project_id)
        if not re.fullmatch(r"[a-zA-Z0-9._:-]{8,128}", client_id):
            raise HTTPException(422, "invalid presence client id")
        principal = getattr(request.state, "design_principal", None)
        actor_id = str(getattr(principal, "actor_id", "") or f"local:{client_id}")
        identity = f"{actor_id}:{client_id}"
        with _CANVAS_PRESENCE_LOCK:
            project = _CANVAS_PRESENCE.get(project_id, {})
            removed = project.pop(identity, None) is not None
            if not project:
                _CANVAS_PRESENCE.pop(project_id, None)
        return {"project_id": project_id, "left": removed}


def _register_plugin_node_routes(
    router: APIRouter,
    _require_project: Callable[[Request, str], None],
    _node_state_store: Callable[[], StateStore],
) -> None:
    """Per-project, per-node plugin state with revisions and quotas."""

    @router.get("/projects/{project_id}/plugin-nodes/{node_id}/state")
    def get_plugin_node_state(
        request: Request,
        project_id: str,
        node_id: str,
        plugin_id: str = Query(min_length=1, max_length=160),
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        namespace = _plugin_node_namespace(project_id, plugin_id, node_id)
        store = _node_state_store()
        with _PLUGIN_NODE_STATE_LOCK:
            keys = store.backend.list_keys(namespace)
            items: dict[str, Any] = {}
            revisions: dict[str, int] = {}
            for key in keys:
                entry = store.get_entry(key, namespace)
                if entry is None:
                    continue
                items[key] = entry.value
                revisions[key] = entry.version
        return {
            "project_id": project_id,
            "plugin_id": plugin_id,
            "node_id": node_id,
            "items": items,
            "revisions": revisions,
            "quota": {
                "max_keys": _MAX_PLUGIN_NODE_KEYS,
                "max_value_bytes": _MAX_PLUGIN_NODE_VALUE_BYTES,
                "max_total_bytes": _MAX_PLUGIN_NODE_BYTES,
            },
        }

    @router.put("/projects/{project_id}/plugin-nodes/{node_id}/state/{key}")
    def put_plugin_node_state(
        request: Request,
        project_id: str,
        node_id: str,
        key: str,
        body: PluginNodeStatePut,
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        namespace = _plugin_node_namespace(project_id, body.plugin_id, node_id)
        safe_key = _plugin_node_key(key)
        store = _node_state_store()
        encoded = json.dumps(body.value, ensure_ascii=False, default=str).encode("utf-8")
        if len(encoded) > _MAX_PLUGIN_NODE_VALUE_BYTES:
            raise HTTPException(413, "plugin node value is too large")
        with _PLUGIN_NODE_STATE_LOCK:
            keys = store.backend.list_keys(namespace)
            current = store.get_entry(safe_key, namespace)
            current_revision = current.version if current is not None else 0
            if body.expected_revision != current_revision:
                raise HTTPException(
                    409,
                    {
                        "code": "PLUGIN_NODE_STATE_REVISION_CONFLICT",
                        "revision": current_revision,
                    },
                )
            if current is None and len(keys) >= _MAX_PLUGIN_NODE_KEYS:
                raise HTTPException(413, "plugin node key quota exceeded")
            total_bytes = len(encoded)
            for existing_key in keys:
                if existing_key == safe_key:
                    continue
                value = store.get(existing_key, namespace)
                total_bytes += len(
                    json.dumps(value, ensure_ascii=False, default=str).encode("utf-8")
                )
            if total_bytes > _MAX_PLUGIN_NODE_BYTES:
                raise HTTPException(413, "plugin node state quota exceeded")
            entry = store.set(
                safe_key,
                body.value,
                namespace,
                metadata={
                    "project_id": project_id,
                    "plugin_id": body.plugin_id,
                    "node_id": node_id,
                },
            )
        return {
            "project_id": project_id,
            "plugin_id": body.plugin_id,
            "node_id": node_id,
            "key": safe_key,
            "value": entry.value,
            "revision": entry.version,
        }

    @router.delete("/projects/{project_id}/plugin-nodes/{node_id}/state/{key}")
    def delete_plugin_node_state(
        request: Request,
        project_id: str,
        node_id: str,
        key: str,
        plugin_id: str = Query(min_length=1, max_length=160),
        expected_revision: int = Query(ge=1),
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        namespace = _plugin_node_namespace(project_id, plugin_id, node_id)
        safe_key = _plugin_node_key(key)
        store = _node_state_store()
        with _PLUGIN_NODE_STATE_LOCK:
            current = store.get_entry(safe_key, namespace)
            current_revision = current.version if current is not None else 0
            if expected_revision != current_revision:
                raise HTTPException(
                    409,
                    {
                        "code": "PLUGIN_NODE_STATE_REVISION_CONFLICT",
                        "revision": current_revision,
                    },
                )
            deleted = store.delete(safe_key, namespace)
        return {"deleted": deleted, "key": safe_key, "revision": current_revision}


def _register_asset_library_routes(router: APIRouter) -> None:
    """Creative-skill file preview and the persona asset library list / upload."""

    @router.get("/skills/{skill_id}/files")
    def preview_creative_skill_files(skill_id: str) -> dict[str, Any]:
        root = _creative_skill_dir(skill_id)
        items: list[dict[str, str]] = []
        total_bytes = 0
        for path in sorted(
            root.rglob("*"),
            key=lambda p: (
                p.relative_to(root).as_posix() != "SKILL.md",
                p.relative_to(root).as_posix(),
            ),
        ):
            if (
                not path.is_file()
                or path.is_symlink()
                or path.suffix.lower() not in _SKILL_PREVIEW_SUFFIXES
            ):
                continue
            relative = path.relative_to(root)
            if any(part.startswith(".") for part in relative.parts):
                continue
            size = path.stat().st_size
            if size > 512 * 1024 or total_bytes + size > 2 * 1024 * 1024:
                continue
            try:
                content = path.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue
            items.append({"path": relative.as_posix(), "content": content})
            total_bytes += size
            if len(items) >= 80:
                break
        return {"skill_id": skill_id, "items": items, "total": len(items)}

    @router.get("/assets")
    def list_design_assets(
        request: Request,
        persona_id: str | None = Query(default=None, max_length=128),
    ) -> dict[str, Any]:
        items: list[dict[str, Any]] = []
        for directory in _asset_owner_dir(request, persona_id).iterdir():
            if not directory.is_dir() or directory.is_symlink():
                continue
            metadata = _asset_metadata(directory / "metadata.json")
            if metadata is not None:
                items.append(metadata)
        items.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        return {"items": items, "total": len(items)}

    @router.post("/assets")
    async def create_design_asset(
        request: Request,
        file: UploadFile = File(...),  # noqa: B008
        name: str = Form(..., min_length=1, max_length=120),  # noqa: B008
        category: str = Form("自定义", max_length=20),  # noqa: B008
        description: str = Form("", max_length=1200),  # noqa: B008
        tags: str = Form("", max_length=600),  # noqa: B008
        persona_id: str | None = Form(default=None, max_length=128),  # noqa: B008
    ) -> dict[str, Any]:
        if category not in _ASSET_CATEGORIES:
            raise HTTPException(422, "invalid asset category")
        original = Path(file.filename or "asset").name
        safe_name = _SAFE_NAME.sub("-", original).strip(".-")[:180] or "asset"
        chunks: list[bytes] = []
        size = 0
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > _MAX_PROJECT_ASSET_BYTES:
                raise HTTPException(413, "asset is too large")
            chunks.append(chunk)
        asset_id = f"asset-{uuid4().hex[:16]}"
        directory = _asset_owner_dir(request, persona_id) / asset_id
        directory.mkdir(parents=True, exist_ok=False)
        target = directory / safe_name
        try:
            await asyncio.to_thread(target.write_bytes, b"".join(chunks))
            normalized_tags = list(
                dict.fromkeys(tag.strip()[:32] for tag in re.split(r"[,，]", tags) if tag.strip())
            )[:12]
            asset = {
                "id": asset_id,
                "name": name.strip(),
                "category": category,
                "description": description.strip(),
                "tags": normalized_tags,
                "kind": _asset_kind(safe_name, file.content_type),
                "filename": original[:240] or safe_name,
                "size": size,
                "created_at": datetime.now(UTC).isoformat(),
                "url": (
                    f"/api/design/assets/{asset_id}/content"
                    + (f"?persona_id={quote(persona_id)}" if persona_id else "")
                ),
            }
            await asyncio.to_thread(
                _write_asset_metadata,
                directory / "metadata.json",
                asset,
            )
        except Exception:
            for child in directory.iterdir():
                child.unlink(missing_ok=True)
            directory.rmdir()
            raise
        return {"ok": True, "item": asset}


def _register_asset_pack_routes(router: APIRouter) -> None:
    """Zip asset-pack import and persona asset content download."""

    @router.post("/assets/import-pack")
    async def import_design_asset_pack(
        request: Request,
        file: UploadFile = File(...),  # noqa: B008
        persona_id: str | None = Form(default=None, max_length=128),  # noqa: B008
    ) -> dict[str, Any]:
        chunks: list[bytes] = []
        archive_size = 0
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            archive_size += len(chunk)
            if archive_size > _MAX_PROJECT_ASSET_BYTES * 2:
                raise HTTPException(413, "asset pack is too large")
            chunks.append(chunk)
        owner = _asset_owner_dir(request, persona_id)
        created = await asyncio.to_thread(
            extract_design_asset_pack_sync,
            b"".join(chunks),
            owner_dir=owner,
            source_pack_name=Path(file.filename or "asset-pack.zip").name,
            persona_id=persona_id,
            max_asset_bytes=_MAX_PROJECT_ASSET_BYTES,
            asset_categories=_ASSET_CATEGORIES,
            safe_name_re=_SAFE_NAME,
            asset_kind_fn=_asset_kind,
            write_metadata_fn=_write_asset_metadata,
        )
        return {"ok": True, "items": created, "total": len(created)}

    @router.get("/assets/{asset_id}/content")
    def read_design_asset(
        request: Request,
        asset_id: str,
        persona_id: str | None = Query(default=None, max_length=128),
    ) -> FileResponse:
        if not _SAFE_PROJECT_ID.fullmatch(asset_id):
            raise HTTPException(404, "asset not found")
        directory = _asset_owner_dir(request, persona_id) / asset_id
        if not directory.is_dir() or directory.is_symlink():
            raise HTTPException(404, "asset not found")
        metadata = _asset_metadata(directory / "metadata.json")
        if metadata is None:
            raise HTTPException(404, "asset not found")
        safe_name = _SAFE_NAME.sub("-", str(metadata.get("filename") or "asset")).strip(".-")[:180]
        target = directory / safe_name
        if not target.is_file() or target.is_symlink():
            raise HTTPException(404, "asset not found")
        # User-uploaded asset (may be SVG/HTML) served from the API origin.
        return untrusted_file_response(target)


def _register_project_asset_routes(
    router: APIRouter,
    _require_project: Callable[[Request, str], None],
    _scoped_project_store: Callable[[Request], Any],
) -> None:
    """Project asset upload (published as project artifacts) and download."""

    @router.post("/projects/{project_id}/assets")
    async def upload_project_assets(
        request: Request,
        project_id: str,
        files: list[UploadFile] = File(...),  # noqa: B008
    ) -> dict[str, Any]:
        _require_project(request, project_id)
        scoped = _scoped_project_store(request)
        if scoped is None or not callable(getattr(scoped, "append_event", None)):
            raise HTTPException(503, "project asset store is unavailable")
        if not files or len(files) > 12:
            raise HTTPException(413, "asset count must be 1-12")
        created: list[dict[str, Any]] = []
        for upload in files:
            original = Path(upload.filename or "asset").name
            safe_name = _SAFE_NAME.sub("-", original).strip(".-")[:180] or "asset"
            chunks: list[bytes] = []
            size = 0
            while True:
                chunk = await upload.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > _MAX_PROJECT_ASSET_BYTES:
                    raise HTTPException(413, f"asset is too large: {safe_name}")
                chunks.append(chunk)
            artifact_id = f"asset-{uuid4().hex[:16]}"
            target_dir = _project_asset_dir(project_id) / artifact_id
            target_dir.mkdir(parents=True, exist_ok=False)
            target = target_dir / safe_name
            await asyncio.to_thread(target.write_bytes, b"".join(chunks))
            kind = _asset_kind(safe_name, upload.content_type)
            artifact = {
                "id": artifact_id,
                "name": original[:240] or safe_name,
                "kind": kind,
                "path": f"design-assets/{project_id}/{artifact_id}/{safe_name}",
                "url": (f"/api/design/projects/{project_id}/assets/{artifact_id}/{safe_name}"),
                "summary": f"本地上传 · {size} bytes",
            }
            try:
                scoped.append_event(
                    project_id,
                    kind="project.artifact_published",
                    payload={"actor": "design", "artifact": artifact},
                )
            except (PermissionError, ValueError) as exc:
                raise HTTPException(404, "project not found") from exc
            created.append(artifact)
        return {"ok": True, "items": created, "total": len(created)}

    @router.get("/projects/{project_id}/assets/{artifact_id}/{filename}")
    def read_project_asset(
        request: Request,
        project_id: str,
        artifact_id: str,
        filename: str,
    ) -> FileResponse:
        _require_project(request, project_id)
        if not _SAFE_PROJECT_ID.fullmatch(artifact_id) or Path(filename).name != filename:
            raise HTTPException(404, "asset not found")
        target = _project_asset_dir(project_id) / artifact_id / filename
        if not target.is_file() or target.is_symlink():
            raise HTTPException(404, "asset not found")
        return untrusted_file_response(target)


__all__ = ["create_design_studio_router"]
