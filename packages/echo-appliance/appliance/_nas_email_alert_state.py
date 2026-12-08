"""Encrypted state validation and schemas for NAS SMTP alert delivery."""

from __future__ import annotations

import base64
import hashlib
import ipaddress
import json
import os
import re
import stat
from collections.abc import Mapping
from datetime import UTC, datetime
from email.utils import parseaddr
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from appliance.nas_alert_delivery import (
    MAX_TRACKED_ALERTS,
    NasAlertDeliveryError,
)

EMAIL_ALERT_DELIVERY_FILENAME = "nas-email-alert-delivery.json"
EMAIL_ALERT_DELIVERY_SCHEMA = "echo.nas-alert-email.v1"
EMAIL_ALERT_DELIVERY_ENVELOPE_SCHEMA = "echo.nas-alert-email.encrypted.v1"
EMAIL_ALERT_CONFIGURE_ACTION = "notifications.email.configure"
EMAIL_ALERT_TEST_ACTION = "notifications.email.test"
MAX_EMAIL_ALERT_DELIVERY_BYTES = 256 * 1024
MAX_SMTP_DESTINATION_ADDRESSES = 8
MAX_SMTP_MESSAGE_BYTES = 128 * 1024
DEFAULT_INTERVAL_SECONDS = 300
SMTP_TIMEOUT_SECONDS = 10.0
_AAD = b"echo-os/nas-email-alert-delivery/v1"
_EMAIL_PATTERN = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?"
)
_HOST_LABEL = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?")


class EmailDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    enabled: bool
    smtp_host: SecretStr | None = Field(default=None, alias="smtpHost", max_length=253)
    smtp_port: int = Field(default=465, alias="smtpPort")
    username: SecretStr | None = Field(default=None, max_length=320)
    password: SecretStr | None = Field(default=None, max_length=4096)
    from_address: SecretStr | None = Field(default=None, alias="fromAddress", max_length=320)
    recipient: SecretStr | None = Field(default=None, max_length=320)

    @model_validator(mode="after")
    def validate_enabled_destination(self) -> EmailDesiredState:
        if self.smtp_port not in {465, 587}:
            raise ValueError("SMTP port must be 465 or 587")
        if self.enabled and any(
            value is None or not value.get_secret_value().strip()
            for value in (
                self.smtp_host,
                self.username,
                self.password,
                self.from_address,
                self.recipient,
            )
        ):
            raise ValueError("enabled email delivery requires complete SMTP settings")
        return self


class EmailApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_id: str = Field(alias="planId", pattern=r"^[0-9a-f]{64}$")


def _timestamp(value: datetime | None = None) -> str:
    return (
        (value or datetime.now(UTC))
        .astimezone(UTC)
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )


def _optional_timestamp(value: Any) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 32:
        raise ValueError("invalid email alert timestamp")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("email alert timestamp lacks a timezone")
    return _timestamp(parsed)


def _identifier(value: Any) -> str:
    if (
        not isinstance(value, str)
        or not value
        or len(value) > 128
        or any(character < " " for character in value)
    ):
        raise ValueError("invalid email alert identifier")
    return value


def _smtp_host(value: str) -> str:
    candidate = value.strip().rstrip(".")
    try:
        host = candidate.encode("idna").decode("ascii").lower()
        ipaddress.ip_address(host)
    except UnicodeError as exc:
        raise NasAlertDeliveryError(422, "SMTP hostname is invalid") from exc
    except ValueError:
        pass
    else:
        raise NasAlertDeliveryError(422, "SMTP hostname must be a DNS name")
    labels = host.split(".")
    if (
        not host
        or len(host) > 253
        or len(labels) < 2
        or host == "localhost"
        or host.endswith(".localhost")
        or any(_HOST_LABEL.fullmatch(label) is None for label in labels)
    ):
        raise NasAlertDeliveryError(422, "SMTP hostname is invalid")
    return host


def _smtp_credential(value: str, *, label: str, maximum: int) -> str:
    if (
        not 1 <= len(value) <= maximum
        or any(ord(character) < 0x21 or ord(character) > 0x7E for character in value)
        or "\r" in value
        or "\n" in value
    ):
        raise NasAlertDeliveryError(422, f"SMTP {label} contains invalid characters")
    return value


def _email_address(value: str, *, label: str) -> str:
    candidate = value.strip()
    parsed_name, parsed_address = parseaddr(candidate)
    if (
        parsed_name
        or parsed_address != candidate
        or len(candidate) > 320
        or _EMAIL_PATTERN.fullmatch(candidate) is None
        or ".." in candidate
    ):
        raise NasAlertDeliveryError(422, f"SMTP {label} address is invalid")
    local, domain = candidate.rsplit("@", 1)
    try:
        normalized_domain = domain.encode("idna").decode("ascii").lower()
    except UnicodeError as exc:
        raise NasAlertDeliveryError(422, f"SMTP {label} address is invalid") from exc
    if len(normalized_domain) > 253 or any(
        _HOST_LABEL.fullmatch(part) is None for part in normalized_domain.split(".")
    ):
        raise NasAlertDeliveryError(422, f"SMTP {label} address is invalid")
    return f"{local}@{normalized_domain}"


def _recipient_hint(value: str | None) -> str | None:
    if value is None:
        return None
    local, domain = value.rsplit("@", 1)
    return f"{local[:1]}***@{domain}"


