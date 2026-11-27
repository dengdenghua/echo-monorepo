"""ComfyUI manager, model, workflow, and prompt-queue routes for Design Studio."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request

from runtime.platform.plugins.bundled.comfyui_bridge.workflow_diagnostics import (
    diagnose_workflow,
)
from runtime.sensing.gateway._design_studio_models import (
    _CURATED_COMFY_NODES,
    ComfyCustomNodeAction,
    ComfyCustomNodeRollback,
    ComfyModelAction,
    ComfyModelDownload,
    ComfyModelRestore,
    QueueRequest,
    WorkflowImport,
    WorkflowSave,
)
from runtime.sensing.gateway._design_studio_security import (
    validate_comfyui_prompt_id,
)


def _require_stopped_comfyui() -> None:
    from runtime.sensing.gateway import design_studio_router as _ds

    if _ds.comfyui_process_status().get("running"):
        raise HTTPException(409, "stop managed ComfyUI before changing custom nodes")


def _register_comfyui_manager_routes(
    router: APIRouter,
    require_operator: Callable[[Request], None],
) -> Callable[[], Awaitable[dict[str, Any]]]:
    """ComfyUI status, managed install / update, and custom-node lifecycle.

    Returns the ``comfyui_status`` endpoint that capability resolution awaits.
    """
    from runtime.sensing.gateway import design_studio_router as _ds

    @router.get("/comfyui/status")
    async def comfyui_status() -> dict[str, Any]:
        try:
            base_url = _ds._comfyui_url()
        except RuntimeError as exc:
            return {"online": False, "state": "invalid_config", "detail": str(exc)}
        try:
            async with _ds.httpx.AsyncClient(timeout=1.8) as client:
                response = await client.get(f"{base_url}/system_stats")
                response.raise_for_status()
                payload = response.json()
            return {
                "online": True,
                "state": "online",
                "base_url": base_url,
                "system": payload,
                "process": _ds.comfyui_process_status(),
            }
        except (httpx.HTTPError, ValueError) as exc:
            return {
                "online": False,
                "state": "offline",
                "base_url": base_url,
                "detail": str(exc),
                "process": _ds.comfyui_process_status(),
            }

    @router.get("/comfyui/dependencies")
    def comfyui_dependencies() -> dict[str, Any]:
        return _ds._comfyui_dependencies()

    @router.get("/comfyui/manager")
    def comfyui_manager_state() -> dict[str, Any]:
        return _ds.manager_status()

    @router.post("/comfyui/install", dependencies=[Depends(require_operator)])
    def comfyui_install() -> dict[str, Any]:
        status = _ds.manager_status()
        if status.get("installed"):
            return {"ok": True, "state": "already_installed", "manager": status}
        state = _ds.start_manager_job("install")
        return {
            "ok": state in {"started", "already_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.post("/comfyui/update", dependencies=[Depends(require_operator)])
    def comfyui_update() -> dict[str, Any]:
        process = _ds.comfyui_process_status()
        if process.get("running"):
            raise HTTPException(409, "stop managed ComfyUI before updating")
        state = _ds.start_manager_job("update")
        return {
            "ok": state in {"started", "already_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.post("/comfyui/manager/cancel", dependencies=[Depends(require_operator)])
    def comfyui_manager_cancel() -> dict[str, Any]:
        state = _ds.cancel_manager_job()
        return {
            "ok": state in {"cancelled", "not_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.get("/comfyui/custom-nodes/registry")
    async def comfyui_custom_node_registry(
        query: str = Query(default="", max_length=120),
    ) -> dict[str, Any]:
        needle = query.strip().lower()
        ids = [needle] if re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,119}", needle) else []
        if not ids:
            ids = list(_CURATED_COMFY_NODES)
        async with _ds.httpx.AsyncClient(timeout=6) as client:
            responses = await asyncio.gather(
                *(client.get(f"{_ds._COMFY_REGISTRY_URL}/nodes/{node_id}") for node_id in ids),
                return_exceptions=True,
            )
        items: list[dict[str, Any]] = []
        for response in responses:
            if isinstance(response, BaseException) or response.status_code != 200:
                continue
            try:
                raw = response.json()
            except ValueError:
                continue
            if not isinstance(raw, dict):
                continue
            latest_version = raw.get("latest_version")
            latest: dict[str, Any] = latest_version if isinstance(latest_version, dict) else {}
            publisher_value = raw.get("publisher")
            publisher: dict[str, Any] = publisher_value if isinstance(publisher_value, dict) else {}
            searchable = (
                f"{raw.get('id', '')} {raw.get('name', '')} {raw.get('description', '')}".lower()
            )
            if needle and ids != [needle] and needle not in searchable:
                continue
            items.append(
                {
                    "id": str(raw.get("id") or ""),
                    "name": str(raw.get("name") or raw.get("id") or ""),
                    "description": str(raw.get("description") or ""),
                    "publisher": str(publisher.get("name") or publisher.get("id") or ""),
                    "repository": str(raw.get("repository") or ""),
                    "downloads": int(raw.get("downloads") or 0),
                    "stars": int(raw.get("github_stars") or 0),
                    "version": str(latest.get("version") or ""),
                    "dependencies": list(latest.get("dependencies") or [])[:100],
                    "deprecated": bool(latest.get("deprecated")),
                }
            )
        installed = set(_ds._comfyui_dependencies().get("custom_nodes") or [])
        for item in items:
            item["installed"] = item["id"] in installed
            item["backups"] = _ds.list_node_backups(item["id"])
        return {"items": items, "query": needle, "source": "Comfy Registry"}

    @router.post("/comfyui/custom-nodes/install", dependencies=[Depends(require_operator)])
    def comfyui_custom_node_install(body: ComfyCustomNodeAction) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.start_manager_job("node_install", body.node_id)
        return {
            "ok": state in {"started", "already_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.post("/comfyui/custom-nodes/update", dependencies=[Depends(require_operator)])
    def comfyui_custom_node_update(body: ComfyCustomNodeAction) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.start_manager_job("node_update", body.node_id)
        return {
            "ok": state in {"started", "already_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.delete("/comfyui/custom-nodes/{node_id}", dependencies=[Depends(require_operator)])
    def comfyui_custom_node_uninstall(node_id: str) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.uninstall_managed_node(node_id)
        return {
            "ok": state == "uninstalled",
            "state": state,
            "backups": _ds.list_node_backups(node_id),
        }

    @router.post(
        "/comfyui/custom-nodes/{node_id}/rollback", dependencies=[Depends(require_operator)]
    )
    def comfyui_custom_node_rollback(
        node_id: str,
        body: ComfyCustomNodeRollback,
    ) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.rollback_managed_node(node_id, body.backup_id)
        return {
            "ok": state == "restored",
            "state": state,
            "backups": _ds.list_node_backups(node_id),
        }

    return comfyui_status


def _register_comfyui_model_routes(
    router: APIRouter,
    require_operator: Callable[[Request], None],
) -> None:
    """Managed model files, process start / stop, and the local node catalog."""
    from runtime.sensing.gateway import design_studio_router as _ds

    @router.get("/comfyui/models")
    def comfyui_models() -> dict[str, Any]:
        return {
            "items": _ds.list_managed_models(),
            "backups": _ds.list_model_backups(),
            "groups": [
                "checkpoints",
                "diffusion_models",
                "loras",
                "vae",
                "controlnet",
                "text_encoders",
                "clip_vision",
                "upscale_models",
            ],
        }

    @router.post("/comfyui/models/download", dependencies=[Depends(require_operator)])
    def comfyui_model_download(body: ComfyModelDownload) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.start_manager_job(
            "model_download",
            model_url=body.url,
            model_group=body.group,
        )
        return {
            "ok": state in {"started", "already_running"},
            "state": state,
            "manager": _ds.manager_status(),
        }

    @router.post("/comfyui/models/remove", dependencies=[Depends(require_operator)])
    def comfyui_model_remove(body: ComfyModelAction) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.remove_managed_model(body.group, body.name)
        return {
            "ok": state == "removed",
            "state": state,
            "backups": _ds.list_model_backups(),
        }

    @router.post("/comfyui/models/restore", dependencies=[Depends(require_operator)])
    def comfyui_model_restore(body: ComfyModelRestore) -> dict[str, Any]:
        _require_stopped_comfyui()
        state = _ds.restore_managed_model(body.backup_id)
        return {
            "ok": state == "restored",
            "state": state,
            "items": _ds.list_managed_models(),
        }

    @router.post("/comfyui/start", dependencies=[Depends(require_operator)])
    async def comfyui_start() -> dict[str, Any]:
        try:
            base_url = _ds._comfyui_url()
            async with _ds.httpx.AsyncClient(timeout=0.7) as client:
                response = await client.get(f"{base_url}/system_stats")
            if response.status_code < 500:
                return {
                    "ok": True,
                    "state": "already_running",
                    "process": _ds.comfyui_process_status(),
                }
        except (RuntimeError, httpx.HTTPError):  # expected: start the unavailable service below
            pass
        state = await asyncio.to_thread(_ds.start_comfyui)
        return {
            "ok": state in {"started", "already_started"},
            "state": state,
            "process": _ds.comfyui_process_status(),
        }

    @router.post("/comfyui/stop", dependencies=[Depends(require_operator)])
    def comfyui_stop() -> dict[str, Any]:
        state = _ds.stop_comfyui()
        return {
            "ok": state in {"stopped", "already_stopped"},
            "state": state,
            "process": _ds.comfyui_process_status(),
        }

    @router.get("/comfyui/object-info")
    async def comfyui_object_info() -> dict[str, Any]:
        """Return a compact, UI-safe view of locally installed ComfyUI nodes."""
        try:
            base_url = _ds._comfyui_url()
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        try:
            async with _ds.httpx.AsyncClient(timeout=4) as client:
                response = await client.get(f"{base_url}/object_info")
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, "local ComfyUI node catalog is unavailable") from exc
        if not isinstance(payload, dict):
            raise HTTPException(502, "local ComfyUI returned an invalid node catalog")
        nodes: list[dict[str, Any]] = []
        for class_type, raw in list(payload.items())[:2000]:
            if not isinstance(class_type, str) or not isinstance(raw, dict):
                continue
            inputs: list[dict[str, Any]] = []
            raw_input_groups = raw.get("input")
            input_groups = raw_input_groups if isinstance(raw_input_groups, dict) else {}
            for group in ("required", "optional"):
                definitions = input_groups.get(group)
                if not isinstance(definitions, dict):
                    continue
                for input_name, spec in list(definitions.items())[:100]:
                    if not isinstance(input_name, str):
                        continue
                    input_type: Any = spec
                    options: dict[str, Any] = {}
                    if isinstance(spec, list) and spec:
                        input_type = spec[0]
                        if len(spec) > 1 and isinstance(spec[1], dict):
                            options = spec[1]
                    inputs.append(
                        {
                            "name": input_name,
                            "type": input_type,
                            "optional": group == "optional",
                            "default": options.get("default"),
                        }
                    )
            nodes.append(
                {
                    "class_type": class_type,
                    "title": raw.get("display_name") or raw.get("name") or class_type,
                    "category": raw.get("category") or "其他",
                    "inputs": inputs,
                }
            )
        nodes.sort(key=lambda item: (str(item["category"]), str(item["title"])))
        return {"online": True, "items": nodes, "total": len(nodes)}


def _register_workflow_routes(
    router: APIRouter,
    require_operator: Callable[[Request], None],
) -> None:
    """Bundled and user ComfyUI workflows: list, read, diagnose, import, save."""
    from runtime.sensing.gateway import design_studio_router as _ds

    @router.get("/comfyui/workflows")
    def list_workflows() -> dict[str, Any]:
        indexed: dict[str, dict[str, Any]] = {}
        for source, directory in (
            ("bundled", _ds._bundled_workflow_dir()),
            ("user", _ds._workflow_dir()),
        ):
            for path in sorted(directory.glob("*.json")):
                payload = _ds._workflow_payload(path)
                if payload is None:
                    continue
                indexed[path.stem] = {
                    "id": path.stem,
                    "name": payload.get("name", path.stem),
                    "description": payload.get("description", ""),
                    "tags": payload.get("tags", []),
                    "source": source,
                    "revision": int(payload.get("revision") or 0),
                }
        items = list(indexed.values())
        return {"items": items, "total": len(items)}

    @router.get("/comfyui/workflows/{workflow_id}")
    def get_workflow(workflow_id: str) -> dict[str, Any]:
        safe_id = _ds._SAFE_NAME.sub("-", workflow_id.strip()).strip("-.")[:80]
        if not safe_id or safe_id != workflow_id:
            raise HTTPException(404, "workflow not found")
        for source, directory in (
            ("user", _ds._workflow_dir()),
            ("bundled", _ds._bundled_workflow_dir()),
        ):
            path = directory / f"{safe_id}.json"
            payload = _ds._workflow_payload(path)
            if payload is not None:
                return {"id": safe_id, "source": source, **payload}
        raise HTTPException(404, "workflow not found")

    @router.get("/comfyui/workflows/{workflow_id}/diagnostics")
    async def diagnose_comfyui_workflow(workflow_id: str) -> dict[str, Any]:
        safe_id = _ds._SAFE_NAME.sub("-", workflow_id.strip()).strip("-.")[:80]
        if not safe_id or safe_id != workflow_id:
            raise HTTPException(404, "workflow not found")
        source = ""
        payload: dict[str, Any] | None = None
        for candidate_source, directory in (
            ("user", _ds._workflow_dir()),
            ("bundled", _ds._bundled_workflow_dir()),
        ):
            payload = _ds._workflow_payload(directory / f"{safe_id}.json")
            if payload is not None:
                source = candidate_source
                break
        if payload is None:
            raise HTTPException(404, "workflow not found")
        object_info: dict[str, Any] | None = None
        catalog_error: str | None = None
        try:
            base_url = _ds._comfyui_url()
            async with _ds.httpx.AsyncClient(timeout=4) as client:
                response = await client.get(f"{base_url}/object_info")
                response.raise_for_status()
                candidate = response.json()
            if isinstance(candidate, dict):
                object_info = candidate
            else:
                catalog_error = "local ComfyUI returned an invalid node catalog"
        except (RuntimeError, httpx.HTTPError, ValueError) as exc:
            catalog_error = str(exc)
        result = diagnose_workflow(
            payload["workflow"],
            object_info=object_info,
            comfy_home=_ds._comfyui_home(),
        )
        return {
            "workflowId": safe_id,
            "source": source,
            "nodeCatalogError": catalog_error,
            **result,
        }

    @router.post("/comfyui/workflows/import", dependencies=[Depends(require_operator)])
    def import_workflow(body: WorkflowImport) -> dict[str, Any]:
        slug = _ds._SAFE_NAME.sub("-", body.name.strip()).strip("-.")[:80]
        if not slug:
            raise HTTPException(400, "workflow name has no usable characters")
        target = _ds._workflow_dir() / f"{slug}.json"
        temporary = target.with_suffix(".json.tmp")
        temporary.write_text(
            json.dumps(
                {
                    "name": body.name.strip(),
                    "workflow": body.workflow,
                    "ui": body.ui,
                    "revision": 1,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        temporary.replace(target)
        return {"ok": True, "id": slug, "name": body.name.strip(), "revision": 1}

    @router.put("/comfyui/workflows/{workflow_id}", dependencies=[Depends(require_operator)])
    def save_workflow(workflow_id: str, body: WorkflowSave) -> dict[str, Any]:
        safe_id = _ds._SAFE_NAME.sub("-", workflow_id.strip()).strip("-.")[:80]
        if not safe_id or safe_id != workflow_id:
            raise HTTPException(404, "workflow not found")
        target = _ds._workflow_dir() / f"{safe_id}.json"
        current = _ds._workflow_payload(target)
        current_revision = int(current.get("revision") or 0) if isinstance(current, dict) else 0
        if body.expected_revision != current_revision:
            raise HTTPException(
                409,
                {
                    "code": "WORKFLOW_REVISION_CONFLICT",
                    "revision": current_revision,
                },
            )
        payload = {
            "name": body.name.strip(),
            "workflow": body.workflow,
            "ui": body.ui,
            "revision": current_revision + 1,
        }
        temporary = target.with_suffix(".json.tmp")
        temporary.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temporary.replace(target)
        return {"ok": True, "id": safe_id, **payload}


def _register_queue_routes(
    router: APIRouter,
    require_operator: Callable[[Request], None],
) -> None:
    """Queue a prompt on local ComfyUI and read its history and outputs."""
    from runtime.sensing.gateway import design_studio_router as _ds

    @router.post("/comfyui/queue", dependencies=[Depends(require_operator)])
    async def queue_workflow(body: QueueRequest) -> dict[str, Any]:
        try:
            base_url = _ds._comfyui_url()
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        prompt = body.prompt
        if prompt is None and body.workflow_id:
            safe_id = _ds._SAFE_NAME.sub("-", body.workflow_id.strip()).strip("-.")[:80]
            if not safe_id or safe_id != body.workflow_id:
                raise HTTPException(404, "workflow not found")
            for directory in (_ds._workflow_dir(), _ds._bundled_workflow_dir()):
                workflow_payload = _ds._workflow_payload(directory / f"{safe_id}.json")
                if workflow_payload is not None:
                    prompt = workflow_payload["workflow"]
                    break
        if not prompt:
            raise HTTPException(400, "prompt or workflow_id is required")
        payload: dict[str, Any] = {"prompt": prompt}
        if body.client_id:
            payload["client_id"] = body.client_id
        try:
            async with _ds.httpx.AsyncClient(timeout=15) as client:
                response = await client.post(f"{base_url}/prompt", json=payload)
                response.raise_for_status()
                return response.json()
        except httpx.HTTPError as exc:
            raise HTTPException(503, f"ComfyUI is unavailable: {exc}") from exc

    @router.get("/comfyui/history/{prompt_id}")
    async def comfyui_history(prompt_id: str) -> dict[str, Any]:
        prompt_id = validate_comfyui_prompt_id(prompt_id)
        try:
            base_url = _ds._comfyui_url()
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from exc
        try:
            async with _ds.httpx.AsyncClient(timeout=5) as client:
                response = await client.get(f"{base_url}/history/{prompt_id}")
                response.raise_for_status()
                history = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(503, f"ComfyUI is unavailable: {exc}") from exc
        record = history.get(prompt_id) if isinstance(history, dict) else None
        if not isinstance(record, dict):
            return {"ok": True, "state": "pending", "prompt_id": prompt_id, "outputs": []}
        outputs: list[dict[str, Any]] = []
        for node_id, node_output in (record.get("outputs") or {}).items():
            if not isinstance(node_output, dict):
                continue
            for media_type, values in node_output.items():
                if not isinstance(values, list):
                    continue
                for item in values:
                    if not isinstance(item, dict) or not item.get("filename"):
                        continue
                    query = httpx.QueryParams(
                        {
                            "filename": str(item["filename"]),
                            "subfolder": str(item.get("subfolder") or ""),
                            "type": str(item.get("type") or "output"),
                        }
                    )
                    outputs.append(
                        {
                            "node_id": str(node_id),
                            "kind": media_type,
                            **item,
                            "url": f"{base_url}/view?{query}",
                        }
                    )
        raw_status = record.get("status")
        status = raw_status if isinstance(raw_status, dict) else {}
        completed = bool(status.get("completed", outputs))
        return {
            "ok": True,
            "state": "completed" if completed else "running",
            "prompt_id": prompt_id,
            "outputs": outputs,
            "status": status,
        }
