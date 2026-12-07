"""Native storage submodule extracted from ``appliance.native_storage``."""

from __future__ import annotations

import contextlib
from pathlib import Path
from typing import Any

from appliance import native_storage as _ns
from appliance.omv_protocol import (
    GROUP_PLAN_SCHEMA,
    SHARE_PRIVILEGE_PLAN_SCHEMA,
    USER_PASSWORD_PLAN_SCHEMA,
    USER_PLAN_SCHEMA,
    validate_group_desired,
    validate_share_privilege_desired,
    validate_user_desired,
    validate_user_password_desired,
)


def _require_posix_accounts() -> tuple[Any, Any]:
    try:
        import grp
        import pwd
    except ImportError as exc:  # pragma: no cover - Unix-only module
        raise OSError("native account management requires a Unix host") from exc
    return grp, pwd


def _group_exists(name: str) -> bool:
    grp, _ = _ns._require_posix_accounts()
    try:
        grp.getgrnam(name)
        return True
    except KeyError:
        return False


def _user_exists(name: str) -> bool:
    _, pwd = _ns._require_posix_accounts()
    try:
        pwd.getpwnam(name)
        return True
    except KeyError:
        return False


def _posix_user_snapshot(name: str) -> dict[str, Any] | None:
    """Read the bounded account fields needed by the native safety contract."""
    grp, pwd = _ns._require_posix_accounts()
    try:
        account = pwd.getpwnam(name)
        groups = sorted({entry.gr_name for entry in grp.getgrall() if name in (entry.gr_mem or ())})
    except (KeyError, OSError):
        return None
    return {
        "name": str(account.pw_name),
        "uid": int(account.pw_uid),
        "gid": int(account.pw_gid),
        "comment": str(account.pw_gecos),
        "home": str(account.pw_dir),
        "shell": str(account.pw_shell),
        "groups": groups,
    }


def _constrained_user_snapshot(name: str) -> dict[str, Any] | None:
    """Return an existing user only when it matches the managed NAS contract."""
    snapshot = _ns._posix_user_snapshot(name)
    if snapshot is None:
        return None
    if (
        not _ns._is_visible_nas_user(snapshot["uid"])
        or snapshot["shell"] != "/usr/sbin/nologin"
        or not snapshot["comment"].strip()
    ):
        return None
    try:
        grp, _ = _ns._require_posix_accounts()
        for group_name in snapshot["groups"]:
            group = grp.getgrnam(group_name)
            if not _ns._is_visible_nas_group(group_name, int(group.gr_gid)):
                return None
        home = Path(snapshot["home"])
        if not home.is_absolute():
            return None
        home_info = home.lstat()
        if not _ns.stat_module.S_ISDIR(home_info.st_mode) or _ns.stat_module.S_ISLNK(
            home_info.st_mode
        ):
            return None
        # A managed account has no SSH entry point. Reject the whole directory,
        # not only authorized_keys, so a later key filename cannot bypass this
        # contract.
        ssh_dir = home / ".ssh"
        try:
            ssh_info = ssh_dir.lstat()
        except FileNotFoundError:
            pass
        else:
            if _ns.stat_module.S_ISLNK(ssh_info.st_mode) or _ns.stat_module.S_ISDIR(
                ssh_info.st_mode
            ):
                return None
            return None
    except (KeyError, OSError, ValueError, TypeError):
        return None
    return snapshot


def _build_group_plan(desired: dict[str, Any]) -> dict[str, Any]:
    operation = "none" if _ns._group_exists(desired["name"]) else "create"
    base_revision = _ns._canonical_hash({"group": desired["name"], "exists": operation == "none"})
    plan_id = _ns._canonical_hash(
        {
            "schema": GROUP_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": operation,
        }
    )
    changes = (
        []
        if operation == "none"
        else [
            {"field": "name", "before": None, "after": desired["name"]},
            {"field": "comment", "before": None, "after": desired["comment"]},
        ]
    )
    return {
        "schema": GROUP_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation == "create",
        "desired": {k: desired[k] for k in ("schema", "name", "comment")},
        "changes": changes,
        "safety": {
            "kind": "posixSystemGroup",
            "comment": "storedInSystemGroupDatabase",
            "delete": "notManaged",
        },
        "source": "native",
    }


