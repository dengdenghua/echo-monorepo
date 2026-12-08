"""Encrypted, headless SMTP delivery for native NAS health alerts.

Email is deliberately a separate delivery channel from the webhook service.
Each channel owns its own deduplication cursor and retry state, so a temporary
SMTP failure cannot cause a successful webhook to be sent twice.
"""

from __future__ import annotations

import base64
import contextlib
import copy
import hashlib
import hmac
import ipaddress
import json
import os
import secrets
import smtplib
import socket
import ssl
import tempfile
import threading
import time
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from appliance import native_storage
from appliance._nas_email_alert_router import create_nas_email_alert_delivery_router
from appliance._nas_email_alert_state import (
    _AAD,
    _EMAIL_PATTERN,
    _HOST_LABEL,
    DEFAULT_INTERVAL_SECONDS,
    EMAIL_ALERT_CONFIGURE_ACTION,
    EMAIL_ALERT_DELIVERY_ENVELOPE_SCHEMA,
    EMAIL_ALERT_DELIVERY_FILENAME,
    EMAIL_ALERT_DELIVERY_SCHEMA,
    EMAIL_ALERT_TEST_ACTION,
    MAX_EMAIL_ALERT_DELIVERY_BYTES,
    MAX_SMTP_DESTINATION_ADDRESSES,
    MAX_SMTP_MESSAGE_BYTES,
    SMTP_TIMEOUT_SECONDS,
    EmailApplyRequest,
    EmailDesiredState,
    _email_address,
    _empty_state,
    _identifier,
    _optional_timestamp,
    _read_envelope,
    _recipient_hint,
    _smtp_credential,
    _smtp_host,
    _timestamp,
    _validate_state,
    _validated_config,
    validate_email_alert_delivery_state,
)
from appliance.nas_alert_delivery import (
    MAX_ALERTS,
    MAX_PENDING_PLANS,
    PLAN_TTL_SECONDS,
    NasAlertDeliveryError,
    NasAlertSnapshotSource,
)
from appliance.native_ups import ups_status


def _public_smtp_addresses(
    host: str,
    port: int,
) -> tuple[tuple[int, tuple[Any, ...]], ...]:
    try:
        resolved = socket.getaddrinfo(
            host,
            port,
            type=socket.SOCK_STREAM,
            proto=socket.IPPROTO_TCP,
        )
    except OSError as exc:
        raise NasAlertDeliveryError(503, "SMTP destination could not be resolved") from exc
    addresses: list[tuple[int, tuple[Any, ...]]] = []
    seen: set[tuple[int, tuple[Any, ...]]] = set()
    for family, socktype, protocol, _canonical, sockaddr in resolved:
        if (
            family not in {socket.AF_INET, socket.AF_INET6}
            or socktype != socket.SOCK_STREAM
            or protocol not in {0, socket.IPPROTO_TCP}
            or not isinstance(sockaddr, tuple)
            or not sockaddr
            or not isinstance(sockaddr[0], str)
        ):
            continue
        try:
            safe = ipaddress.ip_address(sockaddr[0]).is_global
        except ValueError as exc:
            raise NasAlertDeliveryError(503, "SMTP destination resolved unsafely") from exc
        if not safe:
            raise NasAlertDeliveryError(
                422, "SMTP destination must resolve only to public addresses"
            )
        item = (family, sockaddr)
        if item not in seen:
            seen.add(item)
            addresses.append(item)
    if not addresses:
        raise NasAlertDeliveryError(503, "SMTP destination could not be resolved")
    if len(addresses) > MAX_SMTP_DESTINATION_ADDRESSES:
        raise NasAlertDeliveryError(503, "SMTP destination resolved ambiguously")
    return tuple(addresses)


class _PinnedSMTP(smtplib.SMTP):
    def __init__(self, family: int, address: tuple[Any, ...]) -> None:
        self._pinned_family = family
        self._pinned_address = address
        super().__init__(timeout=SMTP_TIMEOUT_SECONDS)

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        del host, port
        connection = socket.socket(self._pinned_family, socket.SOCK_STREAM)
        try:
            connection.settimeout(timeout)
            connection.connect(self._pinned_address)
            return connection
        except BaseException:
            connection.close()
            raise


