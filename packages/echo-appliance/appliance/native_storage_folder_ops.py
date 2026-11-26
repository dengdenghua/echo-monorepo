"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import contextlib
import json
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from appliance import native_storage as _ns
from appliance.omv_protocol import (
    SHARED_FOLDER_DELETE_PLAN_SCHEMA,
    SHARED_FOLDER_DETACH_PLAN_SCHEMA,
    SHARED_FOLDER_RENAME_PLAN_SCHEMA,
    validate_shared_folder_delete_desired,
    validate_shared_folder_detach_desired,
    validate_shared_folder_rename_desired,
)


def _registry_load(*, strict: bool = False) -> list[dict[str, Any]]:
    try:
        with open(_ns._NATIVE_SHARE_REGISTRY, encoding="utf-8") as handle:
            payload = json.load(handle)
    except FileNotFoundError:
        return []
    except (OSError, json.JSONDecodeError) as exc:
        if strict:
            raise OSError("native shared-folder registry is unreadable") from exc
        return []
    if not isinstance(payload, list) or any(not isinstance(entry, dict) for entry in payload):
        if strict:
            raise OSError("native shared-folder registry has an invalid shape")
        return []
    return payload


def _registry_save(entries: list[dict[str, Any]]) -> None:
    _ns._NATIVE_SHARE_REGISTRY.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = _ns.tempfile.mkstemp(
        prefix=f".{_ns._NATIVE_SHARE_REGISTRY.name}.",
        suffix=".tmp",
        dir=_ns._NATIVE_SHARE_REGISTRY.parent,
    )
    temporary = Path(temporary_name)
    try:
        _ns._make_private(descriptor, temporary)
        with _ns.os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            descriptor = -1
            json.dump(entries, handle, ensure_ascii=False, indent=1)
            handle.flush()
            _ns.os.fsync(handle.fileno())
        _ns.os.replace(temporary, _ns._NATIVE_SHARE_REGISTRY)
        with contextlib.suppress(OSError):
            directory_fd = _ns.os.open(_ns._NATIVE_SHARE_REGISTRY.parent, _ns.os.O_RDONLY)
            try:
                _ns.os.fsync(directory_fd)
            finally:
                _ns.os.close(directory_fd)
    finally:
        if descriptor >= 0:
            _ns.os.close(descriptor)
        with contextlib.suppress(FileNotFoundError):
            temporary.unlink()


def _read_regular_text(path: Path, *, missing_ok: bool = False) -> str | None:
    """Read a managed file without following a final-component symlink."""
    try:
        info = path.lstat()
    except FileNotFoundError:
        if missing_ok:
            return None
        raise
    if not _ns.stat_module.S_ISREG(info.st_mode):
        raise OSError(f"managed file is not a regular file: {path}")
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        raise OSError(f"managed file is unreadable: {path}") from exc


