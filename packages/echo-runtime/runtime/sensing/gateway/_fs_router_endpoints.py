"""Endpoint handlers for the filesystem router.

Extracted from ``fs_router.py`` (god-file reduction). All ``/api/fs`` and
``/api/git`` endpoints register here, delegating to the shared helpers in
``_fs_router_helpers`` and the analysis helpers in ``_fs_router_paths`` /
``_fs_router_diff``.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

from fastapi import File, Form, HTTPException, Query, Request, UploadFile

from runtime.platform.io.file_coordination import (
    FileCoordinationConflict,
    async_coordinate_file_mutations,
    coordinate_file_mutations,
)

from ._fs_local_picker import list_local_browse_dirs
from ._fs_router_diff import (
    _DiffApplyConflict,
    _DiffFormatError,
    _reverse_unified_diff,
)
from ._fs_router_helpers import (
    _assert_in_scope,
    _assert_local_request_scope,
    _broadcast_file_written,
    _check_acl,
    _check_lease_conflict_or_acquire,
    _extract_user_id,
    _filesystem_roots,
    _FsContext,
    _parse_workspace_path,
    _pick_directory_macos,
    _pick_directory_tk,
    _pick_directory_windows,
    _remote_backend_for,
    _require_local_thread_scope,
    _resolve_remote_workspace,
    _workspace_relative_path,
)
from ._fs_router_models import (
    FsBrowseDirsResponse,
    FsImportDirectoryResponse,
    FsPickDirectoryResponse,
    FsRootsResponse,
    FsWriteResponse,
)
from ._fs_router_paths import _assert_within_allowed_roots, _safe_relative_parts


def _content_sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _assert_expected_content(current: bytes, expected_sha256: object) -> None:
    """Reject a stale editor save instead of overwriting newer work."""
    if expected_sha256 is None:
        return
    if not isinstance(expected_sha256, str) or not re.fullmatch(
        r"[0-9a-fA-F]{64}", expected_sha256
    ):
        raise HTTPException(400, "expected_sha256 must be a 64-character hex digest")
    observed = _content_sha256(current)
    if not hmac.compare_digest(observed, expected_sha256.lower()):
        raise HTTPException(
            409,
            {
                "error": "file_changed",
                "message": "文件已被其他编辑更新，请重新加载后再保存。",
                "observed_sha256": observed,
            },
        )


async def _write_if_unchanged(
    backend: Any,
    rel_path: str,
    payload: bytes,
    expected_sha256: object,
    lock_path: Path,
    reserve: Callable[[], None],
    *,
    create_only: bool,
) -> None:
    """Read, check and write the remote file as one step against other writers.

    The coordination lock is a non-blocking cross-process try-lock (timeout 0)
    owned per task: a concurrent writer gets ``FileCoordinationConflict`` (409)
    instead of blocking the event loop, so awaiting under it is safe.
    """
    async with async_coordinate_file_mutations([lock_path]):
        try:
            current = await backend.read_file(rel_path)
        except FileNotFoundError:
            if expected_sha256 is not None:
                raise HTTPException(409, {"error": "file_changed", "reason": "deleted"}) from None
            current = b""
        else:
            if create_only:
                raise HTTPException(409, {"error": "file_exists"})
        current_bytes = (
            bytes(current)
            if isinstance(current, (bytes, bytearray))
            else str(current).encode("utf-8")
        )
        _assert_expected_content(current_bytes, expected_sha256)
        try:
            if b"\0" in current_bytes or b"\0" in payload:
                raise HTTPException(415, {"error": "workspace_text_required"})
            current_bytes.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(415, {"error": "workspace_text_required"}) from None
        # A rejected stale snapshot or invalid preview must not lock the file.
        reserve()
        await backend.write_file(rel_path, payload)


def _empty_git_summary(error: str) -> dict[str, Any]:
    """Zeroed summary used when git itself is unavailable or timed out."""
    return {
        "branch": "",
        "upstream": None,
        "ahead": 0,
        "behind": 0,
        "detached": False,
        "worktree": False,
        "changed_files": 0,
        "untracked_files": 0,
        "added": 0,
        "removed": 0,
        "error": error,
        "diff_error": None,
    }


def _is_linked_worktree(
    root: Path, run_git: Callable[[list[str], float], subprocess.CompletedProcess[str]]
) -> bool:
    """True when ``root`` is a linked ``git worktree``, not the main checkout.

    A linked worktree's git dir lives at ``<common dir>/worktrees/<name>``;
    comparing the two ``git rev-parse`` answers distinguishes it from the
    main checkout (where both print ``.git``) without parsing paths loosely
    enough to misread a submodule (whose git dir lives under ``modules/``).
    """
    git_dir = run_git(["rev-parse", "--git-dir"], 5.0)
    common_dir = run_git(["rev-parse", "--git-common-dir"], 5.0)
    if git_dir.returncode != 0 or common_dir.returncode != 0:
        return False

    def _abs(value: str) -> str:
        candidate = Path(value.strip())
        if not candidate.is_absolute():
            candidate = root / candidate
        return os.path.normcase(str(candidate))

    rel = os.path.relpath(_abs(git_dir.stdout), _abs(common_dir.stdout))
    return rel == "worktrees" or rel.startswith(f"worktrees{os.sep}")


def _parse_git_branch_line(raw: str) -> tuple[str, str | None, int, int, bool]:
    """Parse the ``## ...`` header of ``git status --porcelain=v1 --branch``.

    Returns ``(branch, upstream, ahead, behind, detached)``. A detached HEAD
    has no branch name — git prints ``HEAD (no branch)`` — so that case is
    reported as an empty ``branch`` plus ``detached=True``, letting callers
    render their own wording instead of echoing git's English back at a user
    who is reading the UI in another language.

    Shapes seen in the wild::

        main...origin/main [ahead 9, behind 2]
        main...origin/main
        feature/x                   (no upstream configured)
        No commits yet on main
        HEAD (no branch)            (detached)
    """
    head, _, tracking = raw.partition(" [")
    for prefix in ("No commits yet on ", "Initial commit on "):
        if head.startswith(prefix):
            return head[len(prefix) :].strip(), None, 0, 0, False
    branch_part, separator, upstream_part = head.partition("...")
    branch = branch_part.strip()
    detached = branch == "HEAD (no branch)"
    ahead_match = re.search(r"ahead (\d+)", tracking)
    behind_match = re.search(r"behind (\d+)", tracking)
    return (
        "" if detached else branch,
        upstream_part.strip() if separator else None,
        int(ahead_match.group(1)) if ahead_match else 0,
        int(behind_match.group(1)) if behind_match else 0,
        detached,
    )


def _register_fs_discovery_routes(router: Any, ctx: _FsContext) -> None:
    @router.get("/api/fs/roots", response_model=FsRootsResponse)
    def api_fs_roots(
        request: Request,
        thread_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            roots = _require_local_thread_scope(
                ctx,
                request,
                thread_id=thread_id,
            )
            return {"entries": _filesystem_roots(roots)}
        return {"entries": _filesystem_roots()}

    @router.get("/api/fs/browse-dirs", response_model=FsBrowseDirsResponse)
    async def api_fs_browse_dirs(
        path: str | None = Query(default=None),
    ) -> dict[str, Any]:
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            raise HTTPException(
                403,
                {
                    "error": "local_workspace_browse_disabled",
                    "hint": "local directory browsing is only available in local loopback mode",
                },
            )
        return await asyncio.to_thread(list_local_browse_dirs, path)

    @router.get("/api/fs/pick-directory", response_model=FsPickDirectoryResponse)
    def api_fs_pick_directory(
        request: Request,
        default_path: str | None = Query(default=None),
        thread_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            _require_local_thread_scope(
                ctx,
                request,
                thread_id=thread_id,
            )
            if default_path:
                _assert_in_scope(
                    ctx,
                    Path(default_path),
                    thread_id=thread_id,
                )
        try:
            if sys.platform.startswith("win"):
                path = _pick_directory_windows(default_path)
            elif sys.platform == "darwin":
                path = _pick_directory_macos(default_path)
            else:
                path = _pick_directory_tk(default_path)
        except Exception as exc:  # pragma: no cover - depends on local GUI
            return {
                "success": False,
                "path": None,
                "canceled": False,
                "error": str(exc),
            }
        if not path:
            return {"success": False, "path": None, "canceled": True, "error": None}
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            path = str(
                _assert_in_scope(
                    ctx,
                    Path(path),
                    thread_id=thread_id,
                )
            )
        return {"success": True, "path": path, "canceled": False, "error": None}


def _register_fs_import_route(router: Any, ctx: _FsContext) -> None:
    @router.post(
        "/api/fs/import-directory",
        response_model=FsImportDirectoryResponse,
    )
    async def api_fs_import_directory(
        request: Request,
        files: list[UploadFile] = File(...),  # noqa: B008
        relative_paths: list[str] = Form(default=[]),  # noqa: B008
        thread_id: str | None = Form(default=None),  # noqa: B008
        workspace_path: str | None = Form(default=None),  # noqa: B008
    ) -> dict[str, Any]:
        from runtime.platform.process.paths import app_paths

        if not files:
            raise HTTPException(400, "files are required")
        max_files = max(1, int(os.environ.get("ECHO_FS_IMPORT_MAX_FILES", "1000")))
        max_bytes = max(
            1,
            int(os.environ.get("ECHO_FS_IMPORT_MAX_BYTES", str(100 * 1024 * 1024))),
        )
        if len(files) > max_files:
            raise HTTPException(413, f"too many files; maximum is {max_files}")

        scope_roots: list[Path] = []
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            scope_roots = _require_local_thread_scope(
                ctx,
                request,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
        first_rel = (
            relative_paths[0] if relative_paths else files[0].filename or "imported-workspace"
        )
        first_parts = _safe_relative_parts(first_rel)
        folder_name = first_parts[0] if len(first_parts) > 1 else "imported-workspace"
        slug = re.sub(r"[^A-Za-z0-9._-]+", "-", folder_name).strip(".-") or "workspace"
        if ctx.require_auth and not ctx.allow_local_workspace_access:
            base_root = Path(workspace_path).expanduser() if workspace_path else scope_roots[0]
            base_root = _assert_in_scope(
                ctx,
                base_root,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
            import_root = (
                base_root
                / ".echo"
                / "imports"
                / f"{int(time.time())}-{slug[:48]}-{uuid.uuid4().hex[:8]}"
            )
        else:
            import_root = (
                app_paths().data_dir
                / "imported_workspaces"
                / f"{int(time.time())}-{slug[:48]}-{uuid.uuid4().hex[:8]}"
            )
        await asyncio.to_thread(import_root.mkdir, parents=True, exist_ok=True)

        saved = 0
        total_bytes = 0
        try:
            for index, upload in enumerate(files):
                rel = (
                    relative_paths[index]
                    if index < len(relative_paths)
                    else upload.filename or f"file-{index}"
                )
                parts = _safe_relative_parts(rel)
                if len(parts) > 1:
                    parts = parts[1:]
                if not parts:
                    parts = [Path(upload.filename or f"file-{index}").name]
                target = import_root.joinpath(*parts)
                try:
                    resolved_target = target.resolve(strict=False)
                    resolved_target.relative_to(import_root.resolve())
                except (OSError, ValueError) as exc:
                    raise HTTPException(400, "invalid relative path") from exc
                part_target = target.with_name(f".{target.name}.uploading")
                try:
                    await asyncio.to_thread(target.parent.mkdir, parents=True, exist_ok=True)
                    with part_target.open("wb") as output:
                        while True:
                            chunk = await upload.read(1024 * 1024)
                            if not chunk:
                                break
                            total_bytes += len(chunk)
                            if total_bytes > max_bytes:
                                raise HTTPException(
                                    413,
                                    f"import exceeds maximum size of {max_bytes} bytes",
                                )
                            await asyncio.to_thread(output.write, chunk)
                    await asyncio.to_thread(os.replace, part_target, target)
                except HTTPException:
                    raise
                except OSError as exc:
                    raise HTTPException(
                        500,
                        f"failed to import directory: {exc}",
                    ) from exc
                saved += 1
        except Exception:
            # The directory is newly allocated for this request, so cleanup
            # cannot remove an existing user workspace.  It prevents partial
            # imports from becoming visible after a quota/path failure.
            await asyncio.to_thread(shutil.rmtree, import_root, ignore_errors=True)
            raise

        return {
            "success": True,
            "path": str(import_root),
            "files": saved,
        }


def _register_fs_write_route(router: Any, ctx: _FsContext) -> None:
    @router.post("/api/fs/write", response_model=FsWriteResponse)
    async def api_fs_write(
        request: Request,
        body: dict[str, Any],
    ) -> dict[str, Any]:
        path_value = body.get("path")
        content = body.get("content", "")
        expected_sha256 = body.get("expected_sha256")
        if not isinstance(path_value, str) or not path_value.strip():
            raise HTTPException(400, "path is required")
        if not isinstance(content, str):
            raise HTTPException(400, "content must be a string")
        # Remote-workspace routing: if ``path`` carries a ``workspace_id:``
        # prefix and the workspace exists, write_file via the MountBackend.
        workspace_id, rel_path = _parse_workspace_path(path_value)
        ws = _resolve_remote_workspace(ctx, workspace_id)
        if ws is not None:
            rel_path = _workspace_relative_path(rel_path)
            _check_acl(
                ctx,
                request,
                ws.id,
                write=True,
                body=body,
            )
            if "expected_sha256" in body and expected_sha256 is None:
                raise HTTPException(400, "a complete text snapshot is required")
            create_only = body.get("create_only", False)
            if not isinstance(create_only, bool):
                raise HTTPException(400, "create_only must be a boolean")
            if create_only and expected_sha256 is not None:
                raise HTTPException(400, "create_only and expected_sha256 are mutually exclusive")
            holder_id = body.get("holder_id") if isinstance(body.get("holder_id"), str) else None
            principal = getattr(getattr(request, "state", None), "principal", None)
            principal_actor = getattr(principal, "actor_id", None)
            if principal_actor:
                if holder_id and holder_id != principal_actor:
                    raise HTTPException(403, "holder_id must match the authenticated actor")
                holder_id = principal_actor
            thread_id = body.get("thread_id") if isinstance(body.get("thread_id"), str) else None
            if not rel_path:
                raise HTTPException(400, "file path required")
            backend = _remote_backend_for(ctx, ws)
            if backend is None:
                raise HTTPException(
                    500,
                    {
                        "error": "mount_backend_unavailable",
                        "workspace_id": ws.id,
                        "mount_type": ws.mount_type,
                    },
                )
            payload = content.encode("utf-8")
            try:
                from runtime.platform.process.paths import app_paths
                from runtime.workspace.execution_directory import execution_directory

                probe = execution_directory(ws)
                lock_path = (
                    Path(probe["filesystem_path"]) / rel_path.lstrip("/\\")
                    if probe["ready"]
                    else app_paths().data_dir / "remote-files" / ws.id / rel_path.lstrip("/\\")
                )
                await _write_if_unchanged(
                    backend,
                    rel_path,
                    payload,
                    expected_sha256,
                    lock_path,
                    lambda: _check_lease_conflict_or_acquire(ctx, ws, rel_path, holder_id),
                    create_only=create_only,
                )
            except FileCoordinationConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            except HTTPException:
                raise
            except Exception as exc:  # noqa: BLE001 — backend error
                raise HTTPException(500, f"backend write_file failed: {exc}") from exc
            # Task 6.4: broadcast file_written to the bound cowork group.
            _broadcast_file_written(
                ctx,
                ws.id,
                rel_path,
                holder_id or _extract_user_id(request, body) or "anonymous",
                thread_id,
            )
            return {
                "success": True,
                "path": f"{ws.id}:{rel_path}",
                "bytes": len(payload),
            }
        # Local-path fallback (existing behaviour).
        if "create_only" in body:
            raise HTTPException(400, "create_only requires a registered workspace")
        _assert_local_request_scope(
            ctx,
            request,
            thread_id=(body.get("thread_id") if isinstance(body.get("thread_id"), str) else None),
            workspace_path=(
                body.get("workspace_path") if isinstance(body.get("workspace_path"), str) else None
            ),
        )
        file_path = _assert_in_scope(
            ctx,
            Path(path_value),
            thread_id=body.get("thread_id") if isinstance(body.get("thread_id"), str) else None,
            workspace_path=body.get("workspace_path")
            if isinstance(body.get("workspace_path"), str)
            else None,
        )
        try:

            def write_local():
                with coordinate_file_mutations([file_path]):
                    file_path.parent.mkdir(parents=True, exist_ok=True)
                    current = file_path.read_bytes() if file_path.exists() else b""
                    _assert_expected_content(current, expected_sha256)
                    file_path.write_text(content, encoding="utf-8")

            await asyncio.to_thread(write_local)
        except FileCoordinationConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(
                500,
                f"failed to write file: {exc}",
            ) from exc
        return {
            "success": True,
            "path": str(file_path),
            "bytes": len(content.encode("utf-8")),
        }


def _register_fs_revert_routes(router: Any, ctx: _FsContext) -> None:
    @router.post("/api/fs/revert-diff")
    def api_fs_revert_diff(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        """Reverse-apply a unified diff against the current file contents."""
        path_value = body.get("path")
        diff_text = body.get("diff")
        if not isinstance(path_value, str) or not path_value.strip():
            raise HTTPException(400, "path is required")
        if not isinstance(diff_text, str) or not diff_text.strip():
            raise HTTPException(400, "diff is required")

        thread_id = body.get("thread_id") if isinstance(body.get("thread_id"), str) else None
        workspace_path = (
            body.get("workspace_path") if isinstance(body.get("workspace_path"), str) else None
        )
        _assert_local_request_scope(
            ctx,
            request,
            thread_id=thread_id,
            workspace_path=workspace_path,
        )
        file_path = _assert_in_scope(
            ctx,
            Path(path_value),
            thread_id=thread_id,
            workspace_path=workspace_path,
        )
        if file_path.exists() and not file_path.is_file():
            raise HTTPException(404, f"file not found: {file_path}")

        try:
            with coordinate_file_mutations([file_path]):
                current = (
                    file_path.read_text(encoding="utf-8", errors="replace")
                    if file_path.exists()
                    else ""
                )
                reverted = _reverse_unified_diff(current, diff_text)
                deleted = body.get("delete_empty") is True and reverted == ""
                if deleted:
                    if file_path.exists():
                        file_path.unlink()
                else:
                    file_path.parent.mkdir(parents=True, exist_ok=True)
                    file_path.write_text(reverted, encoding="utf-8")
        except FileCoordinationConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except _DiffFormatError as exc:
            raise HTTPException(400, str(exc)) from exc
        except _DiffApplyConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(500, f"failed to revert file: {exc}") from exc

        return {
            "success": True,
            "reverted": True,
            "path": str(file_path),
            "bytes": len(reverted.encode("utf-8")),
            "deleted": deleted,
        }

    @router.post("/api/fs/revert")
    def api_fs_revert(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        """Revert a file to its last git-committed state.

        Both ``path`` and ``workspace`` (if given) must resolve under
        the allowed fs roots — otherwise this endpoint would let a
        WebSocket client revert files in any directory reachable by
        the server (CVE-class bug).
        """
        path_value = body.get("path")
        workspace = body.get("workspace")
        if not isinstance(path_value, str) or not path_value.strip():
            raise HTTPException(400, "path is required")
        thread_id = body.get("thread_id") if isinstance(body.get("thread_id"), str) else None
        _assert_local_request_scope(
            ctx,
            request,
            thread_id=thread_id,
            workspace_path=workspace if isinstance(workspace, str) else None,
        )
        if (
            ctx.require_auth
            and getattr(getattr(request, "state", None), "principal", None) is not None
        ):
            file_path = _assert_in_scope(
                ctx,
                Path(path_value).expanduser(),
                thread_id=thread_id,
                workspace_path=workspace if isinstance(workspace, str) else None,
            )
        else:
            file_path = _assert_within_allowed_roots(Path(path_value).expanduser())
        if workspace:
            if not isinstance(workspace, str):
                raise HTTPException(400, "workspace must be a string")
            if (
                ctx.require_auth
                and getattr(getattr(request, "state", None), "principal", None) is not None
            ):
                cwd_path = _assert_in_scope(
                    ctx,
                    Path(workspace).expanduser(),
                    thread_id=thread_id,
                    workspace_path=workspace,
                )
            else:
                cwd_path = _assert_within_allowed_roots(Path(workspace).expanduser())
        else:
            cwd_path = _assert_within_allowed_roots(file_path.parent)
        # The file must live under the chosen cwd so that ``git
        # checkout -- <file>`` can only affect the asserted workspace.
        try:
            file_path.relative_to(cwd_path)
        except ValueError:
            raise HTTPException(
                400,
                f"path {file_path} is not inside workspace {cwd_path}",
            ) from None
        try:
            with coordinate_file_mutations([file_path]):
                proc = subprocess.run(
                    ["git", "checkout", "--", str(file_path)],
                    capture_output=True,
                    text=True,
                    cwd=str(cwd_path),
                    timeout=10.0,
                    shell=False,
                )
            if proc.returncode != 0:
                raise HTTPException(500, f"git checkout failed: {proc.stderr.strip()}")
            return {"reverted": True, "path": str(file_path)}
        except FileCoordinationConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except FileNotFoundError:
            raise HTTPException(503, "git not found") from None
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "git checkout timed out") from None


def _register_git_status_route(router: Any, ctx: _FsContext) -> None:
    @router.get("/api/git/status")
    def api_git_status(
        request: Request,
        path: str = Query(default="."),
        thread_id: str | None = Query(default=None),
        workspace_path: str | None = Query(default=None),
    ) -> dict[str, Any]:
        """Run git status --porcelain in the given directory."""
        candidate = (
            Path(workspace_path).expanduser()
            if path in {"", "."} and workspace_path
            else Path(path).expanduser()
        )
        if ctx.require_auth:
            _assert_local_request_scope(
                ctx,
                request,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
            root = _assert_in_scope(
                ctx,
                candidate,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
        else:
            root = _assert_within_allowed_roots(candidate)
        if not root.is_dir():
            raise HTTPException(404, f"directory not found: {root}")
        try:
            proc = subprocess.run(
                ["git", "status", "--porcelain=v1", "--branch"],
                capture_output=True,
                text=True,
                cwd=str(root),
                timeout=10.0,
            )
            if proc.returncode != 0:
                return {"branch": "", "files": [], "error": proc.stderr.strip()}
        except FileNotFoundError:
            return {"branch": "", "files": [], "error": "git not found"}
        except subprocess.TimeoutExpired:
            return {"branch": "", "files": [], "error": "timeout"}

        branch = ""
        files: list[dict[str, str]] = []
        for line in proc.stdout.splitlines():
            if line.startswith("## "):
                branch = line[3:].split("...")[0]
                continue
            if len(line) < 4:
                continue
            xy = line[:2]
            file_path = line[3:].strip()
            status = "M"
            if "A" in xy or "?" in xy:
                status = "A"
            elif "D" in xy:
                status = "D"
            elif "R" in xy:
                status = "R"
            files.append({"path": file_path, "status": status})
        return {"branch": branch, "files": files}


def _register_git_summary_route(router: Any, ctx: _FsContext) -> None:
    @router.get("/api/git/summary")
    def api_git_summary(
        request: Request,
        path: str = Query(default="."),
        thread_id: str | None = Query(default=None),
        workspace_path: str | None = Query(default=None),
    ) -> dict[str, Any]:
        """Aggregate the numbers an always-visible workspace note needs.

        ``/api/git/status`` answers "which files moved?"; this answers "how
        much moved, and where does the branch stand?" in one round-trip, so a
        badge that polls it stays cheap: branch, dirty-file count, ahead /
        behind against upstream, and added / removed line totals versus HEAD.

        Untracked files are counted in ``changed_files`` but can never
        contribute line totals — ``git diff`` does not see them. They are
        therefore reported separately as ``untracked_files``, which is what
        lets a caller tell "nothing changed" apart from "nothing *tracked*
        changed, but N new files appeared" instead of reading a bare zero.
        ``diff_error`` is reserved for ``git diff`` failing outright.
        """
        candidate = (
            Path(workspace_path).expanduser()
            if path in {"", "."} and workspace_path
            else Path(path).expanduser()
        )
        if ctx.require_auth:
            _assert_local_request_scope(
                ctx,
                request,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
            root = _assert_in_scope(
                ctx,
                candidate,
                thread_id=thread_id,
                workspace_path=workspace_path,
            )
        else:
            root = _assert_within_allowed_roots(candidate)
        if not root.is_dir():
            raise HTTPException(404, f"directory not found: {root}")

        def run_git(
            args: list[str],
            timeout: float,
        ) -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                ["git", *args],
                capture_output=True,
                text=True,
                cwd=str(root),
                timeout=timeout,
                check=False,
                shell=False,
            )

        try:
            status_proc = run_git(["status", "--porcelain=v1", "--branch"], 10.0)
        except FileNotFoundError:
            return _empty_git_summary("git not found")
        except subprocess.TimeoutExpired:
            return _empty_git_summary("git status timed out")
        if status_proc.returncode != 0:
            return _empty_git_summary(status_proc.stderr.strip() or "git status failed")

        branch = ""
        upstream: str | None = None
        ahead = 0
        behind = 0
        detached = False
        changed_files = 0
        untracked_files = 0
        for line in status_proc.stdout.splitlines():
            if line.startswith("## "):
                branch, upstream, ahead, behind, detached = _parse_git_branch_line(line[3:])
                continue
            if len(line) < 4:
                continue
            changed_files += 1
            if line.startswith("??"):
                untracked_files += 1

        try:
            worktree = _is_linked_worktree(root, run_git)
        except (FileNotFoundError, subprocess.TimeoutExpired):
            worktree = False

        added = 0
        removed = 0
        diff_error: str | None = None
        for diff_args in (["diff", "--numstat", "HEAD"], ["diff", "--numstat"]):
            try:
                diff_proc = run_git(diff_args, 15.0)
            except FileNotFoundError:
                diff_error = "git not found"
                break
            except subprocess.TimeoutExpired:
                diff_error = "git diff timed out"
                break
            if diff_proc.returncode != 0:
                # Unborn HEAD (no commits yet) — retry against the index.
                diff_error = diff_proc.stderr.strip() or "git diff failed"
                continue
            diff_error = None
            for line in diff_proc.stdout.splitlines():
                columns = line.split("\t")
                if len(columns) < 3:
                    continue
                # Binary files report ``-`` where a line count would go.
                if columns[0].isdigit():
                    added += int(columns[0])
                if columns[1].isdigit():
                    removed += int(columns[1])
            break

        return {
            "branch": branch,
            "upstream": upstream,
            "ahead": ahead,
            "behind": behind,
            "detached": detached,
            "worktree": worktree,
            "changed_files": changed_files,
            "untracked_files": untracked_files,
            "added": added,
            "removed": removed,
            "error": None,
            "diff_error": diff_error,
        }


def register_endpoints(router: Any, ctx: _FsContext) -> None:
    from ._fs_file_preview import register_file_preview_endpoint
    from ._fs_file_reads import register_file_read_endpoints

    register_file_read_endpoints(router, ctx)
    register_file_preview_endpoint(router, ctx)
    _register_fs_discovery_routes(router, ctx)
    _register_fs_import_route(router, ctx)
    _register_fs_write_route(router, ctx)
    _register_fs_revert_routes(router, ctx)
    _register_git_status_route(router, ctx)
    _register_git_summary_route(router, ctx)
