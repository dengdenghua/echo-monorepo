"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import uuid as uuid_module
from pathlib import Path
from typing import Any

from appliance import native_storage as _ns
from appliance.omv_protocol import (
    SHARED_FOLDER_DESIRED_SCHEMA,
    validate_devicefile,
    validate_shared_folder_desired,
)


def _filesystem_uuid(devicefile: str, mountpoint: str) -> str:
    """Return a stable native identity when the host has no filesystem UUID."""
    return str(
        uuid_module.uuid5(
            _ns._STORAGE_UUID_NAMESPACE,
            f"echo-filesystem:{devicefile}:{mountpoint}",
        )
    )


def _filesystem_ref(entry: dict[str, Any]) -> str:
    """Project a filesystem UUID without exposing its mountpoint."""
    raw_uuid = entry.get("uuid")
    if isinstance(raw_uuid, str) and raw_uuid:
        return raw_uuid.lower()
    return _ns._filesystem_uuid(
        str(entry.get("devicefile") or ""), str(entry.get("mountpoint") or "")
    )


def _public_devicefile(value: Any) -> str:
    """Keep only canonical device or ZFS dataset identifiers in public rows."""
    if not isinstance(value, str) or not value or any(character < " " for character in value):
        return ""
    if _ns.os.path.normpath(value) != value or ".." in Path(value).parts:
        return ""
    if value.startswith("/dev/"):
        try:
            return validate_devicefile(value)
        except ValueError:
            return ""
    return value if _ns._ZFS_DATASET_PATTERN.fullmatch(value) else ""


def _registered_uuid(entry: dict[str, Any], *, strict: bool = False) -> str | None:
    raw_uuid = entry.get("uuid")
    try:
        parsed = uuid_module.UUID(raw_uuid) if isinstance(raw_uuid, str) else None
        if parsed is None or str(parsed) != raw_uuid.lower():
            raise ValueError
        return str(parsed)
    except (TypeError, ValueError, AttributeError):
        if strict:
            raise OSError("native shared-folder registry contains an invalid UUID") from None
        return None


def _registered_relative_name(entry: dict[str, Any], *, strict: bool = False) -> str | None:
    """Accept only the single portable component created by the native plane."""
    raw_relative = entry.get("relativePath")
    raw_name = entry.get("name")
    candidate = raw_relative if raw_relative is not None else raw_name
    try:
        if not isinstance(candidate, str):
            raise ValueError
        normalized = validate_shared_folder_desired(
            {
                "schema": SHARED_FOLDER_DESIRED_SCHEMA,
                "mountPointRef": "11111111-2222-4333-8444-555555555555",
                "name": candidate,
                "comment": "",
            }
        )["name"]
        if raw_name is not None and raw_name != normalized:
            raise ValueError
        if raw_relative is not None and raw_relative != normalized:
            raise ValueError
        return normalized
    except (TypeError, ValueError, KeyError):
        if strict:
            raise OSError(
                "native shared-folder registry contains an unsafe relative path"
            ) from None
        return None


def _writable_targets() -> dict[str, str]:
    """mountPointRef(uuid) -> dedicated NAS data mount, never the system root."""
    targets: dict[str, str] = {}
    for entry in _ns.filesystems():
        if not _ns._is_native_share_target(entry):
            continue
        mountpoint = str(entry["mountpoint"])
        targets[_ns.volume_uuid(mountpoint)] = mountpoint
    return targets


def _is_native_share_target(entry: dict[str, Any]) -> bool:
    """Only expose mounts below explicit NAS namespaces as write targets.

    ``df`` always includes ``/``. Treating every writable filesystem as a NAS
    volume would therefore let a fresh install create a share on the system
    partition before a data pool is mounted. The allowed namespaces mirror the
    legacy share manager and still cover ZFS datasets mounted below ``/data``
    or ``/fs`` plus conventional removable/server mounts.
    """
    # ``readOnly=False`` is not enough to authorize a write: when findmnt
    # failed the probe layer marks the mount options as unknown.  Treat that
    # explicit uncertainty as non-writable until the kernel reports either
    # ``rw`` or a subsequent inventory refresh succeeds.
    if entry.get("readOnly") or entry.get("mountOptionsKnown") is False:
        return False
    return _ns._native_data_mountpoint(entry.get("mountpoint"))