class _PinnedSMTPSSL(smtplib.SMTP_SSL):
    def __init__(
        self,
        family: int,
        address: tuple[Any, ...],
        context: ssl.SSLContext,
    ) -> None:
        self._pinned_family = family
        self._pinned_address = address
        super().__init__(timeout=SMTP_TIMEOUT_SECONDS, context=context)

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        del host, port
        connection = socket.socket(self._pinned_family, socket.SOCK_STREAM)
        try:
            connection.settimeout(timeout)
            connection.connect(self._pinned_address)
            return self.context.wrap_socket(connection, server_hostname=self._host)
        except BaseException:
            connection.close()
            raise


def _message(config: Mapping[str, Any], payload: Mapping[str, Any]) -> EmailMessage:
    title = str(payload.get("title") or "Echo OS NAS 健康告警")
    severity = str(payload.get("severity") or "warning").upper()
    alerts = payload.get("alerts")
    if not isinstance(alerts, list) or len(alerts) > MAX_ALERTS:
        raise NasAlertDeliveryError(503, "email alert payload is invalid")
    lines = [title, "", f"级别：{severity}", f"时间：{payload.get('sentAt', '')}", ""]
    for item in alerts:
        if not isinstance(item, Mapping):
            raise NasAlertDeliveryError(503, "email alert payload is invalid")
        lines.extend(
            [
                f"[{str(item.get('severity', '')).upper()}] {item.get('message', '')}",
                f"资源：{item.get('resource', '')}",
                f"代码：{item.get('code', '')}",
                "",
            ]
        )
    lines.append("此邮件由 Echo OS NAS 后台健康监控自动发送。")
    message = EmailMessage()
    message["From"] = str(config["fromAddress"])
    message["To"] = str(config["recipient"])
    message["Subject"] = f"[{severity}] {title}"
    message.set_content("\n".join(lines), charset="utf-8")
    if len(message.as_bytes()) > MAX_SMTP_MESSAGE_BYTES:
        raise NasAlertDeliveryError(503, "email alert payload exceeds its safety limit")
    return message


def _default_smtp_sender(config: Mapping[str, Any], payload: Mapping[str, Any]) -> None:
    host = _smtp_host(str(config["smtpHost"]))
    port = int(config["smtpPort"])
    addresses = _public_smtp_addresses(host, port)
    message = _message(config, payload)
    tls_context = ssl.create_default_context()
    for family, address in addresses:
        server: smtplib.SMTP | None = None
        try:
            if port == 465:
                server = _PinnedSMTPSSL(family, address, tls_context)
                server.connect(host, port)
            else:
                server = _PinnedSMTP(family, address)
                server.connect(host, port)
                server.ehlo()
                if not server.has_extn("starttls"):
                    raise NasAlertDeliveryError(503, "SMTP server does not require STARTTLS")
                server.starttls(context=tls_context)
                server.ehlo()
            server.login(str(config["username"]), str(config["password"]))
            refused = server.send_message(
                message,
                from_addr=str(config["fromAddress"]),
                to_addrs=[str(config["recipient"])],
            )
            if refused:
                raise NasAlertDeliveryError(503, "SMTP server rejected the recipient")
            return
        except NasAlertDeliveryError:
            raise
        except (OSError, smtplib.SMTPException, UnicodeError):
            continue
        finally:
            if server is not None:
                with contextlib.suppress(OSError, smtplib.SMTPException):
                    server.close()
    raise NasAlertDeliveryError(503, "SMTP email delivery failed")


