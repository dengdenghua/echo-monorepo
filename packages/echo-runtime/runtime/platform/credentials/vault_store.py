"""Encrypted Credential Vault for secret isolation.

Unlike raw settings or env maps, the Credential Vault separates opaque
``vault://<id>`` handles from the underlying secret values:

* Models, UI listings, and REST responses only ever see metadata +
  ``secret_preview = "••••••"`` — plaintext secrets never leave this module
  over HTTP or into prompt context.
* Runtime browser / HTTP / tool injectors call :meth:`resolve_handle` with the
  target domain; the store verifies domain scoping before decrypting and
  injecting the secret at the execution boundary.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from runtime.platform.credentials.secret_store import get_or_create_fernet_key
from runtime.platform.io import (
    JsonMutation,
    forget_snapshot_read,
    mutate_json_file,
    read_json_file,
    snapshot_read,
)
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import tenant_scoped_path

VAULT_SCHEMA = "echo.credential_vault.v1"
VAULT_STATE_FILE = app_paths().data_dir / "credentials" / "vault.json"
VALID_KINDS = frozenset({"login", "api_token", "header", "cookie"})
_SAFE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_MAX_ENTRIES = 500
_KEY_NAME = "echo-credential-vault-v1"
_KEY_ENV = "ECHO_CREDENTIAL_VAULT_KEY"
_SNAPSHOT_KEY = "credential-vault-entries"


def _now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _slugify(label: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", label.strip().lower()).strip("-")
    base = cleaned[:40] if cleaned else "cred"
    if not _SAFE_ID.fullmatch(base):
        base = "cred"
    return f"{base}-{secrets.token_hex(3)}"


def normalize_vault_domain(raw: str | None) -> str:
    text = (raw or "").strip().lower()
    if not text:
        return ""
    candidate = text if "://" in text else f"https://{text}"
    parsed = urlparse(candidate)
    return (parsed.hostname or "").strip().lower().rstrip(".")


def _domain_matches(allowed_domain: str, target_domain: str | None) -> bool:
    allowed = normalize_vault_domain(allowed_domain)
    if not allowed:
        return True
    target = normalize_vault_domain(target_domain)
    if not target:
        return False
    return target == allowed or target.endswith(f".{allowed}")


def _local_key_material(vault_path: Path) -> bytes:
    """Resolve an encryption key from env/keychain, or a 0600 sidecar key."""
    fernet_key = get_or_create_fernet_key(_KEY_NAME, env_var=_KEY_ENV)
    if fernet_key:
        return fernet_key.encode("ascii")

    key_file = vault_path.with_suffix(".key")
    if key_file.is_file():
        raw = key_file.read_text(encoding="utf-8").strip()
        if raw:
            return raw.encode("ascii")

    key_file.parent.mkdir(parents=True, exist_ok=True)
    try:
        from cryptography.fernet import Fernet

        generated = Fernet.generate_key().decode("ascii")
    except Exception:
        generated = base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")

    fd = os.open(str(key_file), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, generated.encode("ascii"))
    finally:
        os.close(fd)
    return generated.encode("ascii")


def _encrypt_secret(plaintext: str, vault_path: Path) -> str:
    key_bytes = _local_key_material(vault_path)
    try:
        from cryptography.fernet import Fernet

        token = Fernet(key_bytes).encrypt(plaintext.encode("utf-8")).decode("ascii")
        return f"fernet:{token}"
    except Exception:
        nonce = secrets.token_bytes(16)
        raw = plaintext.encode("utf-8")
        stream = _xor_keystream(key_bytes, nonce, len(raw))
        cipher = bytes(a ^ b for a, b in zip(raw, stream, strict=True))
        mac = hmac.new(key_bytes, nonce + cipher, hashlib.sha256).digest()
        blob = base64.urlsafe_b64encode(nonce + mac + cipher).decode("ascii")
        return f"sealed:{blob}"


def _decrypt_secret(token: str, vault_path: Path) -> str:
    key_bytes = _local_key_material(vault_path)
    if token.startswith("fernet:"):
        from cryptography.fernet import Fernet

        payload = token[len("fernet:") :].encode("ascii")
        return Fernet(key_bytes).decrypt(payload).decode("utf-8")
    if token.startswith("sealed:"):
        packed = base64.urlsafe_b64decode(token[len("sealed:") :].encode("ascii"))
        if len(packed) < 48:
            raise ValueError("corrupt vault ciphertext")
        nonce = packed[:16]
        mac = packed[16:48]
        cipher = packed[48:]
        expected = hmac.new(key_bytes, nonce + cipher, hashlib.sha256).digest()
        if not hmac.compare_digest(mac, expected):
            raise ValueError("vault ciphertext MAC mismatch")
        stream = _xor_keystream(key_bytes, nonce, len(cipher))
        raw = bytes(a ^ b for a, b in zip(cipher, stream, strict=True))
        return raw.decode("utf-8")
    raise ValueError("unsupported vault cipher scheme")


def _xor_keystream(key_bytes: bytes, nonce: bytes, length: int) -> bytes:
    chunks: list[bytes] = []
    counter = 0
    while sum(len(c) for c in chunks) < length:
        block = hmac.new(
            key_bytes,
            nonce + counter.to_bytes(4, "big"),
            hashlib.sha256,
        ).digest()
        chunks.append(block)
        counter += 1
    return b"".join(chunks)[:length]


def _default_payload() -> dict[str, Any]:
    return {"schema": VAULT_SCHEMA, "records": {}}


def _validate_payload(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != VAULT_SCHEMA:
        raise RuntimeError("credential vault state is invalid")
    records = payload.get("records")
    if not isinstance(records, dict) or len(records) > _MAX_ENTRIES:
        raise RuntimeError("credential vault state is invalid")
    for entry_id, record in records.items():
        if not isinstance(entry_id, str) or not _SAFE_ID.fullmatch(entry_id):
            raise RuntimeError("credential vault record id is invalid")
        if not isinstance(record, dict):
            raise RuntimeError("credential vault record is invalid")
        if not isinstance(record.get("label"), str) or not record["label"].strip():
            raise RuntimeError("credential vault label is invalid")
        if not isinstance(record.get("secret_ciphertext"), str):
            raise RuntimeError("credential vault ciphertext is invalid")


def _mask_entry(entry_id: str, record: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": entry_id,
        "handle": f"vault://{entry_id}",
        "label": str(record.get("label") or entry_id),
        "kind": str(record.get("kind") or "login"),
        "domain": str(record.get("domain") or ""),
        "username": str(record.get("username") or ""),
        "secret_preview": "••••••",
        "created_at": str(record.get("created_at") or ""),
        "updated_at": str(record.get("updated_at") or ""),
        "last_used_at": record.get("last_used_at") or None,
    }


class CredentialVaultStore:
    """Encrypted credential vault keeping plaintext out of LLM & REST listings."""

    def __init__(self, path: str | Path | None = None) -> None:
        self.path = Path(path or VAULT_STATE_FILE)

    def _effective_path(self) -> Path:
        from runtime.platform.capabilities.tenant_context import (
            current_capability_scope,
        )

        return tenant_scoped_path(self.path, current_capability_scope())

    def _read(self) -> dict[str, Any]:
        path = self._effective_path()
        return snapshot_read(
            (_SNAPSHOT_KEY, path),
            lambda: read_json_file(
                path,
                default_factory=_default_payload,
                validate=_validate_payload,
            ),
        )

    def _mutate(self, operation: Any) -> Any:
        path = self._effective_path()
        try:
            return mutate_json_file(
                path,
                default_factory=_default_payload,
                validate=_validate_payload,
                mutate=operation,
            )
        finally:
            forget_snapshot_read((_SNAPSHOT_KEY, path))

    def list_entries(self) -> list[dict[str, Any]]:
        records = self._read().get("records", {})
        items = [_mask_entry(entry_id, rec) for entry_id, rec in records.items()]
        items.sort(key=lambda item: item.get("updated_at", ""), reverse=True)
        return items

    def upsert_entry(
        self,
        *,
        label: str,
        secret: str,
        entry_id: str | None = None,
        kind: str = "login",
        domain: str = "",
        username: str = "",
    ) -> dict[str, Any]:
        clean_label = (label or "").strip()
        if not clean_label or len(clean_label) > 80:
            raise ValueError("credential label must be 1..80 characters")
        if not isinstance(secret, str) or not secret:
            raise ValueError("credential secret must not be empty")
        clean_kind = (kind or "login").strip()
        if clean_kind not in VALID_KINDS:
            raise ValueError("unsupported credential kind")
        clean_domain = normalize_vault_domain(domain)
        clean_user = (username or "").strip()[:160]

        if entry_id is not None:
            resolved_id = entry_id.strip().lower()
            if not _SAFE_ID.fullmatch(resolved_id):
                raise ValueError("invalid credential id")
        else:
            resolved_id = _slugify(clean_label)

        vault_path = self._effective_path()
        ciphertext = _encrypt_secret(secret, vault_path)
        now = _now()

        def _op(data: dict[str, Any]) -> JsonMutation[dict[str, Any]]:
            records = data.setdefault("records", {})
            if resolved_id not in records and len(records) >= _MAX_ENTRIES:
                raise ValueError("credential vault limit reached")
            prev = records.get(resolved_id) or {}
            record = {
                "label": clean_label,
                "kind": clean_kind,
                "domain": clean_domain,
                "username": clean_user,
                "secret_ciphertext": ciphertext,
                "created_at": prev.get("created_at") or now,
                "updated_at": now,
                "last_used_at": prev.get("last_used_at"),
            }
            records[resolved_id] = record
            return JsonMutation(value=_mask_entry(resolved_id, record), changed=True)

        return self._mutate(_op)

    def delete_entry(self, entry_id: str) -> bool:
        clean_id = (entry_id or "").strip().lower()
        if not _SAFE_ID.fullmatch(clean_id):
            return False

        def _op(data: dict[str, Any]) -> JsonMutation[bool]:
            records = data.get("records", {})
            if clean_id not in records:
                return JsonMutation(value=False, changed=False)
            del records[clean_id]
            return JsonMutation(value=True, changed=True)

        return bool(self._mutate(_op))

    def resolve_handle(
        self,
        handle: str,
        *,
        domain: str | None = None,
    ) -> dict[str, str] | None:
        raw = (handle or "").strip()
        if raw.startswith("vault://"):
            entry_id = raw[len("vault://") :].strip().lower()
        else:
            entry_id = raw.lower()
        if not _SAFE_ID.fullmatch(entry_id):
            return None

        payload = self._read()
        record = payload.get("records", {}).get(entry_id)
        if not isinstance(record, dict):
            return None
        if not _domain_matches(str(record.get("domain") or ""), domain):
            raise PermissionError(
                f"vault handle {entry_id!r} is restricted to domain {record.get('domain')!r}"
            )

        secret = _decrypt_secret(
            str(record["secret_ciphertext"]),
            self._effective_path(),
        )
        now = _now()

        def _touch(data: dict[str, Any]) -> JsonMutation[None]:
            rec = data.get("records", {}).get(entry_id)
            if isinstance(rec, dict):
                rec["last_used_at"] = now
                return JsonMutation(value=None, changed=True)
            return JsonMutation(value=None, changed=False)

        self._mutate(_touch)
        return {
            "handle": f"vault://{entry_id}",
            "username": str(record.get("username") or ""),
            "secret": secret,
            "domain": str(record.get("domain") or ""),
            "kind": str(record.get("kind") or "login"),
        }


__all__ = [
    "CredentialVaultStore",
    "VAULT_SCHEMA",
    "VALID_KINDS",
    "normalize_vault_domain",
]
