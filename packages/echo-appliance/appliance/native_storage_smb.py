"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from appliance import native_storage as _ns
from appliance.omv_protocol import (
    SMB_PLAN_SCHEMA,
    validate_smb_desired,
)

_SYSTEM_UID_FLOOR = 1000


def _etc_entries(path: str) -> list[list[str]]:
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            return [line.rstrip("\n").split(":") for line in handle if line.strip()]
    except OSError:
        return []


def _is_visible_nas_user(uid: int) -> bool:
    """Return whether a POSIX uid is safe to expose as a NAS identity."""
    return _SYSTEM_UID_FLOOR <= uid < 65534


def _is_visible_nas_group(name: str, gid: int) -> bool:
    """Keep normal groups visible, plus Debian's shared ``users`` group."""
    return 0 <= gid < 65534 and (gid >= _SYSTEM_UID_FLOOR or name == "users")


def _samba_service_available() -> bool:
    """Report whether the native usershare tool and daemon are installed.

    An empty usershare inventory is a valid initial state.  Using the number
    of existing shares as the service flag makes the first SMB share appear
    disabled and prevents the UI from offering its create action.
    """
    return all(_ns.shutil.which(binary) is not None for binary in ("net", "smbd"))


def _samba_usershares() -> list[dict[str, Any]]:
    out = _ns._run("net", "usershare", "info", "--long", timeout=15.0)
    shares: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None
    for line in (out or "").splitlines():
        line = line.strip()
        if not line:
            continue
        if not line.startswith("[") or not line.endswith("]"):
            if current is not None:
                key, value = _ns._samba_setting(line)
                if not key:
                    continue
                key, value = key.strip(), value.strip()
                if key == "path":
                    current["sharedFolderName"] = value.rstrip("/").split("/")[-1]
                elif key == "comment":
                    current["comment"] = value
                elif key == "usershare_acl":
                    current["readOnly"] = _ns._smb_info_read_only({"usershare_acl": value})
                elif key == "guest_ok":
                    current["guest"] = "yes" if value.casefold() == "y" else "no"
        else:
            current = {
                "uuid": line.strip("[]"),
                "sharedFolderRef": line.strip("[]"),
                "sharedFolderName": "",
                "enabled": True,
                "readOnly": False,
                "guest": "none",
                "browseable": True,
                "recycleBin": False,
                "comment": "",
            }
            shares.append(current)
    return shares


def _samba_setting(line: str) -> tuple[str, str]:
    """Parse both ``key=value`` (Samba's output) and legacy ``key: value``."""
    if "=" in line:
        return line.split("=", 1)
    key, separator, value = line.partition(":")
    return (key, value) if separator else ("", "")


def _nfs_service_available() -> bool:
    return _ns.shutil.which("exportfs") is not None


def _native_nfs_shares() -> list[dict[str, Any]]:
    """Return only Echo-managed NFS rules; never infer ownership of other exports."""
    folders = {
        folder_uuid: entry
        for entry in _ns._registry_load()
        if (folder_uuid := _ns._registered_uuid(entry)) is not None
    }
    result: list[dict[str, Any]] = []
    # Keep stale rules visible while their data volume is offline so the UI
    # can offer the safe removal flow instead of hiding the dependency.
    for entry in _ns._nfs_exports_load(allow_unmounted=True):
        folder = folders.get(entry.get("sharedFolderRef"))
        if folder is None:
            continue
        result.append(
            {
                "uuid": entry["uuid"],
                "sharedFolderRef": entry["sharedFolderRef"],
                "sharedFolderName": folder.get("name", ""),
                "client": entry["client"],
                "options": "ro" if entry["readOnly"] else "rw",
                "comment": entry["comment"],
            }
        )
    return result