def _share_uuid(volume_ref: str, name: str) -> str:
    return str(uuid_module.uuid5(_ns._STORAGE_UUID_NAMESPACE, f"echo-share:{volume_ref}:{name}"))


def _smb_share_uuid(folder_ref: str) -> str:
    """Return the stable public identity for the usershare of one folder."""
    return str(uuid_module.uuid5(_ns._STORAGE_UUID_NAMESPACE, f"echo-smb:{folder_ref}"))


def _target_state(path: Path) -> dict[str, Any]:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return {"kind": "absent"}
    return {
        "kind": "directory" if _ns.stat_module.S_ISDIR(info.st_mode) else "other",
        "mode": info.st_mode & 0o7777,
        "uid": info.st_uid,
        "gid": info.st_gid,
    }


def _users_group_gid() -> int:
    try:
        import grp
    except ImportError as exc:  # pragma: no cover - native storage is Unix-only
        raise OSError("native shared-folder creation requires a Unix host") from exc
    try:
        return grp.getgrnam("users").gr_gid
    except KeyError:
        try:
            return grp.getgrgid(100).gr_gid
        except KeyError as exc:
            raise OSError("native shared-folder creation requires the users group") from exc


def _configure_shared_folder(path: Path, group_gid: int) -> None:
    flags = _ns.os.O_RDONLY
    if hasattr(_ns.os, "O_CLOEXEC"):
        flags |= _ns.os.O_CLOEXEC
    if hasattr(_ns.os, "O_DIRECTORY"):
        flags |= _ns.os.O_DIRECTORY
    if hasattr(_ns.os, "O_NOFOLLOW"):
        flags |= _ns.os.O_NOFOLLOW
    descriptor = _ns.os.open(path, flags)
    try:
        _ns.os.fchown(descriptor, 0, group_gid)
        _ns.os.fchmod(descriptor, 0o2770)  # nosec B103 - setgid + 0770: group-scoped share directory, stricter than 0755 (no other/world access)
    finally:
        _ns.os.close(descriptor)


def _verify_shared_folder(path: Path, group_gid: int) -> bool:
    flags = _ns.os.O_RDONLY
    if hasattr(_ns.os, "O_CLOEXEC"):
        flags |= _ns.os.O_CLOEXEC
    if hasattr(_ns.os, "O_DIRECTORY"):
        flags |= _ns.os.O_DIRECTORY
    if hasattr(_ns.os, "O_NOFOLLOW"):
        flags |= _ns.os.O_NOFOLLOW
    try:
        descriptor = _ns.os.open(path, flags)
    except OSError:
        return False
    try:
        info = _ns.os.fstat(descriptor)
        return (
            _ns.stat_module.S_ISDIR(info.st_mode)
            and (info.st_mode & 0o7777) == 0o2770
            and info.st_uid == 0
            and info.st_gid == group_gid
        )
    finally:
        _ns.os.close(descriptor)


def _registry_folder_entry(
    *,
    volume_ref: str,
    volume_path: str,
    name: str,
    comment: str,
    storage_kind: str = "directory",
) -> dict[str, Any]:
    return {
        "uuid": _ns._share_uuid(volume_ref, name),
        "name": name,
        "comment": comment,
        "relativePath": name,
        "device": next(
            (e["devicefile"] for e in _ns.filesystems() if e["mountpoint"] == volume_path),
            volume_ref,
        ),
        "volumePath": volume_path,
        "mountPointRef": volume_ref,
        "storageKind": storage_kind,
        "createdAt": _ns._now(),
    }


