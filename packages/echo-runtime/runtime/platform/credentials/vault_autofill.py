"""Zero-plaintext Vault autofill helper for browser typing execution boundaries.

Allows tools and Taught Skills to pass opaque credential placeholders such as
``{{vault:github-login.password}}`` or ``vault://github-login`` into browser
typing calls. Plaintext secrets are resolved only at the browser execution
boundary after validating domain scope, never entering LLM prompts or logs, and
any echoed secret is scrubbed back to ``"••••••"`` on return.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

from runtime.platform.credentials.vault_store import CredentialVaultStore

_VAULT_TOKEN_RE = re.compile(
    r"\{\{\s*vault:([a-z0-9][a-z0-9_-]{0,63})(?:\.(secret|password|username))?\s*\}\}"
    r"|vault://([a-z0-9][a-z0-9_-]{0,63})(?:\.(secret|password|username))?",
    re.IGNORECASE,
)


def has_vault_placeholder(text: str) -> bool:
    """Return True when ``text`` contains a ``{{vault:...}}`` or ``vault://...`` token."""
    return bool(text and _VAULT_TOKEN_RE.search(text))


def resolve_vault_text(
    text: str,
    *,
    target_url: str = "",
    store: CredentialVaultStore | None = None,
) -> tuple[str, list[str], list[str]]:
    """Expand opaque Vault handles in ``text`` under ``target_url`` domain scoping.

    Returns ``(resolved_text, secrets_to_redact, matched_handles)``.
    Raises ``KeyError`` if an entry does not exist and ``PermissionError`` if
    ``target_url`` violates the entry's domain restriction.
    """
    if not text or not has_vault_placeholder(text):
        return text, [], []

    vault = store or CredentialVaultStore()
    secrets_to_redact: list[str] = []
    matched_handles: list[str] = []

    def _replace(match: re.Match[str]) -> str:
        entry_id = (match.group(1) or match.group(3) or "").strip().lower()
        field = (match.group(2) or match.group(4) or "secret").strip().lower()
        resolved = vault.resolve_handle(entry_id, domain=target_url or None)
        if resolved is None:
            raise KeyError(entry_id)
        matched_handles.append(resolved["handle"])
        secret_val = str(resolved.get("secret") or "")
        if secret_val:
            secrets_to_redact.append(secret_val)
        if field == "username":
            return str(resolved.get("username") or "")
        return secret_val

    resolved_text = _VAULT_TOKEN_RE.sub(_replace, text)
    return resolved_text, secrets_to_redact, matched_handles


def redact_vault_output(value: Any, secrets: list[str]) -> Any:
    """Recursively replace any resolved Vault secret strings with ``••••••``."""
    non_empty = [s for s in secrets if s]
    if not non_empty:
        return value
    if isinstance(value, str):
        masked = value
        for secret in non_empty:
            masked = masked.replace(secret, "••••••")
        return masked
    if isinstance(value, list):
        return [redact_vault_output(item, non_empty) for item in value]
    if isinstance(value, dict):
        return {k: redact_vault_output(v, non_empty) for k, v in value.items()}
    return value


def run_vault_aware_type(
    text: str,
    *,
    target_url: str = "",
    url_fn: Callable[[], str] | None = None,
    execute_fn: Callable[[str], dict[str, Any]],
    store: CredentialVaultStore | None = None,
) -> dict[str, Any]:
    """Execute ``execute_fn`` while keeping Vault secrets opaque at the boundary."""
    if not has_vault_placeholder(text):
        return execute_fn(text)

    effective_url = (target_url or "").strip()
    if not effective_url and url_fn is not None:
        effective_url = str(url_fn() or "").strip()

    try:
        resolved_text, secrets, _handles = resolve_vault_text(
            text,
            target_url=effective_url,
            store=store,
        )
    except PermissionError as exc:
        return {"ok": False, "error": f"vault_domain_mismatch: {exc}", "blocked": True}
    except KeyError as exc:
        return {"ok": False, "error": f"vault_handle_not_found: {exc.args[0]}"}

    raw_res = execute_fn(resolved_text)
    redacted = redact_vault_output(raw_res, secrets)
    if isinstance(redacted, dict):
        redacted["vault_redacted"] = True
    return redacted


__all__ = [
    "has_vault_placeholder",
    "redact_vault_output",
    "resolve_vault_text",
    "run_vault_aware_type",
]