def _atomic_text_save(path: Path, content: str, *, mode: int) -> None:
    """Atomically replace a small root-managed UTF-8 configuration file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = _ns.tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
    )
    temporary = Path(temporary_name)
    try:
        fchmod = getattr(_ns.os, "fchmod", None)
        if callable(fchmod):
            fchmod(descriptor, mode)
        else:  # pragma: no cover - exercised by the Windows CI job
            temporary.chmod(mode)
        with _ns.os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            descriptor = -1
            handle.write(content)
            handle.flush()
            _ns.os.fsync(handle.fileno())
        _ns.os.replace(temporary, path)
        with contextlib.suppress(OSError):
            directory_fd = _ns.os.open(path.parent, _ns.os.O_RDONLY)
            try:
                _ns.os.fsync(directory_fd)
            finally:
                _ns.os.close(directory_fd)
    finally:
        if descriptor >= 0:
            _ns.os.close(descriptor)
        with contextlib.suppress(FileNotFoundError):
            temporary.unlink()


def _restore_managed_text(path: Path, content: str | None, *, mode: int) -> None:
    if content is None:
        with contextlib.suppress(FileNotFoundError):
            path.unlink()
        return
    _ns._atomic_text_save(path, content, mode=mode)


def _make_private(descriptor: int, path: Path) -> None:
    fchmod = getattr(_ns.os, "fchmod", None)
    if callable(fchmod):
        fchmod(descriptor, 0o600)
    else:  # pragma: no cover - exercised by the Windows CI job
        path.chmod(0o600)


@contextmanager
def _registry_transaction() -> Iterator[None]:
    """Serialize registry and directory state changes across threads/processes."""
    with _ns._REGISTRY_THREAD_LOCK:
        _ns._NATIVE_SHARE_REGISTRY.parent.mkdir(parents=True, exist_ok=True)
        lock_path = _ns._NATIVE_SHARE_REGISTRY.with_name(f".{_ns._NATIVE_SHARE_REGISTRY.name}.lock")
        flags = _ns.os.O_RDWR | _ns.os.O_CREAT
        if hasattr(_ns.os, "O_CLOEXEC"):
            flags |= _ns.os.O_CLOEXEC
        if hasattr(_ns.os, "O_NOFOLLOW"):
            flags |= _ns.os.O_NOFOLLOW
        descriptor = _ns.os.open(lock_path, flags, 0o600)
        try:
            info = _ns.os.fstat(descriptor)
            if not _ns.stat_module.S_ISREG(info.st_mode):
                raise OSError("native shared-folder lock is not a regular file")
            _ns._make_private(descriptor, lock_path)
            try:
                import fcntl
            except ImportError:  # pragma: no cover - Windows tests use the thread lock
                fcntl = None  # type: ignore[assignment]
            if fcntl is not None:
                fcntl.flock(descriptor, fcntl.LOCK_EX)
            yield
        finally:
            _ns.os.close(descriptor)


def _shared_folder_detach_dependencies(
    entry: dict[str, Any],
) -> tuple[bool, list[dict[str, Any]], dict[str, Any] | None, dict[str, Any] | None]:
    """Return live dependent shares that must be removed before detaching."""
    smb_present = _ns._smb_usershare_info(str(entry["name"])) is not None
    nfs_entries = [
        item
        for item in _ns._nfs_exports_load(strict=True, allow_unmounted=True)
        if item.get("sharedFolderRef") == entry.get("uuid")
    ]
    time_machine = _ns.native_time_machine.dependency_for(str(entry["uuid"]))
    dlna = _ns.native_dlna.dependency_for(str(entry["uuid"]))
    return smb_present, nfs_entries, time_machine, dlna


def _build_shared_folder_rename_plan(desired: dict[str, Any]) -> dict[str, Any]:
    """Build a same-volume rename plan without changing the share identity."""
    registry = _ns._registry_load(strict=True)
    matches = [
        entry for entry in registry if _ns._registered_uuid(entry) == desired["sharedFolderRef"]
    ]
    if not matches:
        raise ValueError("sharedFolderRef does not match any native shared folder")
    if len(matches) != 1:
        raise OSError("native shared-folder registry contains duplicate UUIDs")
    entry = matches[0]
    source = _ns._native_folder_path(entry)
    group_gid = _ns._users_group_gid()
    if not _ns._verify_shared_folder(source, group_gid) or not _ns._verify_shared_folder_storage(
        source, entry
    ):
        raise OSError("registered shared folder has unsafe owner, group, mode, or kind")

    old_name = _ns._registered_relative_name(entry, strict=True)
    assert old_name is not None
    target = source.parent / desired["name"]
    target_state = _ns._target_state(target)
    if desired["name"] == old_name:
        operation = "none"
    else:
        operation = "rename"
        if target_state["kind"] != "absent":
            raise ValueError("shared folder rename target already exists")

    smb_present, nfs_entries, time_machine, dlna = _ns._shared_folder_detach_dependencies(entry)
    if operation != "none":
        if smb_present:
            raise ValueError("disable the SMB share before renaming this folder")
        if nfs_entries:
            raise ValueError("remove the NFS rule before renaming this folder")
        if time_machine is not None:
            raise ValueError("disable Time Machine before renaming this folder")
        if dlna is not None:
            raise ValueError("disable DLNA before renaming this folder")

    base_revision = _ns._canonical_hash(
        {
            "registry": registry,
            "folder": {
                "uuid": entry["uuid"],
                "name": old_name,
                "state": _ns._target_state(source),
            },
            "target": {"name": desired["name"], "state": target_state},
            "smb": smb_present,
            "nfs": nfs_entries,
            "timeMachine": time_machine,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": SHARED_FOLDER_RENAME_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": operation,
        }
    )
    return {
        "schema": SHARED_FOLDER_RENAME_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation != "none",
        "shareUuid": entry["uuid"],
        "sharedFolder": _ns._public_shared_folder_entry(entry),
        "desired": desired,
        "changes": (
            []
            if operation == "none"
            else [{"field": "name", "before": old_name, "after": desired["name"]}]
        ),
        "safety": {
            "filesystem": "sameMountedWritableVolume",
            "data": "preserved",
            "identity": "uuidPreserved",
            "acl": "preservedWithDirectory",
            "dependentShares": "mustBeAbsent",
            "rollback": "directoryAndRegistry",
        },
        "source": "native",
    }


def plan_shared_folder_rename(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview a data-preserving rename of one registered shared folder."""
    desired = validate_shared_folder_rename_desired(dict(desired_state))
    with _ns._registry_transaction():
        return _ns._build_shared_folder_rename_plan(desired)


