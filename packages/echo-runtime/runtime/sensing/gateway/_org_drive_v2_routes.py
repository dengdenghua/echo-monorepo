"""Enterprise Cloud Drive v2 HTTP routes: search, preview, rename, versions, trash, shares."""

from __future__ import annotations

import difflib
import hashlib
import mimetypes
import re
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response

from runtime.sensing.gateway._org_drive_routes import (
    _authorize_space_access,
    _DriveRoutes,
    _is_drive_scope,
    _open_drive_backend,
    _save_content,
)
from runtime.sensing.server.mount_backend import BackendUnavailableError
from runtime.workspace.org_drive_features import (
    ShareError,
    extract_preview_and_text,
)
from runtime.workspace.org_drive_store import (
    OrgDriveStore,
    sanitize_drive_rel_path,
)

_GLOBAL_READ_ROLES = frozenset({"admin", "operator"})
_VALID_SEARCH_MODES = frozenset({"hybrid", "semantic", "lexical"})


def _safe_scope_id(raw: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", (raw or "").strip())


def _builtin_space_dir(dstore: OrgDriveStore, org_id: str, space: str, scope_id: str) -> Path:
    base = dstore.builtin_root(org_id)
    if space == "shared":
        return base / "shared"
    if space == "department":
        return base / "departments" / _safe_scope_id(scope_id)
    return base / "channels" / _safe_scope_id(scope_id)


def _channel_access_predicate(
    store: Any, access: Any, request: Request, org_id: str
) -> tuple[str | None, str, Callable[[str], bool]]:
    access.require_org_reader(request, org_id)
    principal = access.principal(request)
    actor = principal.actor_id if principal is not None else None
    org_role = store.get_org_member_role(org_id, actor) or "" if actor else ""

    def _can_access(channel_id: str) -> bool:
        if principal is None or (principal.roles & _GLOBAL_READ_ROLES):
            return True
        return bool(store.can_access_channel(channel_id, actor))

    return actor, org_role, _can_access


def register_org_drive_v2_routes(router: APIRouter, ctx: _DriveRoutes) -> None:
    """Register Enterprise Drive v2 routes onto router."""
    _register_search(router, ctx)
    _register_preview(router, ctx)
    _register_edit(router, ctx)
    _register_rename(router, ctx)
    _register_versions(router, ctx)
    _register_restore_version(router, ctx)
    _register_trash(router, ctx)
    _register_shares(router, ctx)
    _register_public_shares(router, ctx)


def _register_search(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, dstore, features = ctx.store, ctx.access, ctx.dstore, ctx.features

    @router.get("/api/orgs/{org_id}/drive/search")
    def search_drive_files(
        org_id: str,
        request: Request,
        q: str = Query(default=""),
        space: str = Query(default=""),
        scope_id: str = Query(default=""),
        mode: str = Query(default="hybrid"),
        limit: int = Query(default=30, ge=1, le=100),
    ) -> dict[str, Any]:
        search_mode = (mode or "hybrid").strip().lower()
        if search_mode not in _VALID_SEARCH_MODES:
            search_mode = "hybrid"
        _, _, can_access_channel = _channel_access_predicate(store, access, request, org_id)
        if features.count_indexed(org_id) == 0:
            features.reindex_builtin_org(org_id)
        clean_query = q.strip()
        if not clean_query:
            return {"query": "", "mode": search_mode, "hits": []}
        hits = features.search_files(
            org_id,
            query=clean_query,
            space=space.strip(),
            scope_id=scope_id.strip(),
            allowed_channel_check=can_access_channel,
            limit=limit,
            mode=search_mode,
        )
        org = store.get_organization(org_id)
        org_name = org.name if org else ""
        out_hits: list[dict[str, Any]] = []
        for h in hits:
            item = h.to_dict()
            item["org_id"] = org_id
            item["org_name"] = org_name
            if h.drive_id == "builtin":
                item["local_root"] = str(_builtin_space_dir(dstore, org_id, h.space, h.scope_id))
            else:
                item["local_root"] = None
            out_hits.append(item)
        return {"query": clean_query, "mode": search_mode, "hits": out_hits}

    @router.get("/api/org-drive/search-all")
    def search_all_org_drives(
        request: Request,
        q: str = Query(default=""),
        mode: str = Query(default="hybrid"),
        limit: int = Query(default=15, ge=1, le=50),
    ) -> dict[str, Any]:
        search_mode = (mode or "hybrid").strip().lower()
        if search_mode not in _VALID_SEARCH_MODES:
            search_mode = "hybrid"
        principal = access.principal(request)
        actor = principal.actor_id if principal is not None else None
        is_global_reader = bool(principal is not None and (principal.roles & _GLOBAL_READ_ROLES))

        orgs = store.list_organizations()
        clean_query = q.strip()
        merged: list[dict[str, Any]] = []

        for org in orgs:
            if (
                principal is not None
                and not is_global_reader
                and store.get_org_member_role(org.id, actor) is None
            ):
                continue

            def _can_access(channel_id: str, *, _actor: str | None = actor) -> bool:
                if principal is None or is_global_reader:
                    return True
                return bool(store.can_access_channel(channel_id, _actor))

            if features.count_indexed(org.id) == 0:
                features.reindex_builtin_org(org.id)

            hits = (
                features.search_files(
                    org.id,
                    query=clean_query,
                    allowed_channel_check=_can_access,
                    limit=limit,
                    mode=search_mode,
                )
                if clean_query
                else features.list_recent_files(
                    org.id,
                    allowed_channel_check=_can_access,
                    limit=limit,
                )
            )
            for h in hits:
                item = h.to_dict()
                item["org_id"] = org.id
                item["org_name"] = org.name
                item["local_root"] = (
                    str(_builtin_space_dir(dstore, org.id, h.space, h.scope_id))
                    if h.drive_id == "builtin"
                    else None
                )
                merged.append(item)

        merged.sort(
            key=lambda it: (
                -float(it.get("score") or 0.0),
                -float(it.get("semantic_score") or 0.0),
                -float(it.get("updated_at") or 0.0),
            )
        )
        return {"query": clean_query, "mode": search_mode, "hits": merged[:limit]}

    @router.post("/api/orgs/{org_id}/drive/reindex", dependencies=[Depends(ctx.mutation)])
    def reindex_drive_files(org_id: str, request: Request) -> dict[str, Any]:
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space="shared",
            scope_id="",
            write=True,
        )
        _ = actor
        count = features.reindex_builtin_org(org_id)
        return {"ok": True, "indexed": count}


def _register_preview(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, dstore = ctx.store, ctx.access, ctx.dstore

    @router.get("/api/orgs/{org_id}/drive/preview")
    async def preview_drive_file(
        org_id: str,
        request: Request,
        drive_id: str = Query(default="builtin"),
        space: str = Query(default="shared"),
        scope_id: str = Query(default=""),
        path: str = Query(...),
    ) -> dict[str, Any]:
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=False,
        )
        try:
            rel_path = sanitize_drive_rel_path(path)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "file path is required")

        backend, _ = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            actor=actor,
        )
        try:
            data = await backend.read_file(rel_path)
        except FileNotFoundError as exc:
            raise HTTPException(404, "file not found") from exc
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to read file: {exc}") from exc

        name = Path(rel_path).name
        parsed = extract_preview_and_text(name, data)
        sha256 = hashlib.sha256(data).hexdigest()
        return {
            "kind": parsed["kind"],
            "name": name,
            "path": rel_path,
            "mime_type": parsed["mime_type"],
            "size": len(data),
            "sha256": sha256,
            "editable": bool(
                parsed["kind"] == "text"
                and not parsed["docx_extracted"]
                and not parsed["truncated"]
            ),
            "content": parsed["text"] if parsed["kind"] == "text" else "",
            "truncated": bool(parsed["truncated"]),
            "docx_extracted": bool(parsed["docx_extracted"]),
        }


