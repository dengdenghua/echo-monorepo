"""Planning helpers for NAS backup credential provisioning and rotation."""

from __future__ import annotations

import hashlib
import hmac
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from appliance import nas_backup_schedule_policy as schedule_policy
from appliance._nas_backup_cred_io import (
    CREDENTIAL_PATH,
    DEFAULT_BINDING_KEY,
    MAX_CREDENTIAL_BYTES,
    PLAN_SCHEMA,
    ROTATION_PLAN_SCHEMA,
    SYSTEMD_CREDS,
    NasBackupCredentialPolicyError,
    _canonical,
    _tool_identity,
    _validate_desired,
    _validate_rotation_desired,
)
from deploy.appliance import nas_data_backup
from deploy.appliance import nas_data_backup_schedule_runner as schedule_runner


def _repository_binding(desired: Mapping[str, Any]) -> dict[str, Any]:
    repository, _nas = nas_data_backup._context(
        repository=Path(str(desired["repository"])),
        repository_mount=Path(str(desired["repositoryMount"])),
        deployment_root=schedule_runner.DEPLOYMENT_ROOT,
        appliance_env=schedule_runner.APPLIANCE_ENV,
        state_root_override=schedule_runner.STATE_ROOT,
        nas_root_override=schedule_runner.NAS_ROOT,
    )
    empty = next(repository.iterdir(), None) is None
    if desired["mode"] == "initialize" and not empty:
        raise NasBackupCredentialPolicyError("new NAS backup repository directory must be empty")
    if desired["mode"] == "connect" and empty:
        raise NasBackupCredentialPolicyError("existing NAS backup repository directory is empty")
    mount = nas_data_backup._mount_record(repository)
    metadata = repository.stat()
    return {
        "filesystem": mount["filesystem"],
        "sourceSha256": hashlib.sha256(mount["source"].encode("utf-8")).hexdigest(),
        "device": metadata.st_dev,
        "inode": metadata.st_ino,
        "empty": empty,
    }


def _context(
    desired_state: Mapping[str, Any],
    *,
    credential_path: Path,
    systemd_creds: Path,
    trusted_uid: int,
    binding_key: bytes,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]],
) -> dict[str, Any]:
    desired = _validate_desired(desired_state)
    credential_identity = schedule_policy._safe_file_identity(
        credential_path,
        trusted_uid=trusted_uid,
        maximum=MAX_CREDENTIAL_BYTES,
        exact_mode=0o600,
    )
    if credential_identity is not None:
        raise NasBackupCredentialPolicyError(
            "NAS backup credential is already configured; blind rotation is not allowed"
        )
    runtime = {
        "systemdCreds": _tool_identity(systemd_creds, trusted_uid=trusted_uid),
        "restic": _tool_identity(nas_data_backup.RESTIC, trusted_uid=trusted_uid),
    }
    repository_binding = repository_binding_reader(desired)
    if len(binding_key) < 32:
        raise OSError("NAS backup credential binding key is unavailable")
    password_binding = hmac.new(
        binding_key, desired["password"].encode("utf-8"), hashlib.sha256
    ).hexdigest()
    binding = {
        "schema": PLAN_SCHEMA,
        "mode": desired["mode"],
        "repository": {
            "pathSha256": hashlib.sha256(desired["repository"].encode()).hexdigest(),
            "mountPathSha256": hashlib.sha256(desired["repositoryMount"].encode()).hexdigest(),
            "identity": repository_binding,
        },
        "credentialPathIdentity": None,
        "runtime": runtime,
        "passwordBinding": password_binding,
    }
    return {
        **binding,
        "desired": desired,
        "planId": hashlib.sha256(_canonical(binding)).hexdigest(),
    }


def _public_plan(context: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "schema": PLAN_SCHEMA,
        "planId": context["planId"],
        "operation": (
            "initializeCredential" if context["mode"] == "initialize" else "connectCredential"
        ),
        "requiresApproval": True,
        "desired": {
            "mode": context["mode"],
            "repositoryConfigured": True,
            "passwordBound": True,
        },
        "pathsRedacted": True,
        "safety": {
            "systemdEncryptedCredential": True,
            "externalMountedRepositoryRequired": True,
            "existingCredentialMustBeAbsent": True,
            "blindRotationAllowed": False,
        },
    }


