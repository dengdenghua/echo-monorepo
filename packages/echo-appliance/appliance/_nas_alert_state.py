"""Encrypted state validation and schemas for NAS webhook alert delivery."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import stat
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from appliance._nas_alert_snapshot import (
    _safe_identifier,
    _valid_optional_timestamp,
)

ALERT_DELIVERY_FILENAME = "nas-alert-delivery.json"
ALERT_DELIVERY_SCHEMA = "echo.nas-alert-delivery.v1"
ALERT_DELIVERY_ENVELOPE_SCHEMA = "echo.nas-alert-delivery.encrypted.v1"
ALERT_DELIVERY_CONFIGURE_ACTION = "notifications.webhook.configure"
ALERT_DELIVERY_TEST_ACTION = "notifications.webhook.test"
MAX_ALERT_DELIVERY_BYTES = 256 * 1024
MAX_TRACKED_ALERTS = 256
MAX_PENDING_PLANS = 32
PLAN_TTL_SECONDS = 5 * 60
DEFAULT_INTERVAL_SECONDS = 300
MAX_DESTINATION_ADDRESSES = 8
MAX_RESPONSE_HEADER_BYTES = 64 * 1024
MAX_WEBHOOK_PAYLOAD_BYTES = 128 * 1024
_AAD = b"echo-os/nas-alert-delivery/v1"


class NasAlertDeliveryError(RuntimeError):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


class WebhookDesiredState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool
    url: SecretStr | None = Field(default=None, max_length=2048)
    bearer_token: SecretStr | None = Field(
        default=None,
        alias="bearerToken",
        max_length=4096,
    )

    @model_validator(mode="after")
    def validate_enabled_destination(self) -> WebhookDesiredState:
        if self.enabled and (self.url is None or not self.url.get_secret_value().strip()):
            raise ValueError("enabled webhook delivery requires a URL")
        return self


class WebhookApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_id: str = Field(alias="planId", pattern=r"^[0-9a-f]{64}$")


def _validate_url(value: str) -> tuple[str, str]:
    url = value.strip()
    if not url or len(url) > 2048:
        raise NasAlertDeliveryError(422, "webhook URL is invalid")
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError as exc:
        raise NasAlertDeliveryError(422, "webhook URL is invalid") from exc
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.fragment
        or port not in {None, 443}
    ):
        raise NasAlertDeliveryError(
            422,
            "webhook URL must use public HTTPS on port 443 without credentials or a fragment",
        )
    try:
        host = parsed.hostname.encode("idna").decode("ascii").rstrip(".").lower()
    except UnicodeError as exc:
        raise NasAlertDeliveryError(422, "webhook hostname is invalid") from exc
    if not host or len(host) > 253 or host == "localhost" or host.endswith(".localhost"):
        raise NasAlertDeliveryError(422, "webhook hostname is invalid")
    return url, host


def _valid_bearer_token(value: str) -> str:
    if (
        not 1 <= len(value) <= 4096
        or any(ord(character) <= 0x20 or ord(character) > 0x7E for character in value)
        or "\r" in value
        or "\n" in value
    ):
        raise NasAlertDeliveryError(422, "bearer token contains invalid characters")
    return value


def _empty_state() -> dict[str, Any]:
    return {
        "schema": ALERT_DELIVERY_SCHEMA,
        "enabled": False,
        "url": None,
        "bearerToken": None,
        "deliveredIds": [],
        "consecutiveFailures": 0,
        "nextRetryAt": None,
        "lastAttemptAt": None,
        "lastSuccessAt": None,
        "lastError": None,
    }


def _validate_state(value: Any) -> dict[str, Any]:
    expected = {
        "schema",
        "enabled",
        "url",
        "bearerToken",
        "deliveredIds",
        "consecutiveFailures",
        "nextRetryAt",
        "lastAttemptAt",
        "lastSuccessAt",
        "lastError",
    }
    if not isinstance(value, dict) or set(value) != expected:
        raise ValueError("invalid alert delivery state fields")
    if value.get("schema") != ALERT_DELIVERY_SCHEMA or not isinstance(value.get("enabled"), bool):
        raise ValueError("unsupported alert delivery state")
    url_value = value.get("url")
    host: str | None = None
    if url_value is not None:
        if not isinstance(url_value, str):
            raise ValueError("invalid alert delivery URL")
        url_value, host = _validate_url(url_value)
    if value["enabled"] and host is None:
        raise ValueError("enabled alert delivery lacks a URL")
    token = value.get("bearerToken")
    if token is not None:
        if not isinstance(token, str):
            raise ValueError("invalid alert delivery bearer token")
        try:
            token = _valid_bearer_token(token)
        except NasAlertDeliveryError as exc:
            raise ValueError("invalid alert delivery bearer token") from exc
    delivered = value.get("deliveredIds")
    if not isinstance(delivered, list) or len(delivered) > MAX_TRACKED_ALERTS:
        raise ValueError("invalid alert delivery cursor")
    identifiers = [_safe_identifier(item) for item in delivered]
    if len(set(identifiers)) != len(identifiers):
        raise ValueError("duplicate alert delivery cursor")
    failures = value.get("consecutiveFailures")
    if isinstance(failures, bool) or not isinstance(failures, int) or not 0 <= failures <= 31:
        raise ValueError("invalid alert delivery failure count")
    error = value.get("lastError")
    if error is not None and error not in {"delivery_failed", "health_probe_failed"}:
        raise ValueError("invalid alert delivery error")
    return {
        "schema": ALERT_DELIVERY_SCHEMA,
        "enabled": value["enabled"],
        "url": url_value,
        "bearerToken": token,
        "deliveredIds": identifiers,
        "consecutiveFailures": failures,
        "nextRetryAt": _valid_optional_timestamp(value.get("nextRetryAt")),
        "lastAttemptAt": _valid_optional_timestamp(value.get("lastAttemptAt")),
        "lastSuccessAt": _valid_optional_timestamp(value.get("lastSuccessAt")),
        "lastError": error,
    }


def _read_envelope(path: Path) -> dict[str, Any]:
    info = path.lstat()
    if (
        not stat.S_ISREG(info.st_mode)
        or stat.S_ISLNK(info.st_mode)
        or info.st_size < 1
        or info.st_size > MAX_ALERT_DELIVERY_BYTES
        or (os.name != "nt" and stat.S_IMODE(info.st_mode) & 0o077)
    ):
        raise ValueError("alert delivery state is unsafe")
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
        raise ValueError("invalid alert delivery envelope")
    if raw.get("schema") != ALERT_DELIVERY_ENVELOPE_SCHEMA:
        raise ValueError("unsupported alert delivery envelope")
    return raw


def validate_alert_delivery_state(path: Path | str, *, encryption_secret: str) -> dict[str, Any]:
    """Decrypt and strictly validate one restored alert delivery file."""

    raw = _read_envelope(Path(path))
    try:
        encoded = base64.b64decode(raw["ciphertext"], validate=True)
        if len(encoded) < 13 or len(encoded) > MAX_ALERT_DELIVERY_BYTES:
            raise ValueError("invalid alert delivery ciphertext")
        key = hashlib.sha256(
            b"echo-os/nas-alert-delivery/v1\0" + encryption_secret.encode("utf-8")
        ).digest()
        plaintext = AESGCM(key).decrypt(encoded[:12], encoded[12:], _AAD)
        state = json.loads(plaintext)
    except (InvalidTag, UnicodeError, ValueError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("alert delivery state authentication failed") from exc
    return _validate_state(state)