def _registered_storage_kind(entry: dict[str, Any]) -> str:
    """Return the creation kind without upgrading legacy directories."""
    value = entry.get("storageKind", "directory")
    if value not in {"directory", "btrfsSubvolume"}:
        raise OSError("native shared-folder registry contains an invalid storage kind")
    return str(value)


def _verify_btrfs_subvolume(path: Path) -> bool:
    try:
        _ns._run_read_checked("btrfs", "subvolume", "show", str(path), timeout=15.0)
    except OSError:
        return False
    return True


def _verify_shared_folder_storage(path: Path, entry: dict[str, Any]) -> bool:
    storage_kind = _ns._registered_storage_kind(entry)
    return storage_kind == "directory" or _ns._verify_btrfs_subvolume(path)


def _create_shared_folder_storage(path: Path, storage_kind: str) -> None:
    if storage_kind == "directory":
        path.mkdir(mode=0o2770, exist_ok=False)
        return
    if storage_kind != "btrfsSubvolume":
        raise OSError("unsupported shared-folder storage kind")
    try:
        _ns._run_write("btrfs", "subvolume", "create", str(path))
    except OSError:
        # A client timeout may happen after the kernel accepted the command.
        # Reconcile the exact target before deciding whether rollback owns it.
        if _ns._target_state(path)["kind"] == "directory" and _ns._verify_btrfs_subvolume(path):
            return
        raise


def _delete_shared_folder_storage(path: Path, storage_kind: str) -> None:
    if storage_kind == "directory":
        path.rmdir()
        return
    if storage_kind != "btrfsSubvolume":
        raise OSError("unsupported shared-folder storage kind")
    try:
        _ns._run_write("btrfs", "subvolume", "delete", str(path))
    except OSError:
        if _ns._target_state(path)["kind"] == "absent":
            return
        raise


def _public_shared_folder_entry(entry: dict[str, Any]) -> dict[str, Any]:
    """Project an internal registry entry into the public sharing contract."""
    folder_uuid = _ns._registered_uuid(entry, strict=True)
    relative_name = _ns._registered_relative_name(entry, strict=True)
    assert folder_uuid is not None
    assert relative_name is not None
    return {
        "uuid": folder_uuid,
        "name": str(entry.get("name") or ""),
        "comment": str(entry.get("comment") or ""),
        "relativePath": relative_name,
        "device": _ns._public_devicefile(entry.get("device")),
        "status": "MOUNTED",
        "inUse": True,
        "snapshotCapable": _ns._registered_storage_kind(entry) == "btrfsSubvolume",
        "supportsAcl": _ns.shutil.which("getfacl") is not None
        and _ns.shutil.which("setfacl") is not None,
    }


def _shared_folder_target_payload(volume_ref: str, volume_path: str) -> dict[str, Any]:
    """Return the public target shape without exposing the host mount path."""
    filesystem = next(
        (
            entry
            for entry in _ns.filesystems()
            if _ns.os.path.normpath(str(entry.get("mountpoint") or ""))
            == _ns.os.path.normpath(volume_path)
        ),
        {},
    )
    raw_label = filesystem.get("label")
    label = raw_label if isinstance(raw_label, str) else Path(volume_path).name
    if any(character < " " for character in label):
        label = ""
    label = label[:256]
    filesystem_uuid = _ns._filesystem_ref(filesystem) if filesystem else None
    return {
        "mountPointRef": volume_ref,
        "filesystemUuid": filesystem_uuid,
        "label": label,
        "type": str(filesystem.get("type") or "")[:64],
        "sizeBytes": max(0, _ns._int(filesystem.get("sizeBytes")) or 0),
        "availableBytes": max(0, _ns._int(filesystem.get("availableBytes")) or 0),
        "readOnly": False,
    }