def sharing_overview() -> dict[str, Any]:
    """Inventory straight from the host: getent + mounts + Samba usershares.

    Same top-level shape as the OMV bridge inventory, so the account directory
    (Echo 家庭成员 → 存储身份) and the sharing panels keep working without
    OpenMediaVault. System accounts below uid 1000 are infrastructure and are
    never exposed as NAS identities.
    """
    users: list[dict[str, Any]] = []
    for fields in _ns._etc_entries("/etc/passwd"):
        if len(fields) < 6:
            continue
        name, _pw, uid_s, gid_s, gecos, _home = fields[:6]
        uid, gid = _ns._int(uid_s), _ns._int(gid_s)
        if uid is None or gid is None or not _ns._is_visible_nas_user(uid):
            continue
        users.append(
            {
                "name": name,
                "uid": uid,
                "gid": gid,
                "comment": gecos.split(",")[0],
                "groups": [
                    g[0]
                    for g in _ns._etc_entries("/etc/group")
                    if name in (g[3].split(",") if len(g) > 3 else [])
                ],
            }
        )
    groups = [
        {
            "name": fields[0],
            "gid": _ns._int(fields[2]) or 0,
            "members": fields[3].split(",") if len(fields) > 3 else [],
        }
        for fields in _ns._etc_entries("/etc/group")
        if (
            len(fields) > 3
            and (gid := _ns._int(fields[2])) is not None
            and _ns._is_visible_nas_group(fields[0], gid)
        )
    ]

    fs_entries = _ns.filesystems()
    shared_folders = [
        {
            "uuid": _ns.volume_uuid(entry["mountpoint"]),
            "name": entry["label"],
            "comment": "",
            # A filesystem root is inventory-only, not an Echo-registered
            # share.  Never expose its host mountpoint through this field.
            "relativePath": "/",
            "device": _ns._public_devicefile(entry.get("devicefile")),
            "status": "MOUNTED",
            "inUse": True,
            "snapshotCapable": False,
            "supportsAcl": bool(entry.get("supportsAcl")),
        }
        for entry in fs_entries
    ]
    # 原生写面登记的共享文件夹(2770, users 组)也并入清单。
    for entry in _ns._registry_load():
        folder_uuid = _ns._registered_uuid(entry)
        relative_name = _ns._registered_relative_name(entry)
        if folder_uuid is None or relative_name is None or not isinstance(entry.get("name"), str):
            continue
        try:
            snapshot_capable = _ns._registered_storage_kind(entry) == "btrfsSubvolume"
        except OSError:
            continue
        shared_folders.append(
            {
                "uuid": folder_uuid,
                "name": entry["name"],
                "comment": entry.get("comment", ""),
                "relativePath": relative_name,
                "device": _ns._public_devicefile(entry.get("device")),
                "status": _ns._native_registered_folder_status(entry),
                "inUse": True,
                "snapshotCapable": snapshot_capable,
                "supportsAcl": _ns.shutil.which("getfacl") is not None
                and _ns.shutil.which("setfacl") is not None,
            }
        )
    shared_folder_targets = [
        {
            "mountPointRef": _ns.volume_uuid(entry["mountpoint"]),
            "filesystemUuid": _ns._filesystem_ref(entry),
            "label": entry["label"],
            "type": entry["type"],
            "sizeBytes": entry["sizeBytes"],
            "availableBytes": entry["availableBytes"],
            "readOnly": False,
        }
        for entry in fs_entries
        if _ns._is_native_share_target(entry)
    ]
    smb_available = _ns._samba_service_available()
    smb_shares = _ns._samba_usershares()
    nfs_shares = _ns._native_nfs_shares()
    return {
        "sharedFolders": shared_folders,
        "sharedFolderTargets": shared_folder_targets,
        "users": users,
        "groups": groups,
        "smb": {"enabled": smb_available, "shares": smb_shares},
        "nfs": {"enabled": _ns._nfs_service_available(), "shares": nfs_shares},
        "readOnly": True,
    }


def _resolve_shared_folder(reference: str) -> dict[str, Any]:
    registry = _ns._registry_load(strict=True)
    for entry in registry:
        if _ns._registered_uuid(entry) == reference:
            return entry
    raise ValueError("sharedFolderRef does not match any native shared folder")