def plan_credential(
    desired_state: Mapping[str, Any],
    *,
    credential_path: Path = CREDENTIAL_PATH,
    systemd_creds: Path = SYSTEMD_CREDS,
    trusted_uid: int = 0,
    binding_key: bytes = DEFAULT_BINDING_KEY,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]] = (
        _repository_binding
    ),
) -> dict[str, Any]:
    return _public_plan(
        _context(
            desired_state,
            credential_path=credential_path,
            systemd_creds=systemd_creds,
            trusted_uid=trusted_uid,
            binding_key=binding_key,
            repository_binding_reader=repository_binding_reader,
        )
    )


def _rotation_context(
    desired_state: Mapping[str, Any],
    *,
    credential_path: Path,
    systemd_creds: Path,
    trusted_uid: int,
    binding_key: bytes,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]],
) -> dict[str, Any]:
    desired = _validate_rotation_desired(desired_state)
    credential_identity = schedule_policy._safe_file_identity(
        credential_path,
        trusted_uid=trusted_uid,
        maximum=MAX_CREDENTIAL_BYTES,
        exact_mode=0o600,
    )
    if credential_identity is None:
        raise NasBackupCredentialPolicyError("NAS backup credential is not configured")
    if len(binding_key) < 32:
        raise OSError("NAS backup credential binding key is unavailable")
    repository_binding = repository_binding_reader(
        {
            **desired,
            "mode": "connect",
        }
    )
    current_binding = hmac.new(
        binding_key,
        b"current\0" + desired["currentPassword"].encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    new_binding = hmac.new(
        binding_key,
        b"new\0" + desired["newPassword"].encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    binding = {
        "schema": ROTATION_PLAN_SCHEMA,
        "repository": {
            "pathSha256": hashlib.sha256(desired["repository"].encode()).hexdigest(),
            "mountPathSha256": hashlib.sha256(desired["repositoryMount"].encode()).hexdigest(),
            "identity": repository_binding,
        },
        "credentialPathIdentity": credential_identity,
        "runtime": {
            "systemdCreds": _tool_identity(systemd_creds, trusted_uid=trusted_uid),
            "restic": _tool_identity(nas_data_backup.RESTIC, trusted_uid=trusted_uid),
        },
        "currentPasswordBinding": current_binding,
        "newPasswordBinding": new_binding,
    }
    return {
        **binding,
        "desired": desired,
        "planId": hashlib.sha256(_canonical(binding)).hexdigest(),
    }


def _public_rotation_plan(context: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "schema": ROTATION_PLAN_SCHEMA,
        "planId": context["planId"],
        "operation": "rotateCredential",
        "requiresApproval": True,
        "desired": {
            "repositoryConfigured": True,
            "currentPasswordBound": True,
            "newPasswordBound": True,
        },
        "pathsRedacted": True,
        "safety": {
            "systemdEncryptedCredential": True,
            "newRepositoryKeyVerifiedBeforeSwitch": True,
            "oldPasswordKeysRevokedAfterSwitch": True,
            "rollbackPreservesRepositoryAccess": True,
        },
    }


def plan_rotation(
    desired_state: Mapping[str, Any],
    *,
    credential_path: Path = CREDENTIAL_PATH,
    systemd_creds: Path = SYSTEMD_CREDS,
    trusted_uid: int = 0,
    binding_key: bytes = DEFAULT_BINDING_KEY,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]] = (
        _repository_binding
    ),
) -> dict[str, Any]:
    return _public_rotation_plan(
        _rotation_context(
            desired_state,
            credential_path=credential_path,
            systemd_creds=systemd_creds,
            trusted_uid=trusted_uid,
            binding_key=binding_key,
            repository_binding_reader=repository_binding_reader,
        )
    )