def _build_shared_folder_plan(desired: dict[str, Any]) -> dict[str, Any]:
    targets = _ns._writable_targets()
    volume_ref = desired["mountPointRef"]
    volume_path = targets.get(volume_ref)
    if volume_path is None:
        raise ValueError("mountPointRef does not match any mounted writable volume")

    registry = _ns._registry_load(strict=True)
    existing = next(
        (
            entry
            for entry in registry
            if entry.get("mountPointRef") == volume_ref and entry.get("name") == desired["name"]
        ),
        None,
    )
    target_dir = Path(volume_path) / desired["name"]
    target_state = _ns._target_state(target_dir)
    target = _ns._shared_folder_target_payload(volume_ref, volume_path)
    storage_kind = "btrfsSubvolume" if target["type"].casefold() == "btrfs" else "directory"
    if existing is None and target_state["kind"] != "absent":
        raise ValueError("shared folder target already exists outside the native registry")
    if existing is not None:
        if target_state["kind"] != "directory":
            raise OSError("native shared-folder registry does not match the filesystem")
        _ns._registered_uuid(existing, strict=True)
        if _ns._registered_relative_name(existing, strict=True) != desired[
            "name"
        ] or _ns.os.path.normpath(str(existing.get("volumePath") or "")) != _ns.os.path.normpath(
            volume_path
        ):
            raise OSError(
                "native shared-folder registry identity does not match the mounted target"
            )
        storage_kind = _ns._registered_storage_kind(existing)
        if not _ns._verify_shared_folder_storage(target_dir, existing):
            raise OSError("native shared-folder storage kind does not match the filesystem")
        existing_comment = existing.get("comment")
        if (
            not isinstance(existing_comment, str)
            or len(existing_comment) > 512
            or any(character < " " for character in existing_comment)
        ):
            raise OSError("native shared-folder registry contains an invalid comment")
    else:
        existing_comment = None
    if storage_kind == "btrfsSubvolume" and _ns.shutil.which("btrfs") is None:
        raise OSError("Btrfs shared-folder management requires the btrfs tool")

    operation = (
        "create"
        if existing is None
        else "update"
        if existing_comment != desired["comment"]
        else "none"
    )
    base_revision = _ns._canonical_hash(
        {
            "volume": volume_ref,
            "filesystem": target,
            "registry": registry,
            "target": target_state,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": _ns.SHARED_FOLDER_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": operation,
        }
    )
    changes = (
        [
            {"field": "name", "before": None, "after": desired["name"]},
            {"field": "comment", "before": None, "after": desired["comment"]},
        ]
        if operation == "create"
        else (
            []
            if operation == "none"
            else [
                {
                    "field": "comment",
                    "before": existing_comment,
                    "after": desired["comment"],
                }
            ]
        )
    )
    return {
        "schema": _ns.SHARED_FOLDER_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation != "none",
        "shareUuid": existing.get("uuid")
        if existing
        else _ns._share_uuid(volume_ref, desired["name"]),
        "target": target,
        "storageKind": storage_kind,
        "desired": desired,
        "changes": changes,
        "safety": {
            "filesystem": "existingMountedWritableOnly",
            "relativePath": "derivedFromPortableName",
            "directoryMode": "2770UsersGroup",
            "storageKind": storage_kind,
            "snapshot": "eligible" if storage_kind == "btrfsSubvolume" else "unsupported",
            "acl": "notManaged",
            "update": "commentOnly",
            "delete": "notManaged",
        },
        "source": "native",
    }


