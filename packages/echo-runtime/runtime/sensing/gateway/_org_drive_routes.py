"""Organization Enterprise Cloud Drive HTTP routes (shared / department / channel / external mounts)."""

from __future__ import annotations

import mimetypes
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from starlette.datastructures import UploadFile

from runtime.sensing.server.mount_backend import (
    BackendUnavailableError,
    LocalMountBackend,
    default_registry,
)
from runtime.workspace.org_drive_store import (
    VALID_DRIVE_SCOPES,
    OrgDriveMount,
    OrgDriveStore,
    sanitize_drive_rel_path,
)

_MAX_UPLOAD_BYTES = 50 * 1024 * 1024
_GLOBAL_READ_ROLES = frozenset({"admin", "operator"})


def _get_drive_store(
    drive_store: OrgDriveStore | None, store: Any
) -> OrgDriveStore:
    if drive_store is not None:
        return drive_store
    db_path = getattr(store, "db_path", None)
    if db_path is not None:
        base = Path(db_path).parent
        return OrgDriveStore(
            db_path=base / "org_drive.db",
            drive_root=base / "org_drive",
        )
    return OrgDriveStore()


def _safe_scope_id(raw: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", (raw or "").strip())


def _authorize_space_access(
    *,
    store: Any,
    access: Any,
    request: Request,
    org_id: str,
    space: str,
    scope_id: str,
    write: bool = False,
) -> tuple[str | None, str]:
    """Validate org membership, role permissions, and channel/department ownership."""
    if space not in VALID_DRIVE_SCOPES:
        raise HTTPException(400, f"invalid drive space: {space!r}")

    principal = access.principal(request)
    if store.get_organization(org_id) is None:
        raise HTTPException(404, "organization not found")

    actor = principal.actor_id if principal is not None else None
    org_role = ""
    if principal is not None:
        is_global_reader = bool(principal.roles & _GLOBAL_READ_ROLES)
        org_role = store.get_org_member_role(org_id, actor) or ""
        if not org_role and (write or not is_global_reader):
            raise HTTPException(404, "organization not found")
        if write and org_role == "viewer":
            raise HTTPException(403, "viewer cannot modify drive files")
    elif write:
        raise HTTPException(403, "authenticated member required")

    clean_scope_id = (scope_id or "").strip()
    if space == "department":
        if not clean_scope_id:
            raise HTTPException(400, "department scope_id is required")
        dept = store.get_department(clean_scope_id)
        if dept is None or dept.org_id != org_id:
            raise HTTPException(404, "department not found")
    elif space == "channel":
        if not clean_scope_id:
            raise HTTPException(400, "channel scope_id is required")
        channel = store.get_channel(clean_scope_id)
        if channel is None or channel.org_id != org_id:
            raise HTTPException(404, "channel not found")
        if (
            principal is not None
            and not (principal.roles & _GLOBAL_READ_ROLES and not write)
            and not store.can_access_channel(clean_scope_id, actor)
        ):
            raise HTTPException(403, "channel access denied")
        if write and actor:
            ch_role = store.get_channel_member_role(clean_scope_id, actor)
            if org_role not in ("owner", "admin") and ch_role == "viewer":
                raise HTTPException(403, "channel viewer cannot modify files")
    else:
        clean_scope_id = ""

    return actor, org_role


def _open_drive_backend(
    *,
    drive_store: OrgDriveStore,
    store: Any,
    org_id: str,
    drive_id: str,
    space: str,
    scope_id: str,
    actor: str | None,
) -> tuple[Any, str | None]:
    """Return ``(MountBackend, local_root_str_or_none)`` for builtin or mounted drive."""
    if not drive_id or drive_id == "builtin":
        base = drive_store.builtin_root(org_id)
        if space == "shared":
            target_dir = base / "shared"
        elif space == "department":
            target_dir = base / "departments" / _safe_scope_id(scope_id)
        else:
            target_dir = base / "channels" / _safe_scope_id(scope_id)
        target_dir.mkdir(parents=True, exist_ok=True)
        return LocalMountBackend(target_dir), str(target_dir)

    mount: OrgDriveMount | None = drive_store.get_mount(org_id, drive_id)
    if mount is None:
        raise HTTPException(404, "drive mount not found")
    if (
        mount.scope == "channel"
        and mount.channel_id
        and actor
        and not store.can_access_channel(mount.channel_id, actor)
    ):
        raise HTTPException(403, "channel mount access denied")
    try:
        backend = default_registry.get_or_create(
            f"orgdrv_{mount.id}",
            mount.mount_type,
            mount.mount_target,
            mount.mount_options,
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, f"failed to initialize mount: {exc}") from exc
    root_path = getattr(backend, "root_path", None)
    return backend, str(root_path) if root_path is not None else None


def register_org_drive_routes(
    router: APIRouter,
    *,
    store: Any,
    access: Any,
    audit_fn: Any,
    drive_store: OrgDriveStore | None = None,
) -> None:
    """Register ``/api/orgs/{org_id}/drive/*`` endpoints."""
    dstore = _get_drive_store(drive_store, store)

    @router.get("/api/orgs/{org_id}/drive/mounts")
    def list_drive_mounts(org_id: str, request: Request) -> dict[str, Any]:
        access.require_org_reader(request, org_id)
        mounts = [m.to_public_dict() for m in dstore.list_mounts(org_id)]
        builtin_root = str(dstore.builtin_root(org_id))
        return {
            "builtin": {
                "id": "builtin",
                "name": "组织内置企业盘",
                "mount_type": "local",
                "local_root": builtin_root,
            },
            "mounts": mounts,
        }

    @router.post("/api/orgs/{org_id}/drive/mounts")
    def create_drive_mount(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        scope = str(payload.get("scope") or "shared").strip().lower()
        dept_id = (
            str(payload["department_id"]).strip()
            if payload.get("department_id")
            else None
        )
        chan_id = (
            str(payload["channel_id"]).strip() if payload.get("channel_id") else None
        )
        if scope == "department":
            dept = store.get_department(dept_id or "")
            if dept is None or dept.org_id != org_id:
                raise HTTPException(400, "department does not belong to organization")
        if scope == "channel":
            chan = store.get_channel(chan_id or "")
            if chan is None or chan.org_id != org_id:
                raise HTTPException(400, "channel does not belong to organization")
        try:
            mount = dstore.create_mount(
                org_id,
                name=str(payload.get("name") or ""),
                mount_type=str(payload.get("mount_type") or ""),
                mount_target=str(payload.get("mount_target") or ""),
                mount_options=dict(payload.get("mount_options") or {}),
                scope=scope,
                department_id=dept_id,
                channel_id=chan_id,
                created_by=actor or "",
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn(
            "org_drive_mount_create",
            actor,
            org_id,
            mount.id,
            detail={
                "name": mount.name,
                "mount_type": mount.mount_type,
                "scope": mount.scope,
            },
        )
        return {"mount": mount.to_public_dict()}

    @router.delete("/api/orgs/{org_id}/drive/mounts/{mount_id}")
    def delete_drive_mount(
        org_id: str, mount_id: str, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        if not dstore.delete_mount(org_id, mount_id):
            raise HTTPException(404, "drive mount not found")
        default_registry.invalidate(f"orgdrv_{mount_id}")
        audit_fn("org_drive_mount_delete", actor, org_id, mount_id)
        return {"ok": True, "id": mount_id}

    @router.post("/api/orgs/{org_id}/drive/mounts/{mount_id}/test")
    async def test_drive_mount(
        org_id: str, mount_id: str, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        mount = dstore.get_mount(org_id, mount_id)
        if mount is None:
            raise HTTPException(404, "drive mount not found")

        ok = False
        detail = ""
        try:
            default_registry.invalidate(f"orgdrv_{mount.id}")
            backend = default_registry.get_or_create(
                f"orgdrv_{mount.id}",
                mount.mount_type,
                mount.mount_target,
                mount.mount_options,
            )
            ok = bool(await backend.test_connection())
            detail = "存储挂载连通正常" if ok else "无法连接该存储目标或权限不足"
        except BackendUnavailableError as exc:
            ok = False
            detail = str(exc)[:300]
        except Exception as exc:  # noqa: BLE001
            ok = False
            detail = f"mount test failed: {exc}"[:300]

        status = "ok" if ok else "error"
        updated = dstore.record_mount_health(
            org_id, mount_id, status=status, detail=detail
        )
        assert updated is not None
        audit_fn(
            "org_drive_mount_test",
            actor,
            org_id,
            mount_id,
            detail={"status": status, "mount_type": mount.mount_type},
        )
        return {
            "ok": ok,
            "status": status,
            "detail": detail,
            "mount": updated.to_public_dict(),
        }

    @router.get("/api/orgs/{org_id}/drive/files")
    async def list_drive_files(
        org_id: str,
        request: Request,
        drive_id: str = Query(default="builtin"),
        space: str = Query(default="shared"),
        scope_id: str = Query(default=""),
        path: str = Query(default=""),
        q: str = Query(default=""),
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

        backend, local_root = _open_drive_backend(
            drive_store=dstore,
            store=store,
            org_id=org_id,
            drive_id=drive_id,
            space=space,
            scope_id=scope_id,
            actor=actor,
        )
        search_term = q.strip().lower()
        depth = 3 if search_term else 1
        try:
            raw_entries = await backend.list_dir(rel_path, depth=depth)
        except FileNotFoundError as exc:
            raise HTTPException(404, "directory not found") from exc
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to list files: {exc}") from exc

        meta_map = dstore.list_file_meta(
            org_id, drive_id=drive_id, space=space, scope_id=scope_id
        )
        entries: list[dict[str, Any]] = []
        for entry in raw_entries:
            if not entry.is_dir and entry.name.endswith(".lock"):
                continue
            norm_path = entry.path.replace("\\", "/").lstrip("/")
            if search_term and search_term not in entry.name.lower() and search_term not in norm_path.lower():
                continue
            meta = meta_map.get(norm_path)
            entries.append(
                {
                    "name": entry.name,
                    "path": norm_path,
                    "is_dir": entry.is_dir,
                    "size": entry.size,
                    "modified": entry.modified,
                    "uploaded_by": meta.uploaded_by if meta else "",
                }
            )
        return {
            "drive_id": drive_id,
            "space": space,
            "scope_id": scope_id,
            "path": rel_path,
            "local_root": local_root,
            "entries": entries,
        }

    @router.post("/api/orgs/{org_id}/drive/folders")
    async def create_drive_folder(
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
            write=True,
        )
        try:
            rel_path = sanitize_drive_rel_path(str(payload.get("path") or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "folder path is required")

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
            await backend.mkdir(rel_path)
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to create folder: {exc}") from exc

        audit_fn(
            "org_drive_mkdir",
            actor,
            org_id,
            rel_path,
            detail={"drive_id": drive_id, "space": space, "scope_id": scope_id},
        )
        return {"ok": True, "path": rel_path}

    @router.post("/api/orgs/{org_id}/drive/upload")
    async def upload_drive_file(
        org_id: str,
        request: Request,
    ) -> dict[str, Any]:
        form = await request.form()
        file = form.get("file")
        if not isinstance(file, UploadFile) and not hasattr(file, "read"):
            raise HTTPException(400, "file upload is required")
        drive_id = str(form.get("drive_id") or "builtin")
        space = str(form.get("space") or "shared")
        scope_id = str(form.get("scope_id") or "")
        path = str(form.get("path") or "")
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
            parent_rel = sanitize_drive_rel_path(path)
            filename = sanitize_drive_rel_path(Path(file.filename or "untitled").name)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not filename:
            raise HTTPException(400, "filename is required")
        target_rel = f"{parent_rel}/{filename}" if parent_rel else filename

        content = await file.read(_MAX_UPLOAD_BYTES + 1)
        if len(content) > _MAX_UPLOAD_BYTES:
            raise HTTPException(413, "file exceeds 50 MB upload limit")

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
            if parent_rel:
                await backend.mkdir(parent_rel)
            await backend.write_file(target_rel, content)
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to upload file: {exc}") from exc

        meta = dstore.upsert_file_meta(
            org_id,
            drive_id=drive_id,
            space=space,  # type: ignore[arg-type]
            scope_id=scope_id,
            rel_path=target_rel,
            uploaded_by=actor or "",
            size=len(content),
        )
        audit_fn(
            "org_drive_upload",
            actor,
            org_id,
            target_rel,
            detail={
                "drive_id": drive_id,
                "space": space,
                "scope_id": scope_id,
                "size": len(content),
            },
        )
        return {"ok": True, "file": meta.to_dict()}

    @router.get("/api/orgs/{org_id}/drive/download")
    async def download_drive_file(
        org_id: str,
        request: Request,
        drive_id: str = Query(default="builtin"),
        space: str = Query(default="shared"),
        scope_id: str = Query(default=""),
        path: str = Query(...),
    ) -> Response:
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
        mime, _ = mimetypes.guess_type(name)
        encoded = quote(name)
        return Response(
            content=data,
            media_type=mime or "application/octet-stream",
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded}",
            },
        )

    @router.delete("/api/orgs/{org_id}/drive/files")
    async def delete_drive_file(
        org_id: str,
        request: Request,
        drive_id: str = Query(default="builtin"),
        space: str = Query(default="shared"),
        scope_id: str = Query(default=""),
        path: str = Query(...),
    ) -> dict[str, Any]:
        actor, org_role = _authorize_space_access(
            store=store,
            access=access,
            request=request,
            org_id=org_id,
            space=space,
            scope_id=scope_id,
            write=True,
        )
        try:
            rel_path = sanitize_drive_rel_path(path)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if not rel_path:
            raise HTTPException(400, "file path is required")

        meta = dstore.get_file_meta(
            org_id, drive_id=drive_id, space=space, scope_id=scope_id, rel_path=rel_path
        )
        is_org_admin = org_role in ("owner", "admin")
        if not is_org_admin and (not meta or meta.uploaded_by != (actor or "")):
            raise HTTPException(
                403, "only org admins or the original uploader may delete this item"
            )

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
            await backend.remove(rel_path)
        except FileNotFoundError as exc:
            raise HTTPException(404, "file not found") from exc
        except BackendUnavailableError as exc:
            raise HTTPException(502, str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, f"failed to delete file: {exc}") from exc

        dstore.delete_file_meta(
            org_id, drive_id=drive_id, space=space, scope_id=scope_id, rel_path=rel_path
        )
        audit_fn(
            "org_drive_delete",
            actor,
            org_id,
            rel_path,
            detail={"drive_id": drive_id, "space": space, "scope_id": scope_id},
        )
        return {"ok": True, "path": rel_path}