def _smb_usershare_info(name: str) -> dict[str, Any] | None:
    try:
        completed = _ns.subprocess.run(
            ["net", "usershare", "info", name],
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    except (OSError, _ns.subprocess.SubprocessError):
        return None
    if completed.returncode != 0 or not completed.stdout.strip():
        return None
    info: dict[str, Any] = {}
    for line in completed.stdout.splitlines():
        key, value = _ns._samba_setting(line)
        if key:
            info[key.strip().lower()] = value.strip()
    return info


def _smb_info_read_only(info: dict[str, Any]) -> bool:
    """Infer the effective usershare ACL without exposing its raw text."""
    acl = info.get("usershare_acl")
    if not isinstance(acl, str) or not acl.strip():
        return False
    permissions = re.findall(r":([A-Za-z]+)(?:,|$)", acl)
    if not permissions:
        return False
    return all(
        "r" in value.casefold() and not {"f", "w"}.intersection(value.casefold())
        for value in permissions
    )


def _smb_users_group_sid() -> str:
    grp, _pwd = _ns._require_posix_accounts()
    try:
        gid = grp.getgrnam("users").gr_gid
    except KeyError as exc:
        raise OSError("native SMB requires the Linux users group") from exc
    if isinstance(gid, bool) or not isinstance(gid, int) or not 0 < gid < 2**32 - 1:
        raise OSError("native SMB users group has an invalid gid")
    return f"S-1-22-2-{gid}"


def _native_smb_users_group_available() -> bool:
    """Keep the SMB control visible only when its managed Unix group exists."""
    try:
        _ns._smb_users_group_sid()
    except OSError:
        return False
    return True


def _smb_info_matches_acl(info: dict[str, Any], sid: str, read_only: bool) -> bool:
    # net usershare info may display the Unix SID as its qualified group name.
    # Unqualified "users" resolves to BUILTIN\\Users on Samba, not this Unix group.
    entries = [
        entry.strip() for entry in str(info.get("usershare_acl", "")).split(",") if entry.strip()
    ]
    permission = "r" if read_only else "f"
    return (
        len(entries) == 1
        and entries[0].casefold()
        in {f"{sid}:{permission}".casefold(), f"Unix Group\\users:{permission}".casefold()}
        and str(info.get("guest_ok", "")).casefold() == "n"
    )


def _smb_info_targets_path(info: dict[str, Any], expected: Path) -> bool:
    """Reject a same-name usershare that points at a different directory.

    Samba's ``net usershare info`` includes an absolute ``path`` field.  A
    missing field is tolerated for older test doubles/servers, but whenever it
    is present it must match the signed native-folder path byte-for-byte after
    normalizing separators; otherwise a disable/update could destroy an
    unrelated share that happens to reuse the folder name.
    """
    raw_path = info.get("path")
    if raw_path is None:
        return True
    if not isinstance(raw_path, str) or not raw_path or any(char < " " for char in raw_path):
        return False
    if not _ns.os.path.isabs(raw_path):
        return False
    return _ns.os.path.normpath(raw_path) == _ns.os.path.normpath(str(expected))


def _build_smb_plan(desired: dict[str, Any]) -> dict[str, Any]:
    desired = validate_smb_desired(dict(desired))
    if desired["browseable"] is not True:
        raise ValueError("native SMB usershare discovery cannot be disabled")
    if desired["recycleBin"] is not False:
        raise ValueError("native SMB usershare does not manage a recycle bin")
    entry = _ns._resolve_shared_folder(desired["sharedFolderRef"])
    # Resolve the path from the signed registry even when the volume is
    # unavailable.  A delete is safe metadata cleanup; only create/update
    # below require a currently mounted writable directory.
    path = _ns._native_registered_path(entry)
    folder_status = _ns._native_registered_folder_status(entry)
    name = entry["name"]
    if desired["enabled"] and _ns.native_time_machine.dependency_for_name(str(name)) is not None:
        raise ValueError("disable the colliding Time Machine share before enabling ordinary SMB")
    # Samba reserves a usershare name that matches a local account. Reject it
    # during planning, before an administrator approves an operation that
    # ``net usershare add`` can only fail after touching no useful state.
    try:
        local_user_exists = _ns._user_exists(name)
    except OSError:
        # The native plane is Unix-only; keep protocol-only Windows tests able
        # to exercise mocked Samba state. Real apply still fails closed when
        # the Unix account/group helpers are unavailable.
        local_user_exists = False
    if desired["enabled"] and local_user_exists:
        raise ValueError("Samba usershare name conflicts with a local user account")
    existing = _ns._smb_usershare_info(name)
    if existing is not None and not _ns._smb_info_targets_path(existing, path):
        raise ValueError("Samba usershare name is already bound to another path")
    users_sid = _ns._smb_users_group_sid() if desired["enabled"] else None

    current = (
        None
        if existing is None
        else {
            "enabled": True,
            "readOnly": _ns._smb_info_read_only(existing),
            "browseable": True,
            "recycleBin": False,
            "comment": existing.get("comment", ""),
        }
    )
    wanted = {
        "enabled": desired["enabled"],
        "readOnly": desired["readOnly"],
        "browseable": desired["browseable"],
        "recycleBin": desired["recycleBin"],
        "comment": desired["comment"],
    }
    if existing is None:
        operation = "create" if desired["enabled"] else "none"
    elif not desired["enabled"]:
        operation = "remove"
    else:
        operation = (
            "none"
            if all(current[field] == after for field, after in wanted.items())
            and _ns._smb_info_matches_acl(existing, users_sid, desired["readOnly"])
            else "update"
        )

    if operation in {"create", "update"} and folder_status != "MOUNTED":
        raise ValueError("shared folder volume is not mounted as a writable NAS target")

    base_revision = _ns._canonical_hash(
        {
            "share": name,
            "path": str(path),
            "exists": existing is not None,
            "status": folder_status,
            "usersGroupSid": users_sid,
            "configuration": existing,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": SMB_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": operation,
        }
    )
    changes = [
        {
            "field": field,
            "before": None if current is None else current[field],
            "after": after,
        }
        for field, after in wanted.items()
        if current is None or current[field] != after
    ]
    if (
        existing is not None
        and desired["enabled"]
        and not _ns._smb_info_matches_acl(existing, users_sid, desired["readOnly"])
    ):
        changes.append({"field": "aclPrincipal", "before": "unmanaged", "after": "users"})
    return {
        "schema": SMB_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation in ("create", "update", "remove"),
        "shareName": name,
        "shareUuid": _ns._smb_share_uuid(desired["sharedFolderRef"]),
        "sharedFolder": {
            "uuid": entry["uuid"],
            "name": entry["name"],
            "status": folder_status,
        },
        "desired": desired,
        "changes": changes,
        "safety": {
            "kind": "sambaUsershare",
            "acl": "guestDeniedByDefault",
            "aclPrincipal": users_sid,
            "recycleBin": "notManagedByUsershare",
            "browseable": "notManagedByUsershare",
        },
        "source": "native",
    }


def plan_smb(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview enabling (or disabling) a Samba usershare for a native folder."""
    desired = validate_smb_desired(dict(desired_state))
    return _ns._build_smb_plan(desired)


def _restore_smb_usershare(name: str, expected_path: Path, old: dict[str, Any] | None) -> None:
    """Restore the exact pre-apply usershare after a native firewall failure."""
    current = _ns._smb_usershare_info(name)
    if old is None:
        if current is not None:
            _ns._run_write("net", "usershare", "delete", name)
        if _ns._smb_usershare_info(name) is not None:
            raise OSError("new Samba usershare rollback was not verified")
        return
    path = old.get("path", str(expected_path))
    comment = old.get("comment", name)
    acl = old.get("usershare_acl")
    guest = old.get("guest_ok")
    if not all(isinstance(value, str) for value in (path, comment, acl, guest)):
        raise OSError("previous Samba usershare cannot be restored safely")
    _ns._run_write("net", "usershare", "add", name, path, comment, acl, f"guest_ok={guest}")
    restored = _ns._smb_usershare_info(name)
    if restored is None or not _ns._smb_info_targets_path(restored, expected_path):
        raise OSError("Samba usershare rollback was not verified")
    for field in ("comment", "usershare_acl", "guest_ok"):
        if restored.get(field) != old.get(field):
            raise OSError("Samba usershare rollback differs from its original state")


def apply_smb(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Create, update, or remove the Samba usershare via ``net usershare``."""
    desired = validate_smb_desired(dict(desired_state))
    plan = _ns._build_smb_plan(desired)
    if plan["planId"] != plan_id:
        raise ValueError("SMB plan is stale; preview the change again")
    name = plan["shareName"]
    entry = _ns._resolve_shared_folder(desired["sharedFolderRef"])
    expected_path = _ns._native_registered_path(entry)
    operation = plan["operation"]
    if operation == "none":
        observed = _ns._smb_usershare_info(name)
        if observed is not None and not _ns._smb_info_targets_path(observed, expected_path):
            raise OSError("Samba usershare path changed during apply")
        if desired["enabled"]:
            if observed is None:
                raise OSError("planned SMB share is missing on the host")
            if not _ns._smb_info_matches_acl(
                observed, plan["safety"]["aclPrincipal"], desired["readOnly"]
            ):
                raise OSError("SMB share ACL changed during apply")
        elif observed is not None:
            raise OSError("planned SMB share appeared during apply")
        _ns._verify_native_protocol_firewall()
        return {**plan, "applied": False, "verified": True, "share": {"name": name}}
    old_usershare = _ns._smb_usershare_info(name)
    if operation == "remove":
        observed = old_usershare
        if observed is not None and not _ns._smb_info_targets_path(observed, expected_path):
            raise OSError("Samba usershare path changed during apply")
        _ns._run_write("net", "usershare", "delete", name)
        if _ns._smb_usershare_info(name) is not None:
            raise OSError("Samba usershare remained after delete")
        try:
            _ns._sync_native_protocol_firewall()
        except Exception as exc:
            try:
                _ns._restore_smb_usershare(name, expected_path, old_usershare)
            except Exception as rollback_exc:
                raise OSError(
                    "SMB removal failed and rollback also failed; inspect Samba immediately"
                ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("SMB removal failed") from exc
        return {**plan, "applied": True, "verified": True, "share": {"name": name}}
    path = _ns._native_folder_path(entry)
    # create or update: (re)declare the usershare. Read/write is expressed via
    # the usershare ACL (Samba has no --rw/--ro flag). The storage ``users``
    # group covers every NAS identity. Use its Unix SID: unqualified "users"
    # resolves to BUILTIN\\Users and rejects normal Linux NAS members.
    # Missing groups fail during planning; never widen the ACL to Everyone.
    sid = plan["safety"]["aclPrincipal"]
    acl = f"{sid}:{'r' if desired['readOnly'] else 'f'}"
    try:
        _ns._run_write(
            "net",
            "usershare",
            "add",
            name,
            path,
            desired["comment"] or name,
            acl,
            "guest_ok=n",
        )
        observed = _ns._smb_usershare_info(name)
        if observed is None:
            raise OSError("Samba usershare was not registered after net usershare add")
        if not _ns._smb_info_targets_path(observed, expected_path):
            raise OSError("Samba usershare points at a different path after update")
        expected_comment = desired["comment"] or name
        if (
            observed.get("comment") != expected_comment
            or _ns._smb_info_read_only(observed) != desired["readOnly"]
            or not _ns._smb_info_matches_acl(observed, sid, desired["readOnly"])
        ):
            raise OSError("Samba usershare did not persist the requested state")
        _ns._sync_native_protocol_firewall()
    except Exception as exc:
        if _ns._native_protocol_firewall_enabled():
            try:
                _ns._restore_smb_usershare(name, expected_path, old_usershare)
            except Exception as rollback_exc:
                raise OSError(
                    "SMB update failed and rollback also failed; inspect Samba immediately"
                ) from rollback_exc
        if isinstance(exc, (OSError, ValueError)):
            raise
        raise OSError("SMB update failed") from exc
    return {**plan, "applied": True, "verified": True, "share": {"name": name}}
