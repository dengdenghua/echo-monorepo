"""One-time, approval-bound provisioning for the NAS backup credential."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import subprocess
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from appliance import nas_backup_schedule_policy as schedule_policy
from appliance._nas_backup_cred_io import (
    _LOCK,
    CREDENTIAL_LOCK_FILE,
    CREDENTIAL_NAME,
    CREDENTIAL_PATH,
    DEFAULT_BINDING_KEY,
    DESIRED_SCHEMA,
    MAX_CREDENTIAL_BYTES,
    MAX_PASSWORD_BYTES,
    MAX_REPOSITORY_KEYS,
    MAX_ROTATION_RECEIPT_BYTES,
    MAX_TOOL_BYTES,
    PLAN_SCHEMA,
    ROTATION_DESIRED_SCHEMA,
    ROTATION_PLAN_SCHEMA,
    ROTATION_RECEIPT_PATH,
    ROTATION_RECEIPT_SCHEMA,
    SYSTEMD_CREDS,
    NasBackupCredentialPolicyError,
    _atomic_replace_expected,
    _atomic_write_new,
    _canonical,
    _credential_lock,
    _encrypt_and_verify,
    _read_private_credential,
    _read_private_file,
    _run_systemd_creds,
    _tool_identity,
    _validate_desired,
    _validate_password,
    _validate_rotation_desired,
)
from appliance._nas_backup_cred_plan import (
    _context,
    _public_plan,
    _public_rotation_plan,
    _repository_binding,
    _rotation_context,
    plan_credential,
    plan_rotation,
)
from appliance._nas_backup_cred_recovery import (
    _current_key_id,
    _load_rotation_receipt,
    _recover_rotation_locked,
    _remove_rotation_receipt,
    _rotation_receipt_payload,
    _validate_rotation_receipt,
    rotation_recovery_pending,
)
from deploy.appliance import nas_data_backup
from deploy.appliance import nas_data_backup_schedule_runner as schedule_runner


def _invoke_restic_key(
    command: list[str],
    password_fds: tuple[int, ...],
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> subprocess.CompletedProcess[str]:
    try:
        for descriptor in password_fds:
            os.lseek(descriptor, 0, os.SEEK_SET)
        completed = runner(
            command,
            pass_fds=password_fds,
            env=nas_data_backup._fixed_environment(),
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise OSError("NAS backup repository key command failed") from exc
    if (
        len(completed.stdout.encode("utf-8", "replace")) > nas_data_backup.MAX_OUTPUT_BYTES
        or len(completed.stderr.encode("utf-8", "replace")) > nas_data_backup.MAX_OUTPUT_BYTES
    ):
        raise OSError("NAS backup repository key command output is too large")
    return completed


def _repository_path(desired: Mapping[str, Any]) -> Path:
    repository, _nas = nas_data_backup._context(
        repository=Path(str(desired["repository"])),
        repository_mount=Path(str(desired["repositoryMount"])),
        deployment_root=schedule_runner.DEPLOYMENT_ROOT,
        appliance_env=schedule_runner.APPLIANCE_ENV,
        state_root_override=schedule_runner.STATE_ROOT,
        nas_root_override=schedule_runner.NAS_ROOT,
    )
    return repository


def _repository_keys(
    repository: Path,
    password: bytes,
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> list[dict[str, Any]] | None:
    with nas_data_backup._password_memfd(password) as descriptor:
        command = [
            *nas_data_backup._restic_base(repository, descriptor),
            "--json",
            "key",
            "list",
        ]
        completed = _invoke_restic_key(command, (descriptor,), runner=runner)
    if completed.returncode == 12:
        return None
    if completed.returncode != 0:
        raise OSError("NAS backup repository key list failed")
    try:
        raw = json.loads(completed.stdout)
    except json.JSONDecodeError as exc:
        raise OSError("NAS backup repository key list is malformed") from exc
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_REPOSITORY_KEYS:
        raise OSError("NAS backup repository key list is invalid")
    keys: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise OSError("NAS backup repository key list is invalid")
        key_id = item.get("id")
        current = item.get("current")
        if (
            not isinstance(key_id, str)
            or nas_data_backup.SNAPSHOT.fullmatch(key_id) is None
            or not isinstance(current, bool)
        ):
            raise OSError("NAS backup repository key list is invalid")
        keys.append({"id": key_id, "current": current})
    if sum(item["current"] for item in keys) != 1:
        raise OSError("NAS backup repository current key is ambiguous")
    return keys


def _add_repository_key(
    desired: Mapping[str, Any],
    current_password: bytes,
    new_password: bytes,
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> dict[str, Any]:
    repository = _repository_path(desired)
    before = _repository_keys(repository, current_password, runner=runner)
    if before is None:
        raise NasBackupCredentialPolicyError(
            "current NAS backup password cannot unlock the repository"
        )
    if len(before) >= MAX_REPOSITORY_KEYS:
        raise OSError("NAS backup repository has too many keys to rotate safely")
    old_key_id = _current_key_id(before)
    before_ids = {str(item["id"]) for item in before}
    with (
        nas_data_backup._password_memfd(current_password) as current_descriptor,
        nas_data_backup._password_memfd(new_password) as new_descriptor,
    ):
        command = [
            *nas_data_backup._restic_base(repository, current_descriptor),
            "key",
            "add",
            "--new-password-file",
            f"/proc/self/fd/{new_descriptor}",
            "--user",
            "echo-os",
            "--host",
            "echo-os",
        ]
        completed = _invoke_restic_key(
            command,
            (current_descriptor, new_descriptor),
            runner=runner,
        )
    if completed.returncode != 0:
        raise OSError("NAS backup repository key add failed")
    try:
        after = _repository_keys(repository, new_password, runner=runner)
        if after is None:
            raise OSError("new NAS backup repository key could not be verified")
        new_key_id = _current_key_id(after)
        after_ids = {str(item["id"]) for item in after}
        if (
            new_key_id in before_ids
            or old_key_id not in after_ids
            or after_ids != before_ids | {new_key_id}
        ):
            raise OSError("NAS backup repository key transition is invalid")
    except Exception as exc:
        try:
            live = _repository_keys(repository, current_password, runner=runner)
            added_ids = (
                []
                if live is None
                else [str(item["id"]) for item in live if item["id"] not in before_ids]
            )
            if len(added_ids) != 1:
                raise OSError("new NAS backup repository key is ambiguous")
            _remove_repository_key(
                repository,
                current_password,
                added_ids[0],
                runner=runner,
            )
        except Exception as cleanup_exc:
            raise OSError(
                "NAS backup repository key verification failed; cleanup is required"
            ) from cleanup_exc
        raise exc
    return {
        "repository": repository,
        "oldKeyId": old_key_id,
        "newKeyId": new_key_id,
    }


def _remove_repository_key(
    repository: Path,
    authentication_password: bytes,
    key_id: str,
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> None:
    with nas_data_backup._password_memfd(authentication_password) as descriptor:
        completed = _invoke_restic_key(
            [
                *nas_data_backup._restic_base(repository, descriptor),
                "key",
                "remove",
                key_id,
            ],
            (descriptor,),
            runner=runner,
        )
    if completed.returncode != 0:
        raise OSError("NAS backup repository key removal failed")


def _verify_repository_password(
    desired: Mapping[str, Any],
    password: bytes,
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> dict[str, Any]:
    repository = _repository_path(desired)
    with nas_data_backup._password_memfd(password) as descriptor:
        repository_id = nas_data_backup._repository_id(repository, descriptor, runner)
        nas_data_backup._restic(
            [*nas_data_backup._restic_base(repository, descriptor), "check"],
            descriptor,
            runner,
            phase="credential_rotation",
        )
    return {"repositoryId": repository_id, "repositoryVerified": True}


def _revoke_repository_password(
    desired: Mapping[str, Any],
    authentication_password: bytes,
    rejected_password: bytes,
    preserve_key_id: str,
    *,
    runner: nas_data_backup.Runner = nas_data_backup._run,
) -> int:
    repository = _repository_path(desired)
    removed = 0
    while removed < MAX_REPOSITORY_KEYS:
        keys = _repository_keys(repository, rejected_password, runner=runner)
        if keys is None:
            return removed
        current = _current_key_id(keys)
        if current == preserve_key_id:
            raise OSError("new NAS backup repository key matched the old password")
        _remove_repository_key(
            repository,
            authentication_password,
            current,
            runner=runner,
        )
        removed += 1
    raise OSError("too many NAS backup repository keys use the old password")


def recover_rotation(
    *,
    receipt_path: Path = ROTATION_RECEIPT_PATH,
    credential_path: Path = CREDENTIAL_PATH,
    systemd_creds: Path = SYSTEMD_CREDS,
    trusted_uid: int = 0,
    credential_lock_path: Path = CREDENTIAL_LOCK_FILE,
    credential_runner: Callable[..., subprocess.CompletedProcess[bytes]] = (subprocess.run),
    operation_lock: Callable[[], Any] = nas_data_backup._operation_lock,
    repository_path_resolver: Callable[[Mapping[str, Any]], Path] = _repository_path,
    repository_key_reader: Callable[[Path, bytes], list[dict[str, Any]] | None] = _repository_keys,
    repository_password_verifier: Callable[
        [Mapping[str, Any], bytes], dict[str, Any]
    ] = _verify_repository_password,
    repository_password_revoker: Callable[
        [Mapping[str, Any], bytes, bytes, str], int
    ] = _revoke_repository_password,
    repository_key_remover: Callable[[Path, bytes, str], None] = (_remove_repository_key),
) -> dict[str, Any]:
    with _LOCK, _credential_lock(credential_lock_path, trusted_uid=trusted_uid):
        loaded = _load_rotation_receipt(receipt_path, trusted_uid=trusted_uid)
        if loaded is None:
            return {
                "schema": ROTATION_RECEIPT_SCHEMA,
                "recovered": False,
                "pathsRedacted": True,
            }
        if os.name == "posix" and os.geteuid() != trusted_uid:
            raise OSError("NAS backup credential rotation recovery requires root")
        receipt, receipt_identity = loaded
        with operation_lock():
            return _recover_rotation_locked(
                receipt,
                receipt_identity,
                receipt_path=receipt_path,
                credential_path=credential_path,
                systemd_creds=systemd_creds,
                trusted_uid=trusted_uid,
                credential_runner=credential_runner,
                repository_path_resolver=repository_path_resolver,
                repository_key_reader=repository_key_reader,
                repository_password_verifier=repository_password_verifier,
                repository_password_revoker=repository_password_revoker,
                repository_key_remover=repository_key_remover,
            )


def _connect_repository(desired: Mapping[str, Any], password: bytes) -> dict[str, Any]:
    repository, _nas = nas_data_backup._context(
        repository=Path(str(desired["repository"])),
        repository_mount=Path(str(desired["repositoryMount"])),
        deployment_root=schedule_runner.DEPLOYMENT_ROOT,
        appliance_env=schedule_runner.APPLIANCE_ENV,
        state_root_override=schedule_runner.STATE_ROOT,
        nas_root_override=schedule_runner.NAS_ROOT,
    )
    with nas_data_backup._operation_lock(), nas_data_backup._password_memfd(password) as descriptor:
        repository_id = nas_data_backup._repository_id(repository, descriptor, nas_data_backup._run)
        nas_data_backup._restic(
            [
                *nas_data_backup._restic_base(repository, descriptor),
                "check",
            ],
            descriptor,
            nas_data_backup._run,
        )
    return {
        "repositoryId": repository_id,
        "encrypted": True,
        "repositoryVerified": True,
        "fullReadVerified": False,
    }


def _prepare_repository(desired: Mapping[str, Any], password: bytes) -> dict[str, Any]:
    if desired["mode"] == "connect":
        return _connect_repository(desired, password)
    return nas_data_backup.init_repository(
        repository=Path(str(desired["repository"])),
        repository_mount=Path(str(desired["repositoryMount"])),
        deployment_root=schedule_runner.DEPLOYMENT_ROOT,
        appliance_env=schedule_runner.APPLIANCE_ENV,
        state_root_override=schedule_runner.STATE_ROOT,
        nas_root_override=schedule_runner.NAS_ROOT,
        password=password,
    )


def apply_credential(
    desired_state: Mapping[str, Any],
    plan_id: str,
    *,
    credential_path: Path = CREDENTIAL_PATH,
    systemd_creds: Path = SYSTEMD_CREDS,
    trusted_uid: int = 0,
    trusted_gid: int = 0,
    binding_key: bytes = DEFAULT_BINDING_KEY,
    credential_lock_path: Path = CREDENTIAL_LOCK_FILE,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]] = (
        _repository_binding
    ),
    repository_preparer: Callable[[Mapping[str, Any], bytes], dict[str, Any]] = (
        _prepare_repository
    ),
    credential_runner: Callable[..., subprocess.CompletedProcess[bytes]] = (subprocess.run),
) -> dict[str, Any]:
    if os.name == "posix" and os.geteuid() != trusted_uid:
        raise OSError("NAS backup credential provisioning requires root")
    with _LOCK, _credential_lock(credential_lock_path, trusted_uid=trusted_uid):
        context = _context(
            desired_state,
            credential_path=credential_path,
            systemd_creds=systemd_creds,
            trusted_uid=trusted_uid,
            binding_key=binding_key,
            repository_binding_reader=repository_binding_reader,
        )
        if context["planId"] != plan_id:
            raise NasBackupCredentialPolicyError(
                "NAS backup credential plan is stale; preview again"
            )
        desired = context["desired"]
        password = desired["password"].encode("utf-8")
        schedule_policy._assert_parent(credential_path, trusted_uid=trusted_uid)
        encrypted = _encrypt_and_verify(
            password, runner=credential_runner, systemd_creds=systemd_creds
        )
        repository_result = repository_preparer(desired, password)
        _atomic_write_new(credential_path, encrypted, uid=trusted_uid, gid=trusted_gid)
        identity = schedule_policy._safe_file_identity(
            credential_path,
            trusted_uid=trusted_uid,
            maximum=MAX_CREDENTIAL_BYTES,
            exact_mode=0o600,
        )
        if identity is None or identity["sha256"] != hashlib.sha256(encrypted).hexdigest():
            raise OSError("NAS backup credential could not be verified")
        return {
            **_public_plan(context),
            "applied": True,
            "verified": True,
            "repositoryId": repository_result["repositoryId"],
            "repositoryVerified": repository_result.get("repositoryVerified", True),
            "fullReadVerified": repository_result.get("fullReadVerified", False),
        }


def apply_rotation(
    desired_state: Mapping[str, Any],
    plan_id: str,
    *,
    credential_path: Path = CREDENTIAL_PATH,
    systemd_creds: Path = SYSTEMD_CREDS,
    trusted_uid: int = 0,
    trusted_gid: int = 0,
    binding_key: bytes = DEFAULT_BINDING_KEY,
    credential_lock_path: Path = CREDENTIAL_LOCK_FILE,
    receipt_path: Path = ROTATION_RECEIPT_PATH,
    repository_binding_reader: Callable[[Mapping[str, Any]], dict[str, Any]] = (
        _repository_binding
    ),
    credential_runner: Callable[..., subprocess.CompletedProcess[bytes]] = (subprocess.run),
    operation_lock: Callable[[], Any] = nas_data_backup._operation_lock,
    repository_path_resolver: Callable[[Mapping[str, Any]], Path] = _repository_path,
    repository_key_reader: Callable[[Path, bytes], list[dict[str, Any]] | None] = _repository_keys,
    repository_key_adder: Callable[
        [Mapping[str, Any], bytes, bytes], dict[str, Any]
    ] = _add_repository_key,
    repository_password_verifier: Callable[
        [Mapping[str, Any], bytes], dict[str, Any]
    ] = _verify_repository_password,
    repository_password_revoker: Callable[
        [Mapping[str, Any], bytes, bytes, str], int
    ] = _revoke_repository_password,
    repository_key_remover: Callable[[Path, bytes, str], None] = (_remove_repository_key),
) -> dict[str, Any]:
    if os.name == "posix" and os.geteuid() != trusted_uid:
        raise OSError("NAS backup credential rotation requires root")
    with _LOCK, _credential_lock(credential_lock_path, trusted_uid=trusted_uid):
        pending = _load_rotation_receipt(receipt_path, trusted_uid=trusted_uid)
        if pending is not None:
            receipt, receipt_identity = pending
            with operation_lock():
                _recover_rotation_locked(
                    receipt,
                    receipt_identity,
                    receipt_path=receipt_path,
                    credential_path=credential_path,
                    systemd_creds=systemd_creds,
                    trusted_uid=trusted_uid,
                    credential_runner=credential_runner,
                    repository_path_resolver=repository_path_resolver,
                    repository_key_reader=repository_key_reader,
                    repository_password_verifier=repository_password_verifier,
                    repository_password_revoker=repository_password_revoker,
                    repository_key_remover=repository_key_remover,
                )
        context = _rotation_context(
            desired_state,
            credential_path=credential_path,
            systemd_creds=systemd_creds,
            trusted_uid=trusted_uid,
            binding_key=binding_key,
            repository_binding_reader=repository_binding_reader,
        )
        if context["planId"] != plan_id:
            raise NasBackupCredentialPolicyError(
                "NAS backup credential rotation plan is stale; preview again"
            )
        desired = context["desired"]
        current_password = desired["currentPassword"].encode("utf-8")
        new_password = desired["newPassword"].encode("utf-8")
        old_encrypted, old_identity = _read_private_credential(
            credential_path, trusted_uid=trusted_uid
        )
        if old_identity != context["credentialPathIdentity"]:
            raise NasBackupCredentialPolicyError(
                "NAS backup credential rotation plan is stale; preview again"
            )
        stored_password = _run_systemd_creds(
            ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
            old_encrypted,
            runner=credential_runner,
            systemd_creds=systemd_creds,
        )
        if not hmac.compare_digest(stored_password, current_password):
            raise NasBackupCredentialPolicyError(
                "current NAS backup password does not match the configured credential"
            )
        schedule_policy._assert_parent(credential_path, trusted_uid=trusted_uid)
        schedule_policy._assert_parent(receipt_path, trusted_uid=trusted_uid)
        new_encrypted = _encrypt_and_verify(
            new_password, runner=credential_runner, systemd_creds=systemd_creds
        )
        transition: dict[str, Any] | None = None
        switched = False
        with operation_lock():
            current_repository = repository_password_verifier(desired, current_password)
            repository = repository_path_resolver(desired)
            before_keys = repository_key_reader(repository, current_password)
            if (
                before_keys is None
                or not 1 <= len(before_keys) < MAX_REPOSITORY_KEYS
                or sum(item["current"] for item in before_keys) != 1
            ):
                raise OSError("NAS backup repository keys cannot be bound for rotation")
            receipt_payload = _rotation_receipt_payload(
                context=context,
                repository_id=str(current_repository["repositoryId"]),
                old_encrypted=old_encrypted,
                new_encrypted=new_encrypted,
                before_keys=before_keys,
            )
            _atomic_write_new(
                receipt_path,
                receipt_payload,
                uid=trusted_uid,
                gid=trusted_gid,
            )
            loaded_receipt = _load_rotation_receipt(receipt_path, trusted_uid=trusted_uid)
            if loaded_receipt is None:
                raise OSError("NAS backup credential rotation receipt was not written")
            _receipt, written_receipt_identity = loaded_receipt
            try:
                transition = repository_key_adder(desired, current_password, new_password)
                new_repository = repository_password_verifier(desired, new_password)
                if current_repository.get("repositoryId") != new_repository.get("repositoryId"):
                    raise OSError("NAS backup repository identity changed during rotation")
                try:
                    _atomic_replace_expected(
                        credential_path,
                        new_encrypted,
                        old_identity,
                        uid=trusted_uid,
                        gid=trusted_gid,
                    )
                    switched = True
                except Exception:
                    live = schedule_policy._safe_file_identity(
                        credential_path,
                        trusted_uid=trusted_uid,
                        maximum=MAX_CREDENTIAL_BYTES,
                        exact_mode=0o600,
                    )
                    switched = bool(
                        live and live.get("sha256") == hashlib.sha256(new_encrypted).hexdigest()
                    )
                    raise
                removed = repository_password_revoker(
                    desired,
                    new_password,
                    current_password,
                    str(transition["newKeyId"]),
                )
                _remove_rotation_receipt(
                    receipt_path,
                    written_receipt_identity,
                    trusted_uid=trusted_uid,
                )
            except Exception as exc:
                cleanup_error: Exception | None = None
                if transition is not None and not switched:
                    try:
                        repository_key_remover(
                            Path(transition["repository"]),
                            current_password,
                            str(transition["newKeyId"]),
                        )
                    except Exception as cleanup_exc:
                        cleanup_error = cleanup_exc
                    if cleanup_error is None:
                        try:
                            _remove_rotation_receipt(
                                receipt_path,
                                written_receipt_identity,
                                trusted_uid=trusted_uid,
                            )
                        except Exception as cleanup_exc:
                            cleanup_error = cleanup_exc
                if cleanup_error is not None:
                    raise OSError(
                        "NAS backup credential rotation failed; repository key cleanup is required"
                    ) from cleanup_error
                raise exc
        live_payload, live_identity = _read_private_credential(
            credential_path, trusted_uid=trusted_uid
        )
        if live_identity["sha256"] != hashlib.sha256(
            new_encrypted
        ).hexdigest() or not hmac.compare_digest(live_payload, new_encrypted):
            raise OSError("rotated NAS backup credential could not be verified")
        decrypted = _run_systemd_creds(
            ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
            live_payload,
            runner=credential_runner,
            systemd_creds=systemd_creds,
        )
        if not hmac.compare_digest(decrypted, new_password):
            raise OSError("rotated NAS backup credential could not be decrypted")
        return {
            **_public_rotation_plan(context),
            "applied": True,
            "verified": True,
            "repositoryId": current_repository["repositoryId"],
            "repositoryVerified": True,
            "oldPasswordRevoked": True,
            "removedKeyCount": removed,
            "recoveryReceiptCleared": True,
        }


__all__ = [
    "CREDENTIAL_NAME",
    "CREDENTIAL_LOCK_FILE",
    "CREDENTIAL_PATH",
    "DEFAULT_BINDING_KEY",
    "DESIRED_SCHEMA",
    "NasBackupCredentialPolicyError",
    "PLAN_SCHEMA",
    "ROTATION_DESIRED_SCHEMA",
    "ROTATION_PLAN_SCHEMA",
    "ROTATION_RECEIPT_PATH",
    "ROTATION_RECEIPT_SCHEMA",
    "SYSTEMD_CREDS",
    "apply_credential",
    "apply_rotation",
    "plan_credential",
    "plan_rotation",
    "recover_rotation",
    "rotation_recovery_pending",
]