def _register_edit(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, audit_fn = ctx.store, ctx.access, ctx.audit_fn

    @router.put("/api/orgs/{org_id}/drive/content", dependencies=[Depends(ctx.mutation)])
    async def save_drive_file_content(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        payload = body or {}
        drive_id = str(payload.get("drive_id") or "builtin")
        space = payload.get("space", "shared")
        if not _is_drive_scope(space):
            raise HTTPException(400, "invalid drive space")
        scope_id = str(payload.get("scope_id") or "")
        expected_sha256 = str(payload.get("expected_sha256") or "").strip().lower()
        force = payload.get("force", False)
        if not isinstance(force, bool):
            raise HTTPException(400, "force must be a boolean")
        raw_content = payload.get("content")
        if not isinstance(raw_content, str):
            raise HTTPException(400, "content must be a string")

        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=True,
        )
        try:
            rel_path = sanitize_drive_rel_path(str(payload.get("path") or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "file path is required")

        new_bytes = raw_content.encode("utf-8")
        new_sha = hashlib.sha256(new_bytes).hexdigest()
        _, version = await _save_content(
            ctx,
            org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            rel_path=rel_path,
            actor=actor,
            data=new_bytes,
            expected_sha256=expected_sha256,
            force=force,
        )
        version_id = version.version_id if version else None
        audit_fn(
            "org_drive_edit",
            actor,
            org_id,
            rel_path,
            detail={
                "drive_id": drive_id,
                "space": space,
                "scope_id": scope_id,
                "sha256": new_sha,
                "size": len(new_bytes),
                "version_id": version_id,
            },
        )
        return {
            "ok": True,
            "path": rel_path,
            "sha256": new_sha,
            "size": len(new_bytes),
            "version_id": version_id,
        }


def _register_rename(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, audit_fn, dstore, features = (
        ctx.store,
        ctx.access,
        ctx.audit_fn,
        ctx.dstore,
        ctx.features,
    )

    @router.post("/api/orgs/{org_id}/drive/rename", dependencies=[Depends(ctx.mutation)])
    def rename_drive_file(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        payload = body or {}
        drive_id = str(payload.get("drive_id") or "builtin")
        space = str(payload.get("space") or "shared")
        scope_id = str(payload.get("scope_id") or "")
        if drive_id != "builtin":
            raise HTTPException(400, "rename is only supported on the builtin enterprise drive")
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=True,
        )
        try:
            old_rel = sanitize_drive_rel_path(str(payload.get("old_path") or ""))
            new_rel = sanitize_drive_rel_path(str(payload.get("new_path") or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not old_rel or not new_rel:
            raise HTTPException(400, "old_path and new_path are required")
        if old_rel == new_rel:
            return {"ok": True, "old_path": old_rel, "new_path": new_rel}

        _, local_root = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=org_id,
            drive_id="builtin",
            space=space,
            scope_id=scope_id,
            actor=actor,
        )
        assert local_root is not None
        root_resolved = Path(local_root).resolve()
        src = (root_resolved / old_rel).resolve()
        dst = (root_resolved / new_rel).resolve()
        if not src.is_relative_to(root_resolved) or not dst.is_relative_to(root_resolved):
            raise HTTPException(400, "invalid drive path")
        if not src.exists():
            raise HTTPException(404, "source path not found")
        if dst.exists():
            raise HTTPException(409, "destination already exists")
        dst.parent.mkdir(parents=True, exist_ok=True)
        src.rename(dst)

        try:
            with dstore.write_transaction() as conn:
                dstore.rename_file_meta(
                    org_id,
                    drive_id="builtin",
                    space=space,
                    scope_id=scope_id,
                    old_rel_path=old_rel,
                    new_rel_path=new_rel,
                    conn=conn,
                )
                features.rename_index(
                    org_id,
                    drive_id="builtin",
                    space=space,
                    scope_id=scope_id,
                    old_rel_path=old_rel,
                    new_rel_path=new_rel,
                    conn=conn,
                )
        except Exception:
            dst.rename(src)
            raise
        audit_fn(
            "org_drive_rename",
            actor,
            org_id,
            new_rel,
            detail={
                "drive_id": drive_id,
                "space": space,
                "scope_id": scope_id,
                "old_path": old_rel,
                "new_path": new_rel,
            },
        )
        return {"ok": True, "old_path": old_rel, "new_path": new_rel}


def _register_versions(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, dstore, features = ctx.store, ctx.access, ctx.dstore, ctx.features

    @router.get("/api/orgs/{org_id}/drive/versions")
    def list_drive_versions(
        org_id: str,
        request: Request,
        drive_id: str = Query(default="builtin"),
        space: str = Query(default="shared"),
        scope_id: str = Query(default=""),
        path: str = Query(...),
    ) -> dict[str, Any]:
        _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=False,
        )
        try:
            rel_path = sanitize_drive_rel_path(path)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "file path is required")
        versions = features.list_versions(
            org_id, drive_id=drive_id, space=space, scope_id=scope_id, rel_path=rel_path
        )
        return {"versions": [v.to_dict() for v in versions]}

    @router.get("/api/orgs/{org_id}/drive/versions/{version_id}/diff")
    async def diff_drive_version(org_id: str, version_id: str, request: Request) -> dict[str, Any]:
        ver = features.get_version(org_id, version_id)
        if ver is None:
            raise HTTPException(404, "version not found")
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=ver.space,
            scope_id=ver.scope_id,
            write=False,
        )
        try:
            old_bytes = features.read_version_bytes(org_id, ver)
        except FileNotFoundError as exc:
            raise HTTPException(404, "version payload missing") from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

        backend, _ = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=org_id,
            drive_id=ver.drive_id,
            space=ver.space,
            scope_id=ver.scope_id,
            actor=actor,
        )
        try:
            current_bytes = await backend.read_file(ver.rel_path)
        except FileNotFoundError:
            current_bytes = b""

        old_lines = old_bytes.decode("utf-8", errors="replace").splitlines()
        cur_lines = current_bytes.decode("utf-8", errors="replace").splitlines()
        diff_lines = list(
            difflib.unified_diff(
                old_lines,
                cur_lines,
                fromfile=f"v{ver.version_num} ({ver.rel_path})",
                tofile=f"current ({ver.rel_path})",
                lineterm="",
            )
        )
        added_lines = sum(1 for ln in diff_lines if ln.startswith("+") and not ln.startswith("+++"))
        removed_lines = sum(
            1 for ln in diff_lines if ln.startswith("-") and not ln.startswith("---")
        )
        return {
            "ok": True,
            "version_id": ver.version_id,
            "version_num": ver.version_num,
            "path": ver.rel_path,
            "added_lines": added_lines,
            "removed_lines": removed_lines,
            "diff": "\n".join(diff_lines),
        }


def _register_restore_version(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, audit_fn, features = ctx.store, ctx.access, ctx.audit_fn, ctx.features

    @router.post(
        "/api/orgs/{org_id}/drive/versions/{version_id}/restore",
        dependencies=[Depends(ctx.mutation)],
    )
    async def restore_drive_version(
        org_id: str, version_id: str, request: Request, body: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        ver = features.get_version(org_id, version_id)
        if ver is None:
            raise HTTPException(404, "version not found")
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=ver.space,
            scope_id=ver.scope_id,
            write=True,
        )
        try:
            ver_bytes = features.read_version_bytes(org_id, ver)
        except FileNotFoundError as exc:
            raise HTTPException(404, "version payload missing") from exc
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc

        await _save_content(
            ctx,
            org_id,
            drive_id=ver.drive_id,
            space=ver.space,
            scope_id=ver.scope_id,
            rel_path=ver.rel_path,
            actor=actor,
            data=ver_bytes,
            expected_sha256=str((body or {}).get("expected_sha256") or "").strip().lower(),
        )
        audit_fn(
            "org_drive_version_restore",
            actor,
            org_id,
            ver.rel_path,
            detail={
                "version_id": ver.version_id,
                "version_num": ver.version_num,
                "space": ver.space,
                "scope_id": ver.scope_id,
            },
        )
        return {"ok": True, "path": ver.rel_path, "restored_version": ver.version_num}


def _register_trash(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, audit_fn, dstore, features = (
        ctx.store,
        ctx.access,
        ctx.audit_fn,
        ctx.dstore,
        ctx.features,
    )

    @router.get("/api/orgs/{org_id}/drive/trash")
    def list_drive_trash(org_id: str, request: Request) -> dict[str, Any]:
        _, _, can_access_channel = _channel_access_predicate(store, access, request, org_id)
        items = features.list_trash(org_id, allowed_channel_check=can_access_channel)
        return {"items": [it.to_dict() for it in items]}

    @router.post(
        "/api/orgs/{org_id}/drive/trash/{trash_id}/restore", dependencies=[Depends(ctx.mutation)]
    )
    def restore_drive_trash(org_id: str, trash_id: str, request: Request) -> dict[str, Any]:
        item = features.get_trash_item(org_id, trash_id)
        if item is None:
            raise HTTPException(404, "trash item not found")
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=item.space,
            scope_id=item.scope_id,
            write=True,
        )
        dest_root = _builtin_space_dir(dstore, org_id, item.space, item.scope_id)
        try:
            restored, restored_rel = features.restore_trash_item(
                org_id, trash_id, dest_root=dest_root
            )
        except FileNotFoundError as exc:
            raise HTTPException(404, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn(
            "org_drive_trash_restore",
            actor,
            org_id,
            restored_rel,
            detail={
                "trash_id": restored.trash_id,
                "space": restored.space,
                "scope_id": restored.scope_id,
            },
        )
        return {"ok": True, "path": restored_rel}

    @router.delete(
        "/api/orgs/{org_id}/drive/trash/{trash_id}", dependencies=[Depends(ctx.mutation)]
    )
    def purge_drive_trash(org_id: str, trash_id: str, request: Request) -> dict[str, Any]:
        item = features.get_trash_item(org_id, trash_id)
        if item is None:
            raise HTTPException(404, "trash item not found")
        actor, org_role = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=item.space,
            scope_id=item.scope_id,
            write=True,
        )
        is_org_admin = org_role in ("owner", "admin")
        if not is_org_admin and item.deleted_by != (actor or ""):
            raise HTTPException(
                403, "only org admins or the deleter may permanently purge this item"
            )
        if not features.purge_trash_item(org_id, trash_id):
            raise HTTPException(404, "trash item not found")
        audit_fn(
            "org_drive_trash_purge",
            actor,
            org_id,
            item.rel_path,
            detail={"trash_id": trash_id, "space": item.space, "scope_id": item.scope_id},
        )
        return {"ok": True, "trash_id": trash_id}


def _register_shares(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, access, audit_fn, dstore, features = (
        ctx.store,
        ctx.access,
        ctx.audit_fn,
        ctx.dstore,
        ctx.features,
    )

    @router.get("/api/orgs/{org_id}/drive/shares")
    def list_drive_shares(
        org_id: str, request: Request, path: str = Query(default="")
    ) -> dict[str, Any]:
        _, _, can_access_channel = _channel_access_predicate(store, access, request, org_id)
        try:
            shares = features.list_shares(
                org_id, allowed_channel_check=can_access_channel, rel_path=path
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {"shares": [s.to_public_dict() for s in shares]}

    @router.post("/api/orgs/{org_id}/drive/shares")
    async def create_drive_share(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        payload = body or {}
        drive_id = str(payload.get("drive_id") or "builtin")
        space = str(payload.get("space") or "shared")
        scope_id = str(payload.get("scope_id") or "")
        actor, _ = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=False,
        )
        principal = access.principal(request)
        if principal is not None and not actor:
            raise HTTPException(403, "authenticated member required")
        try:
            rel_path = sanitize_drive_rel_path(str(payload.get("path") or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "file path is required")

        backend, _ = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            actor=actor,
        )
        try:
            await backend.read_file(rel_path)
        except FileNotFoundError as exc:
            raise HTTPException(404, "file not found") from exc
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to access file: {exc}") from exc

        raw_ttl = payload.get("ttl_hours", 72)
        ttl_hours = float(raw_ttl) if raw_ttl is not None else 72.0
        password = str(payload.get("password") or "")
        max_downloads = int(payload.get("max_downloads") or 0)
        share = features.create_share(
            org_id,
            drive_id=drive_id,
            space=space,  # type: ignore[arg-type]
            scope_id=scope_id,
            rel_path=rel_path,
            created_by=actor or "",
            ttl_hours=ttl_hours,
            password=password,
            max_downloads=max_downloads,
        )
        audit_fn(
            "org_drive_share_create",
            actor,
            org_id,
            rel_path,
            detail={
                "token": share.token,
                "space": space,
                "scope_id": scope_id,
                "has_password": bool(password.strip()),
                "ttl_hours": ttl_hours,
                "max_downloads": max_downloads,
            },
        )
        return {"share": share.to_public_dict()}

    @router.delete("/api/orgs/{org_id}/drive/shares/{token}")
    def revoke_drive_share(org_id: str, token: str, request: Request) -> dict[str, Any]:
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        share = features.get_share(token)
        if share is None or share.org_id != org_id:
            raise HTTPException(404, "share link not found")
        actor, org_role = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=share.space,
            scope_id=share.scope_id,
            write=False,
        )
        is_org_admin = org_role in ("owner", "admin")
        if not is_org_admin and share.created_by != (actor or ""):
            raise HTTPException(403, "only org admins or the share creator may revoke this link")
        if not features.revoke_share(org_id, token):
            raise HTTPException(404, "share link not found")
        audit_fn(
            "org_drive_share_revoke",
            actor,
            org_id,
            share.rel_path,
            detail={"token": token},
        )
        return {"ok": True, "token": token}


def _register_public_shares(router: APIRouter, ctx: _DriveRoutes) -> None:
    store, audit_fn, dstore, features = ctx.store, ctx.audit_fn, ctx.dstore, ctx.features

    @router.get("/api/org-drive/shares/{token}")
    def get_public_drive_share_meta(token: str) -> dict[str, Any]:
        share = features.get_share(token)
        if share is None:
            raise HTTPException(404, "share link not found")
        now = time.time()
        return {
            "token": share.token,
            "name": Path(share.rel_path).name,
            "has_password": bool(share.password_hash),
            "expires_at": share.expires_at,
            "expired": bool(share.expires_at > 0 and now > share.expires_at),
            "revoked": bool(share.revoked_at > 0),
            "max_downloads": share.max_downloads,
            "download_count": share.download_count,
        }

    @router.post("/api/org-drive/shares/{token}/download")
    async def download_via_drive_share(token: str, body: dict[str, Any] | None = None) -> Response:
        password = str((body or {}).get("password") or "")
        try:
            share = features.consume_share(token, password=password)
        except ShareError as exc:
            raise HTTPException(exc.status_code, exc.detail) from exc

        backend, _ = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=share.org_id,
            drive_id=share.drive_id,
            space=share.space,
            scope_id=share.scope_id,
            actor=None,
        )
        try:
            data = await backend.read_file(share.rel_path)
        except FileNotFoundError as exc:
            raise HTTPException(404, "file not found") from exc
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to read file: {exc}") from exc

        audit_fn(
            "org_drive_share_download",
            "share_link",
            share.org_id,
            share.rel_path,
            detail={"token": share.token, "download_count": share.download_count},
        )
        name = Path(share.rel_path).name
        mime, _ = mimetypes.guess_type(name)
        encoded = quote(name)
        return Response(
            content=data,
            media_type=mime or "application/octet-stream",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
            },
        )
