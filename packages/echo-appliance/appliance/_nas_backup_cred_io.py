"""Low-level validation, encryption, and file locking for NAS backup credentials."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import stat
import subprocess
import tempfile
import threading
from collections.abc import Callable, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from appliance import nas_backup_schedule_policy as schedule_policy
from deploy.appliance import nas_data_backup
from deploy.appliance import nas_data_backup_schedule_runner as schedule_runner

DESIRED_SCHEMA = "echo.nas-data-backup-credential-desired.v1"
PLAN_SCHEMA = "echo.nas-data-backup-credential-plan.v1"
ROTATION_DESIRED_SCHEMA = "echo.nas-data-backup-credential-rotation-desired.v1"
ROTATION_PLAN_SCHEMA = "echo.nas-data-backup-credential-rotation-plan.v1"
CREDENTIAL_NAME = "echo-nas-backup-password"
CREDENTIAL_PATH = schedule_policy.CREDENTIAL_PATH
SYSTEMD_CREDS = Path("/usr/bin/systemd-creds")
CREDENTIAL_LOCK_FILE = Path("/run/echo-os/nas-backup-credential.lock")
ROTATION_RECEIPT_PATH = Path("/etc/credstore.encrypted/echo-nas-backup-password.rotation")
ROTATION_RECEIPT_SCHEMA = "echo.nas-data-backup-credential-rotation-receipt.v1"
MAX_PASSWORD_BYTES = nas_data_backup.MAX_PASSWORD_BYTES
MAX_CREDENTIAL_BYTES = schedule_policy.MAX_CREDENTIAL_BYTES
MAX_ROTATION_RECEIPT_BYTES = 128 * 1024
MAX_TOOL_BYTES = 64 * 1024 * 1024
MAX_REPOSITORY_KEYS = 128
DEFAULT_BINDING_KEY = hashlib.sha256(b"echo-development-nas-backup-binding").digest()
_LOCK = threading.RLock()


class NasBackupCredentialPolicyError(ValueError):
    """The requested credential provisioning state is invalid."""


def _canonical(value: Any) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _validate_password(value: Any, *, label: str) -> str:
    if not isinstance(value, str):
        raise NasBackupCredentialPolicyError(f"{label} is invalid")
    encoded = value.encode("utf-8")
    if not 12 <= len(encoded) <= MAX_PASSWORD_BYTES or any(
        token in encoded for token in (b"\0", b"\r", b"\n")
    ):
        raise NasBackupCredentialPolicyError(f"{label} must contain 12 to 4096 safe UTF-8 bytes")
    return value


def _validate_desired(value: Mapping[str, Any]) -> dict[str, Any]:
    if (
        set(value)
        != {
            "schema",
            "mode",
            "repository",
            "repositoryMount",
            "password",
        }
        or value.get("schema") != DESIRED_SCHEMA
    ):
        raise NasBackupCredentialPolicyError("NAS backup credential request has an invalid schema")
    mode = value.get("mode")
    if mode not in {"initialize", "connect"}:
        raise NasBackupCredentialPolicyError("NAS backup repository mode is invalid")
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
        raise NasBackupCredentialPolicyError(str(exc)) from exc
    password = _validate_password(value.get("password"), label="NAS backup password")
    return {
        "schema": DESIRED_SCHEMA,
        "mode": mode,
        "repository": config["repository"],
        "repositoryMount": config["repositoryMount"],
        "password": password,
    }


def _validate_rotation_desired(value: Mapping[str, Any]) -> dict[str, Any]:
    if (
        set(value)
        != {
            "schema",
            "repository",
            "repositoryMount",
            "currentPassword",
            "newPassword",
        }
        or value.get("schema") != ROTATION_DESIRED_SCHEMA
    ):
        raise NasBackupCredentialPolicyError(
            "NAS backup credential rotation request has an invalid schema"
        )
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
        raise NasBackupCredentialPolicyError(str(exc)) from exc
    current_password = _validate_password(
        value.get("currentPassword"), label="current NAS backup password"
    )
    new_password = _validate_password(value.get("newPassword"), label="new NAS backup password")
    if hmac.compare_digest(current_password.encode("utf-8"), new_password.encode("utf-8")):
        raise NasBackupCredentialPolicyError(
            "new NAS backup password must differ from the current password"
        )
    return {
        "schema": ROTATION_DESIRED_SCHEMA,
        "repository": config["repository"],
        "repositoryMount": config["repositoryMount"],
        "currentPassword": current_password,
        "newPassword": new_password,
    }


def _tool_identity(path: Path, *, trusted_uid: int) -> dict[str, int]:
    metadata = path.lstat()
    if (
        not stat.S_ISREG(metadata.st_mode)
        or stat.S_ISLNK(metadata.st_mode)
        or metadata.st_uid != trusted_uid
        or metadata.st_size < 1
        or metadata.st_size > MAX_TOOL_BYTES
        or (os.name == "posix" and stat.S_IMODE(metadata.st_mode) & 0o022)
    ):
        raise OSError("NAS backup credential runtime is unsafe")
    return {
        "device": metadata.st_dev,
        "inode": metadata.st_ino,
        "size": metadata.st_size,
        "mtimeNs": metadata.st_mtime_ns,
    }


def _run_systemd_creds(
    arguments: list[str],
    payload: bytes,
    *,
    runner: Callable[..., subprocess.CompletedProcess[bytes]],
    systemd_creds: Path,
) -> bytes:
    try:
        completed = runner(
            [str(systemd_creds), *arguments],
            input=payload,
            capture_output=True,
            timeout=30,
            check=False,
            env={**os.environ, "LC_ALL": "C", "LANG": "C"},
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise OSError("NAS backup credential encryption tool failed") from exc
    if (
        completed.returncode != 0
        or not 1 <= len(completed.stdout) <= MAX_CREDENTIAL_BYTES
        or len(completed.stderr) > MAX_CREDENTIAL_BYTES
    ):
        raise OSError("NAS backup credential encryption tool failed")
    return completed.stdout


def _encrypt_and_verify(
    password: bytes,
    *,
    runner: Callable[..., subprocess.CompletedProcess[bytes]],
    systemd_creds: Path,
) -> bytes:
    encrypted = _run_systemd_creds(
        ["encrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
        password,
        runner=runner,
        systemd_creds=systemd_creds,
    )
    decrypted = _run_systemd_creds(
        ["decrypt", f"--name={CREDENTIAL_NAME}", "-", "-"],
        encrypted,
        runner=runner,
        systemd_creds=systemd_creds,
    )
    if not hmac.compare_digest(decrypted, password):
        raise OSError("NAS backup credential encryption verification failed")
    return encrypted


@contextmanager
def _credential_lock(path: Path = CREDENTIAL_LOCK_FILE, *, trusted_uid: int = 0):
    if os.name != "posix":
        yield
        return
    import fcntl

    nas_data_backup._ensure_lock_directory(path.parent, trusted_uid=trusted_uid)
    flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_CLOEXEC", 0)
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    descriptor = os.open(path, flags, 0o600)
    try:
        metadata = os.fstat(descriptor)
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != trusted_uid:
            raise OSError("NAS backup credential lock is unsafe")
        os.fchmod(descriptor, 0o600)
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise OSError("another NAS backup credential operation is active") from exc
        yield
    finally:
        os.close(descriptor)


def _atomic_write_new(path: Path, payload: bytes, *, uid: int, gid: int) -> None:
    descriptor, name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temporary = Path(name)
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(descriptor, 0o600)
        if hasattr(os, "fchown"):
            os.fchown(descriptor, uid, gid)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.link(temporary, path)
        except FileExistsError as exc:
            raise NasBackupCredentialPolicyError(
                "NAS backup credential was configured concurrently"
            ) from exc
        temporary.unlink()
        if os.name == "posix":
            directory = os.open(path.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        temporary.unlink(missing_ok=True)


def _read_private_file(
    path: Path,
    *,
    trusted_uid: int,
    maximum: int,
    label: str,
) -> tuple[bytes, dict[str, Any]]:
    flags = os.O_RDONLY | getattr(os, "O_CLOEXEC", 0) | getattr(os, "O_BINARY", 0)
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    descriptor = os.open(path, flags)
    try:
        before = os.fstat(descriptor)
        if (
            not stat.S_ISREG(before.st_mode)
            or before.st_uid != trusted_uid
            or not 1 <= before.st_size <= maximum
            or (os.name == "posix" and stat.S_IMODE(before.st_mode) != 0o600)
        ):
            raise OSError(f"{label} is unsafe")
        payload = bytearray()
        while len(payload) <= maximum:
            chunk = os.read(descriptor, min(8192, maximum + 1 - len(payload)))
            if not chunk:
                break
            payload.extend(chunk)
        after = os.fstat(descriptor)
        if len(payload) != before.st_size or (
            before.st_dev,
            before.st_ino,
            before.st_size,
            before.st_mtime_ns,
            before.st_ctime_ns,
        ) != (
            after.st_dev,
            after.st_ino,
            after.st_size,
            after.st_mtime_ns,
            after.st_ctime_ns,
        ):
            raise OSError(f"{label} changed while reading")
    finally:
        os.close(descriptor)
    raw = bytes(payload)
    return raw, {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "device": before.st_dev,
        "inode": before.st_ino,
        "size": before.st_size,
        "mtimeNs": before.st_mtime_ns,
    }


def _read_private_credential(path: Path, *, trusted_uid: int) -> tuple[bytes, dict[str, Any]]:
    return _read_private_file(
        path,
        trusted_uid=trusted_uid,
        maximum=MAX_CREDENTIAL_BYTES,
        label="NAS backup credential",
    )


def _atomic_replace_expected(
    path: Path,
    payload: bytes,
    expected_identity: Mapping[str, Any],
    *,
    uid: int,
    gid: int,
) -> None:
    descriptor, name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    temporary = Path(name)
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(descriptor, 0o600)
        if hasattr(os, "fchown"):
            os.fchown(descriptor, uid, gid)
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        current = schedule_policy._safe_file_identity(
            path,
            trusted_uid=uid,
            maximum=MAX_CREDENTIAL_BYTES,
            exact_mode=0o600,
        )
        if current != dict(expected_identity):
            raise NasBackupCredentialPolicyError("NAS backup credential changed concurrently")
        os.replace(temporary, path)
        if os.name == "posix":
            directory = os.open(path.parent, os.O_RDONLY | getattr(os, "O_DIRECTORY", 0))
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        temporary.unlink(missing_ok=True)