def plan_group(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview creation of a POSIX system group as a storage identity."""
    desired = validate_group_desired(dict(desired_state))
    return _ns._build_group_plan(desired)


def apply_group(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Create the POSIX group (``groupadd``)."""
    desired = validate_group_desired(dict(desired_state))
    plan = _ns._build_group_plan(desired)
    if plan["planId"] != plan_id:
        raise ValueError("group plan is stale; preview the change again")
    if plan["operation"] == "none":
        if not _ns._group_exists(desired["name"]):
            raise OSError("planned group no longer exists on the host")
        return {**plan, "applied": False, "verified": True, "group": {"name": desired["name"]}}
    _ns._run_write("groupadd", desired["name"])
    if not _ns._group_exists(desired["name"]):
        raise OSError("groupadd reported success but the group is missing")
    return {**plan, "applied": True, "verified": True, "group": {"name": desired["name"]}}


def _build_user_plan(desired: dict[str, Any]) -> dict[str, Any]:
    operation = "none" if _ns._user_exists(desired["name"]) else "create"
    if operation == "create" and not _ns._group_exists("users"):
        raise ValueError("native user creation requires the users group")
    base_revision = _ns._canonical_hash({"user": desired["name"], "exists": operation == "none"})
    plan_id = _ns._canonical_hash(
        {
            "schema": USER_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": operation,
        }
    )
    changes = (
        []
        if operation == "none"
        else [
            {"field": "name", "before": None, "after": desired["name"]},
            {"field": "displayName", "before": None, "after": desired["displayName"]},
            {"field": "groups", "before": [], "after": desired["groups"]},
            {"field": "loginShell", "before": None, "after": "/usr/sbin/nologin"},
            {"field": "samba", "before": None, "after": "enabled"},
        ]
    )
    return {
        "schema": USER_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation == "create",
        # The password is never echoed back; the plan only proves one was bound.
        "desired": {
            "schema": desired["schema"],
            "name": desired["name"],
            "displayName": desired["displayName"],
            "groups": desired["groups"],
            "passwordBound": True,
        },
        "changes": changes,
        "safety": {
            "kind": "posixNormalUser",
            "loginShell": "nologin",
            "home": "createdUnderHomeRoot",
            "baseGroup": "users",
            "samba": "enabledViaSmbpasswd",
            "password": "hashedAndStoredInShadowAndSamba",
            "sshKeys": "none",
            "rollback": "notAvailableAfterAcceptedSecret",
        },
        "source": "native",
    }


def plan_user(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview creation of a POSIX storage user (system + Samba account)."""
    desired = validate_user_desired(dict(desired_state))
    for group in desired["groups"]:
        if not _ns._group_exists(group):
            raise ValueError(f"group '{group}' does not exist on the host")
    if not _ns._user_exists(desired["name"]) and not _ns._group_exists("users"):
        raise ValueError("native user creation requires the users group")
    return _ns._build_user_plan(desired)


def _set_user_secret(name: str, password: str) -> None:
    """Set the system password and enable the Samba account atomically."""
    _ns._run_write_stdin("chpasswd", input_text=f"{name}:{password}\n")
    _ns._run_write_stdin("smbpasswd", "-a", "-s", name, input_text=f"{password}\n{password}\n")


def apply_user(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Create the POSIX user, set the password, and enable Samba access."""
    desired = validate_user_desired(dict(desired_state))
    for group in desired["groups"]:
        if not _ns._group_exists(group):
            raise ValueError(f"group '{group}' does not exist on the host")
    plan = _ns._build_user_plan(desired)
    if plan["planId"] != plan_id:
        raise ValueError("user plan is stale; preview the change again")
    if plan["operation"] == "none":
        if not _ns._user_exists(desired["name"]):
            raise OSError("planned user no longer exists on the host")
        return {**plan, "applied": False, "verified": True, "user": {"name": desired["name"]}}
    extra_args: list[str] = []
    extra_args += ["-G", ",".join(["users", *desired["groups"]])]
    _ns._run_write(
        "useradd",
        "--create-home",
        "--shell",
        "/usr/sbin/nologin",
        "--comment",
        desired["displayName"],
        *extra_args,
        desired["name"],
    )
    if not _ns._user_exists(desired["name"]):
        raise OSError("useradd reported success but the user is missing")
    try:
        observed = _ns._constrained_user_snapshot(desired["name"])
        expected_groups = sorted({"users", *desired["groups"]})
        if (
            observed is None
            or observed["name"] != desired["name"]
            or observed["comment"] != desired["displayName"]
            or observed["shell"] != "/usr/sbin/nologin"
            or observed["groups"] != expected_groups
        ):
            raise OSError("useradd did not persist the constrained user settings")
        _ns._set_user_secret(desired["name"], desired["password"])
        if _ns._constrained_user_snapshot(desired["name"]) != observed:
            raise OSError("setting the user secret changed account constraints")
    except OSError:
        # Roll back the half-created account so the host is not left inconsistent.
        with contextlib.suppress(OSError):
            _ns._run_write("userdel", desired["name"])
        raise
    return {**plan, "applied": True, "verified": True, "user": {"name": desired["name"]}}


def _build_user_password_plan(desired: dict[str, Any]) -> dict[str, Any]:
    account = _ns._constrained_user_snapshot(desired["name"])
    if account is None:
        raise ValueError("user is not an existing constrained normal NAS user")
    base_revision = _ns._canonical_hash({"user": account, "passwordReset": True})
    plan_id = _ns._canonical_hash(
        {
            "schema": USER_PASSWORD_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
            "operation": "resetPassword",
        }
    )
    return {
        "schema": USER_PASSWORD_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": "resetPassword",
        "requiresApproval": True,
        "desired": {
            "schema": desired["schema"],
            "name": desired["name"],
            "passwordBound": True,
        },
        "changes": [
            {
                "field": "password",
                "before": "currentCredential",
                "after": "replacementCredential",
            }
        ],
        "safety": {
            "scope": "existingConstrainedNormalUser",
            "password": "hashedAndStoredInShadowAndSamba",
            "accountFields": "preservedAndVerified",
            "loginShell": "nologin",
            "sshKeys": "none",
            "rollback": "notAvailableAfterAcceptedSecret",
        },
        "source": "native",
    }


def plan_user_password(desired_state: dict[str, Any]) -> dict[str, Any]:
    """Preview a password reset for an existing storage user."""
    desired = validate_user_password_desired(dict(desired_state))
    return _ns._build_user_password_plan(desired)


def apply_user_password(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    """Reset the system and Samba password for an existing user."""
    desired = validate_user_password_desired(dict(desired_state))
    plan = _ns._build_user_password_plan(desired)
    if plan["planId"] != plan_id:
        raise ValueError("password plan is stale; preview the change again")
    before = _ns._constrained_user_snapshot(desired["name"])
    if before is None:
        raise OSError("password target is no longer a constrained normal NAS user")
    _ns._set_user_secret(desired["name"], desired["password"])
    if _ns._constrained_user_snapshot(desired["name"]) != before:
        raise OSError("password reset changed account constraints")
    return {**plan, "applied": True, "verified": True, "user": {"name": desired["name"]}}


_ACL_TO_PERMISSION = {"---": "none", "r-x": "read", "rwx": "readWrite"}


_PERMISSION_TO_ACL = {"none": "---", "read": "r-x", "readWrite": "rwx"}


def _native_folder_path(entry: dict[str, Any]) -> Path:
    """Resolve one registered folder without accepting symlinks or stale mounts."""
    volume_path = str(entry.get("volumePath") or "")
    relative_path = _ns._registered_relative_name(entry, strict=True)
    mount_ref = str(entry.get("mountPointRef") or "")
    current_volume = _ns._writable_targets().get(mount_ref)
    if not current_volume or _ns.os.path.normpath(current_volume) != _ns.os.path.normpath(
        volume_path
    ):
        raise ValueError("shared folder volume is not mounted as a writable NAS target")
    assert relative_path is not None
    path = Path(volume_path) / relative_path
    try:
        info = path.lstat()
    except FileNotFoundError as exc:
        raise ValueError("shared folder directory does not exist on the host") from exc
    if not _ns.stat_module.S_ISDIR(info.st_mode) or _ns.stat_module.S_ISLNK(info.st_mode):
        raise OSError("registered shared folder is not a real directory")
    return path


def _native_registered_folder_status(entry: dict[str, Any]) -> str:
    """Project whether a registered folder is mounted, read-only, or absent."""
    try:
        _ns._native_folder_path(entry)
    except (OSError, ValueError):
        volume_path = str(entry.get("volumePath") or "")
        for filesystem in _ns.filesystems():
            if _ns.os.path.normpath(
                str(filesystem.get("mountpoint") or "")
            ) != _ns.os.path.normpath(volume_path):
                continue
            if filesystem.get("readOnly"):
                return "READ_ONLY"
            break
        return "UNAVAILABLE"
    return "MOUNTED"


def _principal_id(principal_type: str, name: str) -> int:
    grp, pwd = _ns._require_posix_accounts()
    try:
        if principal_type == "user":
            identifier = int(pwd.getpwnam(name).pw_uid)
            visible = _ns._is_visible_nas_user(identifier)
        else:
            account = grp.getgrnam(name)
            identifier = int(account.gr_gid)
            visible = _ns._is_visible_nas_group(name, identifier)
    except KeyError as exc:
        raise ValueError(f"{principal_type} '{name}' does not exist on the host") from exc
    if not visible:
        raise ValueError(f"{principal_type} '{name}' is not an exposed NAS identity")
    return identifier


def _read_acl(path: Path) -> str:
    return _ns._run_read_checked("getfacl", "--absolute-names", str(path))


def _acl_entries(
    acl_text: str, principal_type: str, principal_name: str
) -> tuple[str | None, str | None]:
    kind = "user" if principal_type == "user" else "group"
    access: str | None = None
    default: str | None = None
    for raw_line in acl_text.splitlines():
        line = raw_line.split("#effective:", 1)[0].strip()
        prefix = "default:"
        is_default = line.startswith(prefix)
        if is_default:
            line = line[len(prefix) :]
        fields = line.split(":")
        if len(fields) != 3 or fields[0] != kind or fields[1] != principal_name:
            continue
        permissions = fields[2]
        if permissions not in _ACL_TO_PERMISSION:
            raise OSError("share privilege uses an ACL shape outside the managed slice")
        if is_default:
            default = permissions
        else:
            access = permissions
    return access, default


def _acl_permission(acl_text: str, principal_type: str, principal_name: str) -> str:
    access, default = _ns._acl_entries(acl_text, principal_type, principal_name)
    if (access is None) != (default is None):
        raise OSError(
            "share access and default ACL entries are incomplete; repair them manually first"
        )
    if access is not None and default is not None and access != default:
        raise OSError("share access and default ACL entries disagree; repair them manually first")
    value = access if access is not None else default
    return "inherit" if value is None else _ACL_TO_PERMISSION[value]


def share_privileges(share_uuid: str) -> list[dict[str, Any]]:
    entry = _ns._resolve_shared_folder(share_uuid)
    path = _ns._native_folder_path(entry)
    acl_text = _ns._read_acl(path)
    overview = _ns.sharing_overview()
    privileges = [
        {
            "type": "user",
            "id": user["uid"],
            "name": user["name"],
            "permission": _ns._acl_permission(acl_text, "user", user["name"]),
        }
        for user in overview["users"]
    ]
    privileges.extend(
        {
            "type": "group",
            "id": group["gid"],
            "name": group["name"],
            "permission": _ns._acl_permission(acl_text, "group", group["name"]),
        }
        for group in overview["groups"]
    )
    return privileges


def _share_privilege_context(
    desired: dict[str, Any],
) -> tuple[dict[str, Any], Path, int, str]:
    entry = _ns._resolve_shared_folder(desired["sharedFolderRef"])
    path = _ns._native_folder_path(entry)
    identifier = _ns._principal_id(desired["principalType"], desired["principalName"])
    acl_text = _ns._read_acl(path)
    return entry, path, identifier, acl_text


def _build_share_privilege_plan(desired: dict[str, Any]) -> dict[str, Any]:
    entry, _path, identifier, acl_text = _ns._share_privilege_context(desired)
    current = _ns._acl_permission(acl_text, desired["principalType"], desired["principalName"])
    operation = "none" if current == desired["permission"] else "update"
    base_revision = _ns._canonical_hash(
        {
            "sharedFolder": {
                "uuid": entry["uuid"],
                "name": entry["name"],
                "status": "MOUNTED",
            },
            "acl": acl_text,
        }
    )
    plan_id = _ns._canonical_hash(
        {
            "schema": SHARE_PRIVILEGE_PLAN_SCHEMA,
            "baseRevision": base_revision,
            "desired": desired,
        }
    )
    return {
        "schema": SHARE_PRIVILEGE_PLAN_SCHEMA,
        "planId": plan_id,
        "baseRevision": base_revision,
        "operation": operation,
        "requiresApproval": operation == "update",
        "sharedFolder": {"uuid": entry["uuid"], "name": entry["name"], "status": "MOUNTED"},
        "principal": {
            "type": desired["principalType"],
            "id": identifier,
            "name": desired["principalName"],
            "before": current,
            "after": desired["permission"],
        },
        "desired": desired,
        "changes": (
            []
            if operation == "none"
            else [{"field": "permission", "before": current, "after": desired["permission"]}]
        ),
        "safety": {
            "scope": "registeredSharedFolderRootAcl",
            "principal": "existingPosixUserOrGroup",
            "filesystemAcl": "accessAndDefaultOnly",
            "recursive": "never",
            "rollback": "fullAclSnapshot",
            "delete": "notManaged",
        },
        "source": "native",
    }


def plan_share_privilege(desired_state: dict[str, Any]) -> dict[str, Any]:
    desired = validate_share_privilege_desired(dict(desired_state))
    with _ns._registry_transaction():
        return _ns._build_share_privilege_plan(desired)


def apply_share_privilege(desired_state: dict[str, Any], plan_id: str) -> dict[str, Any]:
    desired = validate_share_privilege_desired(dict(desired_state))
    with _ns._registry_transaction():
        plan = _ns._build_share_privilege_plan(desired)
        if plan["planId"] != plan_id:
            raise ValueError("share privilege plan is stale; preview the change again")
        entry, path, _identifier, original_acl = _ns._share_privilege_context(desired)
        observed_revision = _ns._canonical_hash(
            {
                "sharedFolder": {
                    "uuid": entry["uuid"],
                    "name": entry["name"],
                    "status": "MOUNTED",
                },
                "acl": original_acl,
            }
        )
        if observed_revision != plan["baseRevision"]:
            raise ValueError("share privilege changed during apply; preview again")
        if plan["operation"] == "none":
            return {**plan, "applied": False, "verified": True, "deployedServices": []}

        kind = "u" if desired["principalType"] == "user" else "g"
        access, default = _ns._acl_entries(
            original_acl, desired["principalType"], desired["principalName"]
        )
        try:
            if desired["permission"] == "inherit":
                if access is not None:
                    _ns._run_write("setfacl", "-x", f"{kind}:{desired['principalName']}", str(path))
                if default is not None:
                    _ns._run_write(
                        "setfacl", "-x", f"d:{kind}:{desired['principalName']}", str(path)
                    )
            else:
                acl_mode = _PERMISSION_TO_ACL[desired["permission"]]
                _ns._run_write(
                    "setfacl",
                    "-m",
                    f"{kind}:{desired['principalName']}:{acl_mode},"
                    f"d:{kind}:{desired['principalName']}:{acl_mode}",
                    str(path),
                )
            observed_acl = _ns._read_acl(path)
            observed = _ns._acl_permission(
                observed_acl, desired["principalType"], desired["principalName"]
            )
            if observed != desired["permission"]:
                raise OSError("setfacl did not persist the requested share privilege")
        except Exception as exc:
            try:
                _ns._run_write_stdin("setfacl", "--restore=-", input_text=original_acl)
                if _ns._read_acl(path) != original_acl:
                    raise OSError("ACL rollback was not verified")
            except Exception as rollback_exc:
                raise OSError(
                    "share privilege update failed and ACL rollback also failed; inspect the share"
                ) from rollback_exc
            if isinstance(exc, (OSError, ValueError)):
                raise
            raise OSError("share privilege update failed") from exc
        return {**plan, "applied": True, "verified": True, "deployedServices": []}
