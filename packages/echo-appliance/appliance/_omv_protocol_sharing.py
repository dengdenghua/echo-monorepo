"""Account, shared-folder, snapshot, protocol, and quota desired-state validators."""

from __future__ import annotations

import re
from typing import Any

from appliance._omv_protocol_constants import (
    _PORTABLE_SHARE_NAME_PATTERN,
    _WINDOWS_RESERVED_NAMES,
    BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA,
    BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA,
    DLNA_DESIRED_SCHEMA,
    GROUP_DESIRED_SCHEMA,
    MAX_QUOTA_BYTES,
    MAX_TIME_MACHINE_BYTES,
    MIN_TIME_MACHINE_BYTES,
    NFS_DESIRED_SCHEMA,
    NFS_REMOVE_DESIRED_SCHEMA,
    QUOTA_DESIRED_SCHEMA,
    SHARE_PRIVILEGE_DESIRED_SCHEMA,
    SHARED_FOLDER_DELETE_DESIRED_SCHEMA,
    SHARED_FOLDER_DESIRED_SCHEMA,
    SHARED_FOLDER_DETACH_DESIRED_SCHEMA,
    SHARED_FOLDER_RENAME_DESIRED_SCHEMA,
    SMB_DESIRED_SCHEMA,
    TIME_MACHINE_DESIRED_SCHEMA,
    USER_DESIRED_SCHEMA,
    USER_PASSWORD_DESIRED_SCHEMA,
    WEBDAV_DESIRED_SCHEMA,
    _bounded_text,
    validate_account_name,
    validate_omv_uuid,
    validate_private_network,
)


def _validate_account_password(name: str, password: Any) -> str:
    if (
        not isinstance(password, str)
        or not 12 <= len(password) <= 128
        or any(character < " " for character in password)
        or password.casefold() == name.casefold()
    ):
        raise ValueError(
            "user password must be 12-128 characters, contain no controls, and differ from the account name"
        )
    categories = sum(
        bool(predicate(password))
        for predicate in (
            lambda text: any(character.islower() for character in text),
            lambda text: any(character.isupper() for character in text),
            lambda text: any(character.isdigit() for character in text),
            lambda text: any(not character.isalnum() for character in text),
        )
    )
    if len(password) < 20 and categories < 3:
        raise ValueError(
            "user password must be a 20-character passphrase or contain three character classes"
        )
    return password


