"""Persistent remote HTTPS access / tunnel settings and local CLI detection."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths

REMOTE_ACCESS_SCHEMA = "echo.remote_access.v1"
VALID_TUNNEL_PROVIDERS = frozenset({"none", "tailscale", "cloudflare", "custom"})


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def sanitize_remote_url(raw: str | None) -> str:
    """Validate and normalize a public HTTPS/WSS URL for remote access."""
    candidate = str(raw or "").strip()
    if not candidate:
        return ""
    parsed = urlsplit(candidate)
    if parsed.scheme.lower() not in {"https", "wss"} or not parsed.netloc:
        return ""
    if parsed.username or parsed.password:
        return ""
    return candidate.rstrip("/")


def default_remote_access_path() -> Path:
    return app_paths().data_dir / "remote_access.json"


def _default_payload() -> dict[str, Any]:
    return {
        "schema": REMOTE_ACCESS_SCHEMA,
        "provider": "none",
        "remote_url": "",
        "updated_at": "",
    }


def _validate_payload(payload: Any) -> None:
    if not isinstance(payload, dict):
        raise RuntimeError("remote_access config must be a JSON object")
    if payload.get("provider") not in VALID_TUNNEL_PROVIDERS:
        raise RuntimeError("remote_access provider is invalid")


def load_remote_access_config(path: Path | None = None) -> dict[str, Any]:
    """Load persisted remote access configuration without mutating missing files."""
    target = path if path is not None else default_remote_access_path()
    if not target.is_file():
        return _default_payload()
    data = read_json_file(
        target,
        default_factory=_default_payload,
        validate=_validate_payload,
    )
    provider = str(data.get("provider") or "none").strip().lower()
    if provider not in VALID_TUNNEL_PROVIDERS:
        provider = "none"
    return {
        "schema": REMOTE_ACCESS_SCHEMA,
        "provider": provider,
        "remote_url": sanitize_remote_url(str(data.get("remote_url") or "")),
        "updated_at": str(data.get("updated_at") or ""),
    }


def save_remote_access_config(
    provider: str,
    remote_url: str | None,
    *,
    path: Path | None = None,
) -> dict[str, Any]:
    """Validate and atomically persist the remote HTTPS endpoint configuration."""
    clean_provider = (provider or "none").strip().lower()
    if clean_provider not in VALID_TUNNEL_PROVIDERS:
        raise ValueError(f"Unsupported remote access provider: {provider!r}")

    raw_url = str(remote_url or "").strip()
    if raw_url:
        normalized_url = sanitize_remote_url(raw_url)
        if not normalized_url:
            raise ValueError(
                "Remote URL must be a valid https:// or wss:// origin without credentials"
            )
        effective_provider = "custom" if clean_provider == "none" else clean_provider
    else:
        normalized_url = ""
        effective_provider = clean_provider if clean_provider != "custom" else "none"

    target = path if path is not None else default_remote_access_path()
    payload = {
        "schema": REMOTE_ACCESS_SCHEMA,
        "provider": effective_provider,
        "remote_url": normalized_url,
        "updated_at": _now_iso(),
    }
    atomic_write_json(target, payload)
    return payload


def resolve_effective_remote_url(
    explicit: str | None = None,
    *,
    path: Path | None = None,
) -> tuple[str, str]:
    """Return ``(url, source)`` preferring saved UI config, then explicit, then env."""
    saved = load_remote_access_config(path=path)
    if saved["remote_url"]:
        return str(saved["remote_url"]), "saved"
    explicit_clean = sanitize_remote_url(explicit)
    if explicit_clean:
        return explicit_clean, "explicit"
    env_clean = sanitize_remote_url(os.environ.get("ECHO_REMOTE_ACCESS_URL"))
    if env_clean:
        return env_clean, "env"
    return "", "none"


def detect_tunnel_environment(http_port: int = 8000) -> dict[str, Any]:
    """Detect local Tailscale / Cloudflare Tunnel CLIs and craft ready-to-run commands."""
    port = int(http_port or 8000)
    tailscale_bin = shutil.which("tailscale") or ""
    cloudflared_bin = shutil.which("cloudflared") or ""

    suggested_tailscale_url = ""
    if tailscale_bin:
        try:
            proc = subprocess.run(  # noqa: S603
                [tailscale_bin, "status", "--json"],
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                status_obj = json.loads(proc.stdout)
                self_node = status_obj.get("Self") if isinstance(status_obj, dict) else None
                dns_name = (
                    str(self_node.get("DNSName") or "").strip().rstrip(".")
                    if isinstance(self_node, dict)
                    else ""
                )
                if dns_name:
                    suggested_tailscale_url = sanitize_remote_url(f"https://{dns_name}")
        except Exception:  # noqa: BLE001
            suggested_tailscale_url = ""

    return {
        "tailscale": {
            "installed": bool(tailscale_bin),
            "suggested_url": suggested_tailscale_url,
            "serve_command": f"tailscale serve --bg http://127.0.0.1:{port}",
            "funnel_command": f"tailscale funnel --bg http://127.0.0.1:{port}",
        },
        "cloudflared": {
            "installed": bool(cloudflared_bin),
            "command": f"cloudflared tunnel --url http://127.0.0.1:{port}",
        },
    }


__all__ = [
    "REMOTE_ACCESS_SCHEMA",
    "VALID_TUNNEL_PROVIDERS",
    "default_remote_access_path",
    "detect_tunnel_environment",
    "load_remote_access_config",
    "resolve_effective_remote_url",
    "sanitize_remote_url",
    "save_remote_access_config",
]