def apply_shared_folder_rename(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Rename one directory and its registry row, rolling both back together."""
    desired = validate_shared_folder_rename_desired(dict(desired_state))
    with _ns._registry_transaction():
        plan = _ns._build_shared_folder_rename_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("shared folder rename plan is stale; preview the change again")

        entry = _ns._resolve_shared_folder(desired["sharedFolderRef"])
        source = _ns._native_folder_path(entry)
        if plan["operation"] == "none":
            if not _ns._verify_shared_folder(
                source, _ns._users_group_gid()
            ) or not _ns._verify_shared_folder_storage(source, entry):
                raise OSError("registered shared folder has unsafe owner, group, mode, or kind")
            return {
                **plan,
                "applied": False,
                "verified": True,
                "dataPreserved": True,
                "sharedFolder": _ns._public_shared_folder_entry(entry),
            }

        target = source.parent / desired["name"]
        registry = _ns._registry_load(strict=True)
        original_registry = list(registry)
        entry_index = next(
            (
                index
                for index, item in enumerate(registry)
                if _ns._registered_uuid(item) == desired["sharedFolderRef"]
            ),
            None,
        )
        if entry_index is None:
            raise ValueError("shared folder registry changed during apply; preview again")
        updated = {
            **registry[entry_index],
            "name": desired["name"],
            "relativePath": desired["name"],
        }
        registry[entry_index] = updated
        renamed = False
        try:
            source.rename(target)
            renamed = True
            if (
                _ns._target_state(source)["kind"] != "absent"
                or not _ns._verify_shared_folder(target, _ns._users_group_gid())
                or not _ns._verify_shared_folder_storage(target, updated)
            ):
                raise OSError("shared folder directory rename was not verified")
            _ns._registry_save(registry)
            observed = _ns._resolve_shared_folder(desired["sharedFolderRef"])
            if (
                _ns._registered_relative_name(observed, strict=True) != desired["name"]
                or _ns._native_folder_path(observed) != target
            ):
                raise OSError("shared folder registry rename was not verified")
        except Exception as exc:
            try:
                if renamed:
                    if _ns._target_state(source)["kind"] != "absent":
                        raise OSError("shared folder rename rollback source is occupied")
                    target.rename(source)
                    if not _ns._verify_shared_folder(
                        source, _ns._users_group_gid()
                    ) or not _ns._verify_shared_folder_storage(source, entry):
                        raise OSError("shared folder directory rename rollback was not verified")
                _ns._registry_save(original_registry)
                if _ns._registry_load(strict=True) != original_registry:
                    raise OSError("shared folder registry rename rollback was not verified")
            except Exception as rollback_exc:
                raise OSError(
                    "shared folder rename failed and rollback also failed; inspect the share"
                ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("shared folder rename failed") from exc

        return {
            **plan,
            "applied": True,
            "verified": True,
            "dataPreserved": True,
            "sharedFolder": _ns._public_shared_folder_entry(updated),
        }


def _build_shared_folder_detach_plan(desired: dict[str, Any]) -> dict[str, Any]:
    registry = _ns._registry_load(strict=True)
    matches = [
        entry for entry in registry if _ns._registered_uuid(entry) == desired["sharedFolderRef"]
    ]
    if not matches:
        raise ValueError("sharedFolderRef does not match any native shared folder")
    if len(matches) != 1:
        raise OSError("native shared-folder registry contains duplicate UUIDs")
    entry = matches[0]
    # Resolve and validate registry metadata, but never remove or rename the
    # directory.  Detaching is registry-only, so it remains possible while a
    # data volume is temporarily unavailable.
    path = _ns._native_registered_path(entry)
    folder_status = _ns._native_registered_folder_status(entry)
    smb_present, nfs_entries, time_machine, dlna = _ns._shared_folder_detach_dependencies(entry)
    if smb_present:
        raise ValueError("disable the SMB share before detaching this folder")
    if nfs_entries:
        raise ValueError("remove the NFS rule before detaching this folder")
    if time_machine is not None:
        raise ValueError("disable Time Machine before detaching this folder")
    if dlna is not None:
        raise ValueError("disable DLNA before detaching this folder")
    base_revision = _ns._canonical_hash(
        {
            "registry": registry,
            "folder": {
                "uuid": entry["uuid"],
                "name": entry["name"],
                "path": str(path),
            },
            "status": folder_status,
            "smb": smb_present,
            "nfs": nfs_entries,
            "timeMachine": time_machine,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": SHARED_FOLDER_DETACH_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
        }
    )
    shared_folder = _ns._public_shared_folder_entry(entry)
    shared_folder["status"] = folder_status
    return {
        "schema": SHARED_FOLDER_DETACH_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": "remove",
        "requiresApproval": True,
        "shareUuid": entry["uuid"],
        "sharedFolder": shared_folder,
        "desired": desired,
        "changes": [
            {
                "field": "registration",
                "before": "managed",
                "after": "detached",
            }
        ],
        "safety": {
            "data": "preserved",
            "directory": "neverDeleted",
            "dependentShares": "mustBeAbsent",
            "acl": "untouched",
            "rollback": "registryOnly",
            "mount": "notRequiredForDetach",
        },
        "source": "native",
    }


def plan_shared_folder_detach(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview unregistering a native folder while preserving all data."""
    desired = validate_shared_folder_detach_desired(dict(desired_state))
    with _ns._registry_transaction():
        return _ns._build_shared_folder_detach_plan(desired)


def apply_shared_folder_detach(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Remove only the native registry entry; never delete the folder or data."""
    desired = validate_shared_folder_detach_desired(dict(desired_state))
    with _ns._registry_transaction():
        plan = _ns._build_shared_folder_detach_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("shared folder detach plan is stale; preview the change again")
        registry = _ns._registry_load(strict=True)
        original_registry = list(registry)
        wanted = [
            entry for entry in registry if _ns._registered_uuid(entry) != desired["sharedFolderRef"]
        ]
        if len(wanted) == len(registry):
            raise ValueError("sharedFolderRef does not match any native shared folder")
        try:
            _ns._registry_save(wanted)
            if any(
                _ns._registered_uuid(entry) == desired["sharedFolderRef"]
                for entry in _ns._registry_load(strict=True)
            ):
                raise OSError("shared folder registry detach was not verified")
        except Exception as exc:
            try:
                _ns._registry_save(original_registry)
                if _ns._registry_load(strict=True) != original_registry:
                    raise OSError("shared folder registry rollback was not verified")
            except Exception as rollback_exc:
                raise OSError(
                    "shared folder detach failed and registry rollback also failed"
                ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("shared folder detach failed") from exc
        return {
            **plan,
            "applied": True,
            "verified": True,
            "dataPreserved": True,
        }


def _directory_is_empty(path: Path) -> bool:
    """Check one directory without traversing or following its children."""
    try:
        with _ns.os.scandir(path) as entries:
            return next(entries, None) is None
    except FileNotFoundError as exc:
        raise ValueError("shared folder directory does not exist on the host") from exc
    except NotADirectoryError as exc:
        raise OSError("registered shared folder is not a directory") from exc
    except OSError as exc:
        raise OSError("shared folder directory cannot be inspected") from exc


def _restore_deleted_shared_folder(path: Path, group_gid: int, storage_kind: str) -> None:
    """Recreate the known empty 2770/users directory during a failed delete."""
    created = False
    try:
        _ns._create_shared_folder_storage(path, storage_kind)
        created = True
        _ns._configure_shared_folder(path, group_gid)
        if (
            not _ns._verify_shared_folder(path, group_gid)
            or (storage_kind == "btrfsSubvolume" and not _ns._verify_btrfs_subvolume(path))
            or not _ns._directory_is_empty(path)
        ):
            raise OSError("restored shared folder directory did not pass verification")
    except Exception:
        if created:
            with contextlib.suppress(OSError):
                _ns._delete_shared_folder_storage(path, storage_kind)
        raise


def _build_shared_folder_delete_plan(desired: dict[str, Any]) -> dict[str, Any]:
    """Build a destructive plan that can only remove an empty native folder."""
    registry = _ns._registry_load(strict=True)
    matches = [
        entry for entry in registry if _ns._registered_uuid(entry) == desired["sharedFolderRef"]
    ]
    if not matches:
        raise ValueError("sharedFolderRef does not match any native shared folder")
    if len(matches) != 1:
        raise OSError("native shared-folder registry contains duplicate UUIDs")
    entry = matches[0]
    path = _ns._native_folder_path(entry)
    group_gid = _ns._users_group_gid()
    storage_kind = _ns._registered_storage_kind(entry)
    if not _ns._verify_shared_folder(path, group_gid) or not _ns._verify_shared_folder_storage(
        path, entry
    ):
        raise OSError("registered shared folder has unsafe owner, group, mode, or kind")
    if not _ns._directory_is_empty(path):
        raise ValueError(
            "shared folder directory is not empty; only empty directories can be deleted"
        )

    smb_present, nfs_entries, time_machine, dlna = _ns._shared_folder_detach_dependencies(entry)
    if smb_present:
        raise ValueError("disable the SMB share before deleting this folder")
    if nfs_entries:
        raise ValueError("remove the NFS rule before deleting this folder")
    if time_machine is not None:
        raise ValueError("disable Time Machine before deleting this folder")
    if dlna is not None:
        raise ValueError("disable DLNA before deleting this folder")

    target_state = _ns._target_state(path)
    base_revision = _ns._canonical_hash(
        {
            "registry": registry,
            "folder": {
                "uuid": entry["uuid"],
                "name": entry["name"],
                "path": str(path),
                "storageKind": storage_kind,
            },
            "target": target_state,
            "empty": True,
            "smb": smb_present,
            "nfs": nfs_entries,
            "timeMachine": time_machine,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": SHARED_FOLDER_DELETE_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
        }
    )
    shared_folder = _ns._public_shared_folder_entry(entry)
    return {
        "schema": SHARED_FOLDER_DELETE_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": "remove",
        "requiresApproval": True,
        "shareUuid": entry["uuid"],
        "sharedFolder": shared_folder,
        "desired": desired,
        "changes": [
            {"field": "directory", "before": "empty", "after": "deleted"},
            {"field": "registration", "before": "managed", "after": "removed"},
        ],
        "safety": {
            "data": "emptyDirectoryOnly",
            "directory": "deleted",
            "storageKind": storage_kind,
            "dependentShares": "mustBeAbsent",
            "recursive": "never",
            "mount": "mountedWritableOnly",
            "rollback": "registryAndEmptyDirectory",
        },
        "source": "native",
    }


def plan_shared_folder_delete(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview deletion of one registered empty shared-folder directory."""
    desired = validate_shared_folder_delete_desired(dict(desired_state))
    with _ns._registry_transaction():
        return _ns._build_shared_folder_delete_plan(desired)


def apply_shared_folder_delete(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Delete only an empty native folder and its registration, with rollback."""
    desired = validate_shared_folder_delete_desired(dict(desired_state))
    with _ns._registry_transaction():
        plan = _ns._build_shared_folder_delete_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("shared folder delete plan is stale; preview the change again")

        entry = _ns._resolve_shared_folder(desired["sharedFolderRef"])
        path = _ns._native_folder_path(entry)
        group_gid = _ns._users_group_gid()
        storage_kind = _ns._registered_storage_kind(entry)
        if not _ns._verify_shared_folder(path, group_gid) or not _ns._verify_shared_folder_storage(
            path, entry
        ):
            raise OSError("registered shared folder has unsafe owner, group, mode, or kind")
        if not _ns._directory_is_empty(path):
            raise ValueError(
                "shared folder directory is not empty; only empty directories can be deleted"
            )

        registry = _ns._registry_load(strict=True)
        original_registry = list(registry)
        wanted = [
            item for item in registry if _ns._registered_uuid(item) != desired["sharedFolderRef"]
        ]
        if len(wanted) == len(registry):
            raise ValueError("sharedFolderRef does not match any native shared folder")

        removed_directory = False
        try:
            _ns._registry_save(wanted)
            if any(
                _ns._registered_uuid(item) == desired["sharedFolderRef"]
                for item in _ns._registry_load(strict=True)
            ):
                raise OSError("shared folder registry delete was not verified")
            _ns._delete_shared_folder_storage(path, storage_kind)
            removed_directory = True
            if _ns._target_state(path)["kind"] != "absent":
                raise OSError("shared folder directory delete was not verified")
        except Exception as exc:
            try:
                if removed_directory:
                    _ns._restore_deleted_shared_folder(path, group_gid, storage_kind)
                _ns._registry_save(original_registry)
                if _ns._registry_load(strict=True) != original_registry:
                    raise OSError("shared folder delete rollback was not verified")
            except Exception as rollback_exc:
                raise OSError(
                    "shared folder delete failed and rollback also failed; inspect the empty share"
                ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("shared folder delete failed") from exc

        return {
            **plan,
            "applied": True,
            "verified": True,
            "directoryDeleted": True,
            "dataDeleted": False,
        }