def validate_group_desired(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {"schema", "name", "comment"}:
        raise ValueError("group desired state has unexpected fields")
    if value.get("schema") != GROUP_DESIRED_SCHEMA:
        raise ValueError("group desired-state schema is unsupported")
    comment = _bounded_text(value.get("comment"), 65)
    if comment is None:
        raise ValueError("group comment is invalid")
    return {
        "schema": GROUP_DESIRED_SCHEMA,
        "name": validate_account_name(value.get("name"), "group"),
        "comment": comment,
    }


def validate_user_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "name", "displayName", "password", "groups"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("user desired state has unexpected fields")
    if value.get("schema") != USER_DESIRED_SCHEMA:
        raise ValueError("user desired-state schema is unsupported")
    name = validate_account_name(value.get("name"), "user")
    display_name = _bounded_text(value.get("displayName"), 65)
    if display_name is None or not display_name.strip():
        raise ValueError("user display name is required")
    display_name = display_name.strip()
    password = _validate_account_password(name, value.get("password"))
    groups = value.get("groups")
    if not isinstance(groups, list) or len(groups) > 32:
        raise ValueError("user groups must be a bounded list")
    normalized_groups = [validate_account_name(group, "group") for group in groups]
    if normalized_groups != sorted(set(normalized_groups)):
        raise ValueError("user groups must be unique and sorted")
    return {
        "schema": USER_DESIRED_SCHEMA,
        "name": name,
        "displayName": display_name,
        "password": password,
        "groups": normalized_groups,
    }


def validate_user_password_desired(value: Any) -> dict[str, str]:
    expected = {"schema", "name", "password"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("user password desired state has unexpected fields")
    if value.get("schema") != USER_PASSWORD_DESIRED_SCHEMA:
        raise ValueError("user password desired-state schema is unsupported")
    name = validate_account_name(value.get("name"), "user")
    password = _validate_account_password(name, value.get("password"))
    return {
        "schema": USER_PASSWORD_DESIRED_SCHEMA,
        "name": name,
        "password": password,
    }


def validate_shared_folder_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "mountPointRef", "name", "comment"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("shared folder desired state has unexpected fields")
    if value.get("schema") != SHARED_FOLDER_DESIRED_SCHEMA:
        raise ValueError("shared folder desired-state schema is unsupported")
    mount_point_ref = value.get("mountPointRef")
    if not isinstance(mount_point_ref, str):
        raise ValueError("shared folder mount point UUID is invalid")
    name = value.get("name")
    if (
        not isinstance(name, str)
        or _PORTABLE_SHARE_NAME_PATTERN.fullmatch(name) is None
        or ".." in name
        or name.casefold() in _WINDOWS_RESERVED_NAMES
    ):
        raise ValueError("shared folder name is not portable across network clients")
    comment = _bounded_text(value.get("comment"), 512)
    if comment is None:
        raise ValueError("shared folder comment is invalid")
    return {
        "schema": SHARED_FOLDER_DESIRED_SCHEMA,
        "mountPointRef": validate_omv_uuid(mount_point_ref).lower(),
        "name": name,
        "comment": comment,
    }


def validate_shared_folder_detach_desired(value: Any) -> dict[str, Any]:
    """Validate the explicit, data-preserving shared-folder detach request."""
    expected = {"schema", "sharedFolderRef", "preserveData"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("shared folder detach desired state has unexpected fields")
    if value.get("schema") != SHARED_FOLDER_DETACH_DESIRED_SCHEMA:
        raise ValueError("shared folder detach desired-state schema is unsupported")
    if value.get("preserveData") is not True:
        raise ValueError("shared folder detach requires preserveData=true")
    shared_folder_ref = value.get("sharedFolderRef")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    return {
        "schema": SHARED_FOLDER_DETACH_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(shared_folder_ref).lower(),
        "preserveData": True,
    }


def validate_shared_folder_delete_desired(value: Any) -> dict[str, Any]:
    """Validate the explicit empty-directory-only shared-folder deletion."""
    expected = {"schema", "sharedFolderRef", "emptyOnly"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("shared folder delete desired state has unexpected fields")
    if value.get("schema") != SHARED_FOLDER_DELETE_DESIRED_SCHEMA:
        raise ValueError("shared folder delete desired-state schema is unsupported")
    if value.get("emptyOnly") is not True:
        raise ValueError("shared folder delete requires emptyOnly=true")
    shared_folder_ref = value.get("sharedFolderRef")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    return {
        "schema": SHARED_FOLDER_DELETE_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(shared_folder_ref).lower(),
        "emptyOnly": True,
    }


def validate_shared_folder_rename_desired(value: Any) -> dict[str, Any]:
    """Validate a same-volume, single-component shared-folder rename."""
    expected = {"schema", "sharedFolderRef", "name"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("shared folder rename desired state has unexpected fields")
    if value.get("schema") != SHARED_FOLDER_RENAME_DESIRED_SCHEMA:
        raise ValueError("shared folder rename desired-state schema is unsupported")
    shared_folder_ref = value.get("sharedFolderRef")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    name = value.get("name")
    if (
        not isinstance(name, str)
        or _PORTABLE_SHARE_NAME_PATTERN.fullmatch(name) is None
        or ".." in name
        or name.casefold() in _WINDOWS_RESERVED_NAMES
    ):
        raise ValueError("shared folder name is not portable across network clients")
    return {
        "schema": SHARED_FOLDER_RENAME_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(shared_folder_ref).lower(),
        "name": name,
    }


def validate_btrfs_snapshot_desired(value: Any) -> dict[str, Any]:
    """Validate a portable name for one read-only share snapshot."""
    expected = {"schema", "sharedFolderRef", "name"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs snapshot desired state has unexpected fields")
    if value.get("schema") != BTRFS_SNAPSHOT_DESIRED_SCHEMA:
        raise ValueError("Btrfs snapshot desired-state schema is unsupported")
    shared_folder_ref = value.get("sharedFolderRef")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    name = value.get("name")
    if not isinstance(name, str) or re.fullmatch(r"[a-z][a-z0-9_-]{0,31}", name) is None:
        raise ValueError(
            "snapshot name must start with a lowercase letter and contain only "
            "lowercase letters, digits, underscores, or hyphens"
        )
    if name.startswith("auto-"):
        raise ValueError("snapshot names beginning with auto- are reserved for the scheduler")
    return {
        "schema": BTRFS_SNAPSHOT_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(shared_folder_ref).lower(),
        "name": name,
    }


def validate_btrfs_snapshot_delete_desired(value: Any) -> dict[str, Any]:
    """Validate selection of one managed snapshot by opaque public UUID."""
    expected = {"schema", "sharedFolderRef", "snapshotId"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs snapshot delete desired state has unexpected fields")
    if value.get("schema") != BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA:
        raise ValueError("Btrfs snapshot delete desired-state schema is unsupported")
    shared_folder_ref = value.get("sharedFolderRef")
    snapshot_id = value.get("snapshotId")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    if not isinstance(snapshot_id, str):
        raise ValueError("snapshotId must be an OMV UUID")
    try:
        normalized_shared_folder_ref = validate_omv_uuid(shared_folder_ref).lower()
    except ValueError as exc:
        raise ValueError("sharedFolderRef must be an OMV UUID") from exc
    try:
        normalized_snapshot_id = validate_omv_uuid(snapshot_id).lower()
    except ValueError as exc:
        raise ValueError("snapshotId must be an OMV UUID") from exc
    return {
        "schema": BTRFS_SNAPSHOT_DELETE_DESIRED_SCHEMA,
        "sharedFolderRef": normalized_shared_folder_ref,
        "snapshotId": normalized_snapshot_id,
    }


def validate_btrfs_snapshot_restore_copy_desired(value: Any) -> dict[str, Any]:
    """Validate a non-destructive restore into a new same-volume share."""
    expected = {"schema", "sharedFolderRef", "snapshotId", "name"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs snapshot restore-copy desired state has unexpected fields")
    if value.get("schema") != BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA:
        raise ValueError("Btrfs snapshot restore-copy desired-state schema is unsupported")
    shared_folder_ref = value.get("sharedFolderRef")
    snapshot_id = value.get("snapshotId")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    if not isinstance(snapshot_id, str):
        raise ValueError("snapshotId must be an OMV UUID")
    name = validate_shared_folder_desired(
        {
            "schema": SHARED_FOLDER_DESIRED_SCHEMA,
            "mountPointRef": "11111111-2222-4333-8444-555555555555",
            "name": value.get("name"),
            "comment": "",
        }
    )["name"]
    try:
        normalized_shared_folder_ref = validate_omv_uuid(shared_folder_ref).lower()
    except ValueError as exc:
        raise ValueError("sharedFolderRef must be an OMV UUID") from exc
    try:
        normalized_snapshot_id = validate_omv_uuid(snapshot_id).lower()
    except ValueError as exc:
        raise ValueError("snapshotId must be an OMV UUID") from exc
    return {
        "schema": BTRFS_SNAPSHOT_RESTORE_COPY_DESIRED_SCHEMA,
        "sharedFolderRef": normalized_shared_folder_ref,
        "snapshotId": normalized_snapshot_id,
        "name": name,
    }


def validate_btrfs_snapshot_lock_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "sharedFolderRef", "snapshotId", "locked"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Btrfs snapshot lock desired state has unexpected fields")
    if value.get("schema") != BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA:
        raise ValueError("Btrfs snapshot lock desired-state schema is unsupported")
    if not isinstance(value.get("locked"), bool):
        raise ValueError("Btrfs snapshot locked field must be boolean")
    shared_folder_ref = value.get("sharedFolderRef")
    snapshot_id = value.get("snapshotId")
    if not isinstance(shared_folder_ref, str):
        raise ValueError("sharedFolderRef must be an OMV UUID")
    if not isinstance(snapshot_id, str):
        raise ValueError("snapshotId must be an OMV UUID")
    try:
        normalized_shared_folder_ref = validate_omv_uuid(shared_folder_ref).lower()
    except ValueError as exc:
        raise ValueError("sharedFolderRef must be an OMV UUID") from exc
    try:
        normalized_snapshot_id = validate_omv_uuid(snapshot_id).lower()
    except ValueError as exc:
        raise ValueError("snapshotId must be an OMV UUID") from exc
    return {
        "schema": BTRFS_SNAPSHOT_LOCK_DESIRED_SCHEMA,
        "sharedFolderRef": normalized_shared_folder_ref,
        "snapshotId": normalized_snapshot_id,
        "locked": value["locked"],
    }


def validate_share_privilege_desired(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "sharedFolderRef",
        "principalType",
        "principalName",
        "permission",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("share privilege desired state has unexpected fields")
    if value.get("schema") != SHARE_PRIVILEGE_DESIRED_SCHEMA:
        raise ValueError("share privilege desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("share privilege folder UUID is invalid")
    principal_type = value.get("principalType")
    if principal_type not in {"user", "group"}:
        raise ValueError("share privilege principal type is invalid")
    principal_name = _bounded_text(value.get("principalName"), 255)
    if not principal_name or principal_name != principal_name.strip():
        raise ValueError("share privilege principal name is invalid")
    permission = value.get("permission")
    if permission not in {"inherit", "none", "read", "readWrite"}:
        raise ValueError("share privilege permission is invalid")
    return {
        "schema": SHARE_PRIVILEGE_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(folder_ref).lower(),
        "principalType": principal_type,
        "principalName": principal_name,
        "permission": permission,
    }


def validate_smb_desired(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "sharedFolderRef",
        "enabled",
        "readOnly",
        "browseable",
        "recycleBin",
        "comment",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("SMB desired state has unexpected fields")
    if value.get("schema") != SMB_DESIRED_SCHEMA:
        raise ValueError("SMB desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("SMB shared folder UUID is invalid")
    folder_ref = validate_omv_uuid(folder_ref).lower()
    for key in ("enabled", "readOnly", "browseable", "recycleBin"):
        if not isinstance(value.get(key), bool):
            raise ValueError(f"SMB desired field {key} must be boolean")
    comment = _bounded_text(value.get("comment"), 512)
    if comment is None:
        raise ValueError("SMB comment is invalid")
    return {
        "schema": SMB_DESIRED_SCHEMA,
        "sharedFolderRef": folder_ref,
        "enabled": value["enabled"],
        "readOnly": value["readOnly"],
        "browseable": value["browseable"],
        "recycleBin": value["recycleBin"],
        "comment": comment,
    }


def validate_time_machine_desired(value: Any) -> dict[str, Any]:
    """Validate one dedicated, authenticated Time Machine destination."""
    expected = {"schema", "sharedFolderRef", "enabled", "owner", "maximumBytes"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("Time Machine desired state has unexpected fields")
    if value.get("schema") != TIME_MACHINE_DESIRED_SCHEMA:
        raise ValueError("Time Machine desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("Time Machine shared folder UUID is invalid")
    if not isinstance(value.get("enabled"), bool):
        raise ValueError("Time Machine desired field enabled must be boolean")
    maximum_bytes = value.get("maximumBytes")
    if (
        isinstance(maximum_bytes, bool)
        or not isinstance(maximum_bytes, int)
        or not MIN_TIME_MACHINE_BYTES <= maximum_bytes <= MAX_TIME_MACHINE_BYTES
        or maximum_bytes % 1024**3 != 0
    ):
        raise ValueError("Time Machine maximumBytes must be a whole GiB between 64 GiB and 1 PiB")
    return {
        "schema": TIME_MACHINE_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(folder_ref).lower(),
        "enabled": value["enabled"],
        "owner": validate_account_name(value.get("owner"), "Time Machine owner"),
        "maximumBytes": maximum_bytes,
    }


def validate_dlna_desired(value: Any) -> dict[str, Any]:
    """Validate one read-only ReadyMedia publication for a registered share."""
    expected = {"schema", "sharedFolderRef", "enabled", "mediaType"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("DLNA desired state has unexpected fields")
    if value.get("schema") != DLNA_DESIRED_SCHEMA:
        raise ValueError("DLNA desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("DLNA shared folder UUID is invalid")
    if not isinstance(value.get("enabled"), bool):
        raise ValueError("DLNA desired field enabled must be boolean")
    media_type = value.get("mediaType")
    if media_type not in {"all", "audio", "video", "pictures"}:
        raise ValueError("DLNA mediaType must be all, audio, video or pictures")
    return {
        "schema": DLNA_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(folder_ref).lower(),
        "enabled": value["enabled"],
        "mediaType": media_type,
    }


def validate_webdav_desired(value: Any) -> dict[str, Any]:
    """Validate the explicit global WebDAV publication decision."""
    if not isinstance(value, dict) or set(value) != {"schema", "enabled"}:
        raise ValueError("WebDAV desired state has unexpected fields")
    if value.get("schema") != WEBDAV_DESIRED_SCHEMA:
        raise ValueError("WebDAV desired-state schema is unsupported")
    if not isinstance(value.get("enabled"), bool):
        raise ValueError("WebDAV desired field enabled must be boolean")
    return {"schema": WEBDAV_DESIRED_SCHEMA, "enabled": value["enabled"]}


def validate_nfs_desired(value: Any) -> dict[str, Any]:
    expected = {"schema", "sharedFolderRef", "clientCidr", "readOnly", "comment"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("NFS desired state has unexpected fields")
    if value.get("schema") != NFS_DESIRED_SCHEMA:
        raise ValueError("NFS desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("NFS shared folder UUID is invalid")
    if not isinstance(value.get("readOnly"), bool):
        raise ValueError("NFS desired field readOnly must be boolean")
    comment = _bounded_text(value.get("comment"), 512)
    if comment is None:
        raise ValueError("NFS comment is invalid")
    return {
        "schema": NFS_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(folder_ref).lower(),
        "clientCidr": validate_private_network(value.get("clientCidr")),
        "readOnly": value["readOnly"],
        "comment": comment,
    }


def validate_nfs_remove_desired(value: Any) -> dict[str, Any]:
    """Validate removal of one Echo-managed private-network export."""
    expected = {"schema", "sharedFolderRef", "clientCidr"}
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("NFS remove desired state has unexpected fields")
    if value.get("schema") != NFS_REMOVE_DESIRED_SCHEMA:
        raise ValueError("NFS remove desired-state schema is unsupported")
    folder_ref = value.get("sharedFolderRef")
    if not isinstance(folder_ref, str):
        raise ValueError("NFS shared folder UUID is invalid")
    return {
        "schema": NFS_REMOVE_DESIRED_SCHEMA,
        "sharedFolderRef": validate_omv_uuid(folder_ref).lower(),
        "clientCidr": validate_private_network(value.get("clientCidr")),
    }


def validate_quota_desired(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "filesystemUuid",
        "subjectType",
        "subjectName",
        "hardLimitBytes",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("quota desired state has unexpected fields")
    if value.get("schema") != QUOTA_DESIRED_SCHEMA:
        raise ValueError("quota desired-state schema is unsupported")
    filesystem_uuid = value.get("filesystemUuid")
    if not isinstance(filesystem_uuid, str):
        raise ValueError("quota filesystem UUID is invalid")
    filesystem_uuid = validate_omv_uuid(filesystem_uuid).lower()
    subject_type = value.get("subjectType")
    if subject_type not in {"user", "group"}:
        raise ValueError("quota subject type is invalid")
    subject_name = _bounded_text(value.get("subjectName"), 255)
    if subject_name is None or not subject_name.strip():
        raise ValueError("quota subject name is invalid")
    subject_name = subject_name.strip()
    hard_limit = value.get("hardLimitBytes")
    if (
        isinstance(hard_limit, bool)
        or not isinstance(hard_limit, int)
        or not 0 <= hard_limit <= MAX_QUOTA_BYTES
        or hard_limit != 0
        and (hard_limit < 1024 or hard_limit % 1024 != 0)
    ):
        raise ValueError("quota hard limit must be zero or a positive multiple of 1024 bytes")
    return {
        "schema": QUOTA_DESIRED_SCHEMA,
        "filesystemUuid": filesystem_uuid,
        "subjectType": subject_type,
        "subjectName": subject_name,
        "hardLimitBytes": hard_limit,
    }
