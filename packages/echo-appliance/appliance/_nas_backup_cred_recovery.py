"""Rotation receipt persistence and crash-recovery helpers."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import os
import subprocess
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from appliance import nas_backup_schedule_policy as schedule_policy
from appliance._nas_backup_cred_io import (
    CREDENTIAL_NAME,
    MAX_CREDENTIAL_BYTES,
    MAX_REPOSITORY_KEYS,
    MAX_ROTATION_RECEIPT_BYTES,
    ROTATION_DESIRED_SCHEMA,
    ROTATION_RECEIPT_PATH,
    ROTATION_RECEIPT_SCHEMA,
    _canonical,
    _read_private_credential,
    _read_private_file,
    _run_systemd_creds,
)
from deploy.appliance import nas_data_backup
from deploy.appliance import nas_data_backup_schedule_runner as schedule_runner


def _current_key_id(keys: list[dict[str, Any]]) -> str:
    return next(str(item["id"]) for item in keys if item["current"])


def _validate_rotation_receipt(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) != {
        "schema",
        "planId",
        "repository",
        "repositoryMount",
        "repositoryId",
        "oldEncrypted",
        "oldCredentialSha256",
        "newCredentialSha256",
        "beforeKeyIds",
    }:
        raise OSError("NAS backup credential rotation receipt is invalid")
    if value.get("schema") != ROTATION_RECEIPT_SCHEMA:
        raise OSError("NAS backup credential rotation receipt is invalid")
    digests = (
        value.get("planId"),
        value.get("repositoryId"),
        value.get("oldCredentialSha256"),
        value.get("newCredentialSha256"),
    )
    if any(
        not isinstance(item, str) or nas_data_backup.SNAPSHOT.fullmatch(item) is None
        for item in digests
    ):
        raise OSError("NAS backup credential rotation receipt is invalid")
    try:
        config = schedule_runner.validate_config(
            {
                "schema": schedule_runner.CONFIG_SCHEMA,
                "enabled": True,
                "repository": value.get("repository"),
                "repositoryMount": value.get("repositoryMount"),
            }
        )
    except schedule_runner.NasDataBackupScheduleError as exc:
        raise OSError("NAS backup credential rotation receipt is invalid") from exc
    encoded = value.get("oldEncrypted")
    if not isinstance(encoded, str) or not encoded:
        raise OSError("NAS backup credential rotation receipt is invalid")
    try:
        old_encrypted = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error) as exc:
        raise OSError("NAS backup credential rotation receipt is invalid") from exc
    if (
        not 1 <= len(old_encrypted) <= MAX_CREDENTIAL_BYTES
        or hashlib.sha256(old_encrypted).hexdigest() != value["oldCredentialSha256"]
        or value["oldCredentialSha256"] == value["newCredentialSha256"]
    ):
        raise OSError("NAS backup credential rotation receipt is invalid")
    raw_key_ids = value.get("beforeKeyIds")
    if (
        not isinstance(raw_key_ids, list)
        or not 1 <= len(raw_key_ids) < MAX_REPOSITORY_KEYS
        or len(set(raw_key_ids)) != len(raw_key_ids)
        or any(
            not isinstance(item, str) or nas_data_backup.SNAPSHOT.fullmatch(item) is None
            for item in raw_key_ids
        )
    ):
        raise OSError("NAS backup credential rotation receipt is invalid")
    return {
        "schema": ROTATION_RECEIPT_SCHEMA,
        "planId": value["planId"],
        "repository": config["repository"],
        "repositoryMount": config["repositoryMount"],
        "repositoryId": value["repositoryId"],
        "oldEncrypted": old_encrypted,
        "oldCredentialSha256": value["oldCredentialSha256"],
        "newCredentialSha256": value["newCredentialSha256"],
        "beforeKeyIds": list(raw_key_ids),
    }


def _load_rotation_receipt(
    path: Path, *, trusted_uid: int
) -> tuple[dict[str, Any], dict[str, Any]] | None:
    identity = schedule_policy._safe_file_identity(
        path,
        trusted_uid=trusted_uid,
        maximum=MAX_ROTATION_RECEIPT_BYTES,
        exact_mode=0o600,
    )
    if identity is None:
        return None
    raw, read_identity = _read_private_file(
        path,
        trusted_uid=trusted_uid,
        maximum=MAX_ROTATION_RECEIPT_BYTES,
        label="NAS backup credential rotation receipt",
    )
    if identity != read_identity:
        raise OSError("NAS backup credential rotation receipt changed while reading")
    try:
        value = nas_data_backup._strict_json(raw, "NAS backup credential rotation receipt")
    except nas_data_backup.NasDataBackupError as exc:
        raise OSError("NAS backup credential rotation receipt is invalid") from exc
    return _validate_rotation_receipt(value), read_identity


def _rotation_receipt_payload(
    *,
    context: Mapping[str, Any],
    repository_id: str,
    old_encrypted: bytes,
    new_encrypted: bytes,
    before_keys: list[dict[str, Any]],
) -> bytes:
    value = {
        "schema": ROTATION_RECEIPT_SCHEMA,
        "planId": context["planId"],
        "repository": context["desired"]["repository"],
        "repositoryMount": context["desired"]["repositoryMount"],
        "repositoryId": repository_id,
        "oldEncrypted": base64.b64encode(old_encrypted).decode("ascii"),
        "oldCredentialSha256": hashlib.sha256(old_encrypted).hexdigest(),
        "newCredentialSha256": hashlib.sha256(new_encrypted).hexdigest(),
        "beforeKeyIds": sorted(str(item["id"]) for item in before_keys),
    }
    payload = _canonical(value)
    if len(payload) > MAX_ROTATION_RECEIPT_BYTES:
        raise OSError("NAS backup credential rotation receipt is too large")
    _validate_rotation_receipt(value)
    return payload


def _remove_rotation_receipt(
    path: Path,
    expected_identity: Mapping[str, Any],
    *,
    trusted_uid: int,
) -> None:
    live = schedule_policy._safe_file_identity(
        path,
        trusted_uid=trusted_uid,
        maximum=MAX_ROTATION_RECEIPT_BYTES,
        exact_mode=0o600,
    )
    if live != dict(expected_identity):
        raise OSError("NAS backup credential rotation receipt changed concurrently")
    path.unlink()
    if os.name == "posix":
        directory = os.open(path.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
        try:
            os.fsync(directory)
        finally:
            os.close(directory)


def rotation_recovery_pending(
    *,
    receipt_path: Path = ROTATION_RECEIPT_PATH,
    trusted_uid: int = 0,
) -> bool:
    return (
        schedule_policy._safe_file_identity(
            receipt_path,
            trusted_uid=trusted_uid,
            maximum=MAX_ROTATION_RECEIPT_BYTES,
            exact_mode=0o600,
        )
        is not None
    )


def _recover_rotation_locked(
    receipt: Mapping[str, Any],
    receipt_identity: Mapping[str, Any],
    *,
    receipt_path: Path,
    credential_path: Path,
    systemd_creds: Path,
    trusted_uid: int,
    credential_runner: Callable[..., subprocess.CompletedProcess[bytes]],
    repository_path_resolver: Callable[[Mapping[str, Any]], Path],
    repository_key_reader: Callable[[Path, bytes], list[dict[str, Any]] | None],
    repository_password_verifier: Callable[[Mapping[str, Any], bytes], dict[str, Any]],
    repository_password_revoker: Callable[[Mapping[str, Any], bytes, bytes, str], int],
    repository_key_remover: Callable[[Path, bytes, str], None],
) -> dict[str, Any]:
    live_encrypted, live_identity = _read_private_credential(
        credential_path, trusted_uid=trusted_uid
    )
    old_password = _run_systemd_creds(
        ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
        bytes(receipt["oldEncrypted"]),
        runner=credential_runner,
        systemd_creds=systemd_creds,
    )
    desired = {
        "schema": ROTATION_DESIRED_SCHEMA,
        "repository": receipt["repository"],
        "repositoryMount": receipt["repositoryMount"],
        "currentPassword": "receipt-redacted-placeholder",
        "newPassword": "receipt-redacted-placeholder-2",
    }
    repository = repository_path_resolver(desired)
    before_ids = set(receipt["beforeKeyIds"])
    live_digest = live_identity["sha256"]
    if live_digest == receipt["oldCredentialSha256"]:
        active_password = _run_systemd_creds(
            ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
            live_encrypted,
            runner=credential_runner,
            systemd_creds=systemd_creds,
        )
        if not hmac.compare_digest(active_password, old_password):
            raise OSError("NAS backup credential rotation receipt does not match")
        verification = repository_password_verifier(desired, active_password)
        if verification.get("repositoryId") != receipt["repositoryId"]:
            raise OSError("NAS backup repository identity changed during recovery")
        keys = repository_key_reader(repository, active_password)
        if keys is None:
            raise OSError("NAS backup repository cannot be unlocked during recovery")
        live_ids = {str(item["id"]) for item in keys}
        added_ids = live_ids - before_ids
        if not before_ids.issubset(live_ids) or len(added_ids) > 1:
            raise OSError("NAS backup repository keys changed during recovery")
        for key_id in added_ids:
            repository_key_remover(repository, active_password, key_id)
        after = repository_key_reader(repository, active_password)
        if after is None or {str(item["id"]) for item in after} != before_ids:
            raise OSError("NAS backup credential rotation rollback is incomplete")
        removed = len(added_ids)
        direction = "rollback"
    elif live_digest == receipt["newCredentialSha256"]:
        active_password = _run_systemd_creds(
            ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
            live_encrypted,
            runner=credential_runner,
            systemd_creds=systemd_creds,
        )
        verification = repository_password_verifier(desired, active_password)
        if verification.get("repositoryId") != receipt["repositoryId"]:
            raise OSError("NAS backup repository identity changed during recovery")
        old_keys = repository_key_reader(repository, old_password)
        if old_keys is None:
            removed = 0
        else:
            keys = repository_key_reader(repository, active_password)
            if keys is None:
                raise OSError("NAS backup repository cannot be unlocked during recovery")
            live_ids = {str(item["id"]) for item in keys}
            added_ids = live_ids - before_ids
            if not before_ids.issubset(live_ids) or len(added_ids) != 1:
                raise OSError("NAS backup repository keys changed during recovery")
            preserve_key_id = next(iter(added_ids))
            if _current_key_id(keys) != preserve_key_id:
                raise OSError("NAS backup repository recovery key is ambiguous")
            removed = repository_password_revoker(
                desired,
                active_password,
                old_password,
                preserve_key_id,
            )
            if repository_key_reader(repository, old_password) is not None:
                raise OSError("old NAS backup password remains active after recovery")
        final = repository_password_verifier(desired, active_password)
        if final.get("repositoryId") != receipt["repositoryId"]:
            raise OSError("NAS backup repository identity changed during recovery")
        direction = "forward"
    else:
        raise OSError("NAS backup credential rotation receipt does not match")
    _remove_rotation_receipt(
        receipt_path,
        receipt_identity,
        trusted_uid=trusted_uid,
    )
    return {
        "schema": ROTATION_RECEIPT_SCHEMA,
        "planId": receipt["planId"],
        "recovered": True,
        "direction": direction,
        "removedKeyCount": removed,
        "pathsRedacted": True,
    }