class NasEmailAlertDeliveryService:
    def __init__(
        self,
        data_dir: Path | str,
        *,
        encryption_secret: str,
        storage_reader: Callable[[], Mapping[str, Any]] = native_storage.storage_health,
        ups_reader: Callable[[], Mapping[str, Any]] = ups_status,
        alert_reader: Callable[[], list[dict[str, str]]] | None = None,
        sender: Callable[[Mapping[str, Any], Mapping[str, Any]], None] = _default_smtp_sender,
        interval_seconds: int = DEFAULT_INTERVAL_SECONDS,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
        monotonic: Callable[[], float] = time.monotonic,
    ) -> None:
        if not encryption_secret:
            raise ValueError("email alert delivery encryption secret is required")
        if interval_seconds <= 0:
            raise ValueError("email alert delivery interval must be positive")
        self.path = Path(data_dir) / EMAIL_ALERT_DELIVERY_FILENAME
        self._key = hashlib.sha256(
            b"echo-os/nas-email-alert-delivery/v1\0" + encryption_secret.encode("utf-8")
        ).digest()
        self._alert_reader = (
            alert_reader
            or NasAlertSnapshotSource(
                storage_reader=storage_reader,
                ups_reader=ups_reader,
                cache_seconds=0,
                monotonic=monotonic,
            ).read
        )
        self._sender = sender
        self.interval_seconds = interval_seconds
        self._clock = clock
        self._monotonic = monotonic
        self._lock = threading.RLock()
        self._poll_lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._plans: dict[str, tuple[float, dict[str, Any]]] = {}
        self._state = _empty_state()
        self._persistence_healthy = True
        if self.path.exists() or self.path.is_symlink():
            try:
                self._state = validate_email_alert_delivery_state(
                    self.path,
                    encryption_secret=encryption_secret,
                )
            except (OSError, ValueError, NasAlertDeliveryError):
                self._persistence_healthy = False

    @property
    def running(self) -> bool:
        with self._lock:
            return self._thread is not None and self._thread.is_alive()

    def _revision(self, state: Mapping[str, Any] | None = None) -> str:
        selected = state or self._state
        canonical = json.dumps(selected, sort_keys=True, separators=(",", ":")).encode()
        return hmac.new(self._key, b"revision\0" + canonical, hashlib.sha256).hexdigest()

    def status(self) -> dict[str, Any]:
        with self._lock:
            state = copy.deepcopy(self._state)
            persistence_healthy = self._persistence_healthy
        return {
            "schema": EMAIL_ALERT_DELIVERY_SCHEMA,
            "configured": state["smtpHost"] is not None,
            "enabled": state["enabled"] and persistence_healthy,
            "destinationHost": state["smtpHost"],
            "smtpPort": state["smtpPort"] if state["smtpHost"] else None,
            "security": ("implicit_tls" if state["smtpPort"] == 465 else "starttls")
            if state["smtpHost"]
            else None,
            "recipientHint": _recipient_hint(state["recipient"]),
            "hasCredentials": state["username"] is not None and state["password"] is not None,
            "deliveredActiveAlerts": len(state["deliveredIds"]),
            "consecutiveFailures": state["consecutiveFailures"],
            "nextRetryAt": state["nextRetryAt"],
            "lastAttemptAt": state["lastAttemptAt"],
            "lastSuccessAt": state["lastSuccessAt"],
            "lastError": state["lastError"],
            "persistenceHealthy": persistence_healthy,
            "monitoring": self.running,
            "revision": self._revision(state),
            "secretsRedacted": True,
        }

    def plan(self, desired: EmailDesiredState) -> dict[str, Any]:
        if desired.enabled:
            config = _validated_config(
                {
                    "smtpHost": desired.smtp_host.get_secret_value(),  # type: ignore[union-attr]
                    "smtpPort": desired.smtp_port,
                    "username": desired.username.get_secret_value(),  # type: ignore[union-attr]
                    "password": desired.password.get_secret_value(),  # type: ignore[union-attr]
                    "fromAddress": desired.from_address.get_secret_value(),  # type: ignore[union-attr]
                    "recipient": desired.recipient.get_secret_value(),  # type: ignore[union-attr]
                }
            )
            planned = _empty_state()
            planned.update({"enabled": True, **config})
        else:
            planned = _empty_state()
        plan_id = secrets.token_hex(32)
        now = self._monotonic()
        with self._lock:
            self._plans = {
                key: item for key, item in self._plans.items() if now - item[0] <= PLAN_TTL_SECONDS
            }
            if len(self._plans) >= MAX_PENDING_PLANS:
                oldest = min(self._plans, key=lambda key: self._plans[key][0])
                self._plans.pop(oldest, None)
            self._plans[plan_id] = (now, planned)
            current = copy.deepcopy(self._state)
        return {
            "schema": EMAIL_ALERT_DELIVERY_SCHEMA,
            "planId": plan_id,
            "changes": [
                {"field": "enabled", "before": current["enabled"], "after": desired.enabled},
                {
                    "field": "destinationHost",
                    "before": current["smtpHost"],
                    "after": planned["smtpHost"],
                },
                {
                    "field": "smtpPort",
                    "before": current["smtpPort"] if current["smtpHost"] else None,
                    "after": planned["smtpPort"] if planned["smtpHost"] else None,
                },
                {
                    "field": "recipient",
                    "before": _recipient_hint(current["recipient"]),
                    "after": _recipient_hint(planned["recipient"]),
                },
                {"field": "credentials", "before": "redacted", "after": "redacted"},
            ],
            "requiresApproval": True,
            "secretsPersistedEncrypted": True,
            "publicSmtpOnly": True,
            "tlsRequired": True,
        }

    def apply(self, plan_id: str) -> dict[str, Any]:
        now = self._monotonic()
        with self._lock:
            planned = self._plans.pop(plan_id, None)
            if planned is None or now - planned[0] > PLAN_TTL_SECONDS:
                raise NasAlertDeliveryError(409, "email alert plan is missing or expired")
            self._commit_locked(copy.deepcopy(planned[1]))
        return self.status()

    def _commit_locked(self, state: dict[str, Any]) -> None:
        previous = self._state
        self._state = state
        try:
            self._persist_locked()
        except (OSError, NasAlertDeliveryError) as exc:
            self._state = previous
            self._persistence_healthy = False
            if isinstance(exc, NasAlertDeliveryError):
                raise
            raise NasAlertDeliveryError(503, "email alert state could not be saved") from exc
        self._persistence_healthy = True

    def _persist_locked(self) -> None:
        plaintext = json.dumps(
            self._state,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
        nonce = secrets.token_bytes(12)
        ciphertext = nonce + AESGCM(self._key).encrypt(nonce, plaintext, _AAD)
        envelope = json.dumps(
            {
                "schema": EMAIL_ALERT_DELIVERY_ENVELOPE_SCHEMA,
                "ciphertext": base64.b64encode(ciphertext).decode("ascii"),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
        if len(envelope) > MAX_EMAIL_ALERT_DELIVERY_BYTES:
            raise NasAlertDeliveryError(500, "email alert state exceeds its safety limit")
        if os.name == "nt":
            from appliance.windows_state import private_state_directory

            context = private_state_directory(self.path.parent, create=True, protect=True)
        else:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            context = contextlib.nullcontext(self.path.parent)
        with context as parent:
            path = Path(parent) / self.path.name
            if path.is_symlink():
                raise NasAlertDeliveryError(503, "email alert state path is unsafe")
            fd, name = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
            temporary = Path(name)
            try:
                if hasattr(os, "fchmod"):
                    os.fchmod(fd, 0o600)
                with os.fdopen(fd, "wb") as output:
                    fd = -1
                    output.write(envelope + b"\n")
                    output.flush()
                    os.fsync(output.fileno())
                os.replace(temporary, path)
                if os.name == "nt":
                    from appliance.windows_state import open_private_file

                    os.close(open_private_file(path))
                else:
                    path.chmod(0o600)
            finally:
                if fd >= 0:
                    os.close(fd)
                with contextlib.suppress(FileNotFoundError):
                    temporary.unlink()

    @staticmethod
    def _configuration_matches(current: Mapping[str, Any], observed: Mapping[str, Any]) -> bool:
        return all(
            current[key] == observed[key]
            for key in (
                "enabled",
                "smtpHost",
                "smtpPort",
                "username",
                "password",
                "fromAddress",
                "recipient",
            )
        )

    def _payload(self, alerts: list[dict[str, str]], *, test: bool = False) -> dict[str, Any]:
        critical = any(item["severity"] == "critical" for item in alerts)
        sent_at = _timestamp(self._clock())
        return {
            "schema": "echo.nas-alert.email.v1",
            "eventId": hashlib.sha256(
                (sent_at + "\0" + "\0".join(item["id"] for item in alerts)).encode()
            ).hexdigest()[:32],
            "sentAt": sent_at,
            "test": test,
            "severity": "critical" if critical else "warning",
            "title": "Echo OS NAS 测试邮件" if test else "Echo OS NAS 健康告警",
            "alerts": alerts,
        }

    def poll(self) -> dict[str, Any]:
        with self._poll_lock:
            with self._lock:
                state = copy.deepcopy(self._state)
                healthy = self._persistence_healthy
            if not healthy or not state["enabled"]:
                return self.status()
            try:
                alerts = self._alert_reader()
                if (
                    not isinstance(alerts, list)
                    or len(alerts) > MAX_ALERTS
                    or any(not isinstance(item, dict) for item in alerts)
                    or len({item.get("id") for item in alerts}) != len(alerts)
                ):
                    raise ValueError("invalid or duplicate NAS alerts")
                alerts = copy.deepcopy(alerts)
            except (OSError, ValueError):
                with self._lock:
                    next_state = copy.deepcopy(self._state)
                    next_state["lastError"] = "health_probe_failed"
                    self._commit_locked(next_state)
                return self.status()
            active_ids = {item["id"] for item in alerts}
            delivered_ids = set(state["deliveredIds"]) & active_ids
            unseen = [item for item in alerts if item["id"] not in delivered_ids]
            now = self._clock()
            retry_at = state["nextRetryAt"]
            if retry_at and now < datetime.fromisoformat(retry_at.replace("Z", "+00:00")):
                return self.status()
            if not unseen:
                if sorted(delivered_ids) != state["deliveredIds"]:
                    with self._lock:
                        if not self._configuration_matches(self._state, state):
                            return self.status()
                        next_state = copy.deepcopy(self._state)
                        next_state["deliveredIds"] = sorted(delivered_ids)
                        self._commit_locked(next_state)
                return self.status()
            attempted = _timestamp(now)
            try:
                self._sender(state, self._payload(unseen))
            except (NasAlertDeliveryError, OSError, ValueError):
                failures = min(31, state["consecutiveFailures"] + 1)
                delay = min(3600, 30 * 2 ** min(failures - 1, 7))
                next_retry = _timestamp(datetime.fromtimestamp(now.timestamp() + delay, UTC))
                with self._lock:
                    if not self._configuration_matches(self._state, state):
                        return self.status()
                    next_state = copy.deepcopy(self._state)
                    next_state.update(
                        {
                            "deliveredIds": sorted(delivered_ids),
                            "consecutiveFailures": failures,
                            "nextRetryAt": next_retry,
                            "lastAttemptAt": attempted,
                            "lastError": "delivery_failed",
                        }
                    )
                    self._commit_locked(next_state)
                return self.status()
            with self._lock:
                if not self._configuration_matches(self._state, state):
                    return self.status()
                next_state = copy.deepcopy(self._state)
                next_state.update(
                    {
                        "deliveredIds": sorted(active_ids),
                        "consecutiveFailures": 0,
                        "nextRetryAt": None,
                        "lastAttemptAt": attempted,
                        "lastSuccessAt": attempted,
                        "lastError": None,
                    }
                )
                self._commit_locked(next_state)
            return self.status()

    def send_test(self) -> dict[str, Any]:
        with self._lock:
            state = copy.deepcopy(self._state)
        if not self._persistence_healthy or not state["enabled"] or not state["smtpHost"]:
            raise NasAlertDeliveryError(409, "email alert delivery is not enabled")
        self._sender(
            state,
            self._payload(
                [
                    {
                        "id": "test",
                        "source": "system",
                        "code": "notification.test",
                        "severity": "warning",
                        "resource": "echo-os",
                        "message": "这是一封 Echo OS NAS 测试邮件",
                    }
                ],
                test=True,
            ),
        )
        return {"sent": True, "sentAt": _timestamp(self._clock())}

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run,
                name="echo-nas-email-alert-delivery",
                daemon=True,
            )
            self._thread.start()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self.poll()
            except Exception as exc:  # pragma: no cover - last-resort thread survival
                import logging

                logging.getLogger("echo.appliance.nas_email_alert_delivery").error(
                    "NAS email alert delivery poll failed: %s",
                    type(exc).__name__,
                )
            self._stop.wait(self.interval_seconds)

    def stop(self, timeout: float = 5.0) -> None:
        self._stop.set()
        with self._lock:
            thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=timeout)


__all__ = [
    "EMAIL_ALERT_CONFIGURE_ACTION",
    "EMAIL_ALERT_DELIVERY_FILENAME",
    "EMAIL_ALERT_TEST_ACTION",
    "EmailApplyRequest",
    "EmailDesiredState",
    "MAX_EMAIL_ALERT_DELIVERY_BYTES",
    "NasEmailAlertDeliveryService",
    "create_nas_email_alert_delivery_router",
    "validate_email_alert_delivery_state",
]