def plan_shared_folder(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview creation or comment-only update on a native writable volume."""
    desired = validate_shared_folder_desired(dict(desired_state))
    with _ns._registry_transaction():
        return _ns._build_shared_folder_plan(desired)


def apply_shared_folder(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Create a directory or atomically update its registry comment."""
    desired = validate_shared_folder_desired(dict(desired_state))
    with _ns._registry_transaction():
        plan = _ns._build_shared_folder_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("shared folder plan is stale; preview the change again")

        group_gid = _ns._users_group_gid()
        volume_path = _ns._writable_targets().get(desired["mountPointRef"])
        if volume_path is None:
            raise ValueError("mountPointRef no longer matches a mounted writable volume")
        target_dir = Path(volume_path) / desired["name"]
        if plan["operation"] == "none":
            existing = next(
                entry
                for entry in _ns._registry_load(strict=True)
                if entry.get("uuid") == plan["shareUuid"]
            )
            if not _ns._verify_shared_folder(
                target_dir, group_gid
            ) or not _ns._verify_shared_folder_storage(target_dir, existing):
                raise OSError("registered shared folder has unsafe owner, group, or mode")
            return {
                **plan,
                "applied": False,
                "verified": True,
                "sharedFolder": _ns._public_shared_folder_entry(existing),
            }

        if plan["operation"] == "update":
            registry = _ns._registry_load(strict=True)
            existing_index = next(
                (
                    index
                    for index, item in enumerate(registry)
                    if item.get("uuid") == plan["shareUuid"]
                ),
                None,
            )
            if existing_index is None:
                raise ValueError("shared folder registry changed during apply; preview again")
            existing = registry[existing_index]
            if not _ns._verify_shared_folder(
                target_dir, group_gid
            ) or not _ns._verify_shared_folder_storage(target_dir, existing):
                raise OSError("registered shared folder has unsafe owner, group, mode, or kind")
            updated = {**existing, "comment": desired["comment"]}
            original_registry = list(registry)
            registry[existing_index] = updated
            try:
                _ns._registry_save(registry)
                observed_registry = _ns._registry_load(strict=True)
                observed = next(
                    (item for item in observed_registry if item.get("uuid") == plan["shareUuid"]),
                    None,
                )
                if observed is None or observed.get("comment") != desired["comment"]:
                    raise OSError("shared folder comment write-back verification failed")
            except Exception as exc:
                try:
                    _ns._registry_save(original_registry)
                    if _ns._registry_load(strict=True) != original_registry:
                        raise OSError("shared folder registry rollback was not verified")
                except Exception as rollback_exc:
                    raise OSError(
                        "shared folder comment update failed and registry rollback also failed"
                    ) from rollback_exc
                if isinstance(exc, (OSError, ValueError)):
                    raise
                raise OSError("shared folder comment update failed") from exc
            return {
                **plan,
                "applied": True,
                "verified": True,
                "sharedFolder": _ns._public_shared_folder_entry(updated),
            }

        created = False
        storage_kind = str(plan["storageKind"])
        try:
            _ns._create_shared_folder_storage(target_dir, storage_kind)
            created = True
            _ns._configure_shared_folder(target_dir, group_gid)
            if not _ns._verify_shared_folder(target_dir, group_gid) or (
                storage_kind == "btrfsSubvolume" and not _ns._verify_btrfs_subvolume(target_dir)
            ):
                raise OSError(
                    "shared folder storage was not created with the planned kind and root:users 2770"
                )

            entry = _ns._registry_folder_entry(
                volume_ref=desired["mountPointRef"],
                volume_path=volume_path,
                name=desired["name"],
                comment=desired["comment"],
                storage_kind=storage_kind,
            )
            registry = _ns._registry_load(strict=True)
            registry = [item for item in registry if item.get("uuid") != entry["uuid"]]
            registry.append(entry)
            _ns._registry_save(registry)
        except Exception:
            if created:
                try:
                    _ns._delete_shared_folder_storage(target_dir, storage_kind)
                except OSError as rollback_exc:
                    raise OSError(
                        "shared folder creation failed and the empty directory could not be rolled back"
                    ) from rollback_exc
            raise
        return {
            **plan,
            "applied": True,
            "verified": True,
            "sharedFolder": _ns._public_shared_folder_entry(entry),
        }