def _empty_state() -> dict[str, Any]:
    return {
        "schema": EMAIL_ALERT_DELIVERY_SCHEMA,
        "enabled": False,
        "smtpHost": None,
        "smtpPort": 465,
        "username": None,
        "password": None,
        "fromAddress": None,
        "recipient": None,
        "deliveredIds": [],
        "consecutiveFailures": 0,
        "nextRetryAt": None,
        "lastAttemptAt": None,
        "lastSuccessAt": None,
        "lastError": None,
    }


def _validated_config(value: Mapping[str, Any]) -> dict[str, Any]:
    host = _smtp_host(str(value.get("smtpHost", "")))
    port = value.get("smtpPort")
    if isinstance(port, bool) or port not in {465, 587}:
        raise ValueError("invalid SMTP port")
    username = _smtp_credential(str(value.get("username", "")), label="username", maximum=320)
    password = _smtp_credential(str(value.get("password", "")), label="password", maximum=4096)
    from_address = _email_address(str(value.get("fromAddress", "")), label="sender")
    recipient = _email_address(str(value.get("recipient", "")), label="recipient")
    return {
        "smtpHost": host,
        "smtpPort": port,
        "username": username,
        "password": password,
        "fromAddress": from_address,
        "recipient": recipient,
    }


def _validate_state(value: Any) -> dict[str, Any]:
    expected = set(_empty_state())
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("invalid email alert delivery state fields")
    if value.get("schema") != EMAIL_ALERT_DELIVERY_SCHEMA or not isinstance(
        value.get("enabled"), bool
    ):
        raise ValueError("unsupported email alert delivery state")
    configured = value.get("smtpHost") is not None
    if value["enabled"] and not configured:
        raise ValueError("enabled email alert delivery lacks SMTP configuration")
    if configured:
        try:
            config = _validated_config(value)
        except NasAlertDeliveryError as exc:
            raise ValueError("invalid SMTP configuration") from exc
    else:
        if (
            any(
                value.get(key) is not None
                for key in ("username", "password", "fromAddress", "recipient")
            )
            or value.get("smtpPort") != 465
        ):
            raise ValueError("disabled email alert delivery contains partial SMTP configuration")
        config = {
            "smtpHost": None,
            "smtpPort": 465,
            "username": None,
            "password": None,
            "fromAddress": None,
            "recipient": None,
        }
    delivered = value.get("deliveredIds")
    if not isinstance(delivered, list) or len(delivered) > MAX_TRACKED_ALERTS:
        raise ValueError("invalid email alert delivery cursor")
    identifiers = [_identifier(item) for item in delivered]
    if len(set(identifiers)) != len(identifiers):
        raise ValueError("duplicate email alert delivery cursor")
    failures = value.get("consecutiveFailures")
    if isinstance(failures, bool) or not isinstance(failures, int) or not 0 <= failures <= 31:
        raise ValueError("invalid email alert delivery failure count")
    error = value.get("lastError")
    if error is not None and error not in {"delivery_failed", "health_probe_failed"}:
        raise ValueError("invalid email alert delivery error")
    return {
        "schema": EMAIL_ALERT_DELIVERY_SCHEMA,
        "enabled": value["enabled"],
        **config,
        "deliveredIds": identifiers,
        "consecutiveFailures": failures,
        "nextRetryAt": _optional_timestamp(value.get("nextRetryAt")),
        "lastAttemptAt": _optional_timestamp(value.get("lastAttemptAt")),
        "lastSuccessAt": _optional_timestamp(value.get("lastSuccessAt")),
        "lastError": error,
    }


def _read_envelope(path: Path) -> dict[str, Any]:
    info = path.lstat()
    if (
        not stat.S_ISREG(info.st_mode)
        or stat.S_ISLNK(info.st_mode)
        or info.st_size < 1
        or info.st_size > MAX_EMAIL_ALERT_DELIVERY_BYTES
        or (os.name != "nt" and stat.S_IMODE(info.st_mode) & 0o077)
    ):
        raise ValueError("email alert delivery state is unsafe")
    if os.name == "nt":
        from appliance.windows_state import open_private_file, private_state_directory

        with (
            private_state_directory(path.parent, protect=True),
            os.fdopen(open_private_file(path), "r", encoding="utf-8") as handle,
        ):
            raw = json.load(handle)
    else:
        raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or set(raw) != {"schema", "ciphertext"}:
        raise ValueError("invalid email alert delivery envelope")
    if raw.get("schema") != EMAIL_ALERT_DELIVERY_ENVELOPE_SCHEMA:
        raise ValueError("unsupported email alert delivery envelope")
    return raw


def validate_email_alert_delivery_state(
    path: Path | str,
    *,
    encryption_secret: str,
) -> dict[str, Any]:
    """Decrypt and strictly validate one restored SMTP alert state file."""

    raw = _read_envelope(Path(path))
    try:
        encoded = base64.b64decode(raw["ciphertext"], validate=True)
        if len(encoded) < 13 or len(encoded) > MAX_EMAIL_ALERT_DELIVERY_BYTES:
            raise ValueError("invalid email alert delivery ciphertext")
        key = hashlib.sha256(
            b"echo-os/nas-email-alert-delivery/v1\0" + encryption_secret.encode("utf-8")
        ).digest()
        plaintext = AESGCM(key).decrypt(encoded[:12], encoded[12:], _AAD)
        state = json.loads(plaintext)
    except (InvalidTag, UnicodeError, ValueError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("email alert delivery state authentication failed") from exc
    return _validate_state(state)
