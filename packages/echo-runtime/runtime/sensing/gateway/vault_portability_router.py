"""Portable Sovereign Vault (``.echovault``) export and non-destructive merge import."""

from __future__ import annotations

import json
import re
import socket
from collections.abc import Callable
from contextlib import nullcontext
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

try:
    from fastapi import APIRouter, Depends, HTTPException, Request, Response
    from pydantic import BaseModel, Field

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    APIRouter = None  # type: ignore[assignment,misc]
    Depends = None  # type: ignore[assignment,misc]
    HTTPException = None  # type: ignore[assignment,misc]
    Request = None  # type: ignore[assignment,misc]
    Response = None  # type: ignore[assignment,misc]
    BaseModel = object  # type: ignore[assignment,misc]
    Field = None  # type: ignore[assignment,misc]

from runtime.memory import user_store
from runtime.memory.users._user_memory_schema import _clean_text
from runtime.platform.io import atomic_write_json, create_file_exclusive, read_json_with_backup
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, scope_from_principal
from runtime.sensing._fastapi_guard import require_fastapi
from runtime.sensing.gateway._mcp_config import McpConfigPartition
from runtime.sensing.gateway.automations_store import AutomationsStore, compute_next_run_iso

ECHO_VAULT_SCHEMA = "echo.vault.v1"
MAX_VAULT_IMPORT_BYTES = 5 * 1024 * 1024
REDACTED_SENTINEL = "[REDACTED]"
_SECRET_KEY_RE = re.compile(
    r"(api_?key|token|secret|password|authorization|private_?key|cookie)",
    re.IGNORECASE,
)
_SAFE_PROMPT_FILENAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$")
_KNOWN_SECTIONS = frozenset({"memory", "prompts", "mcp_servers", "automations", "appearance"})


class VaultImportBody(BaseModel):
    vault: dict[str, Any]
    dry_run: bool = False
    sections: list[str] | None = Field(default=None)


def _redact_secrets(value: Any) -> Any:
    """Recursively mask credential-bearing fields unless explicit export is authorized."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if _SECRET_KEY_RE.search(str(k)):
                out[k] = REDACTED_SENTINEL if v not in (None, "") else ""
            else:
                out[k] = _redact_secrets(v)
        return out
    if isinstance(value, list):
        return [_redact_secrets(item) for item in value]
    return value


def _strip_redacted_secrets(value: Any) -> Any:
    """Drop placeholder sentinel values on import so existing live secrets are preserved."""
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if v == REDACTED_SENTINEL:
                continue
            out[k] = _strip_redacted_secrets(v)
        return out
    if isinstance(value, list):
        return [_strip_redacted_secrets(item) for item in value]
    return value


def _read_prompt_templates(prompts_dir: Path) -> list[dict[str, str]]:
    if not prompts_dir.is_dir():
        return []
    entries: list[dict[str, str]] = []
    for path in sorted(prompts_dir.glob("*.md")):
        if (
            path.is_symlink()
            or not path.is_file()
            or not _SAFE_PROMPT_FILENAME_RE.fullmatch(path.name)
        ):
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        entries.append({"filename": path.name, "content": content})
    return entries


def _read_appearance(appearance_path: Path) -> dict[str, Any]:
    raw = read_json_with_backup(appearance_path, default={})
    return raw if isinstance(raw, dict) else {}


def _build_export_payload(
    *,
    scope: TenantScope | None,
    include_secrets: bool,
    prompts_dir: Path,
    mcp_config_state: dict[str, Any] | None,
    automations_store: AutomationsStore,
    appearance_path: Path,
) -> dict[str, Any]:
    memory_data = user_store.read_memory(scope)
    prompt_entries = _read_prompt_templates(prompts_dir)
    raw_mcp = dict((mcp_config_state or {}).get("mcp_servers") or {})
    mcp_servers = raw_mcp if include_secrets else _redact_secrets(raw_mcp)
    automations = automations_store.list_automations(scope)
    appearance = _read_appearance(appearance_path)

    facts_count = len(memory_data.get("facts") or [])
    counts = {
        "memory_facts": facts_count,
        "prompts": len(prompt_entries),
        "mcp_servers": len(mcp_servers),
        "automations": len(automations),
    }
    return {
        "schema": ECHO_VAULT_SCHEMA,
        "exported_at": datetime.now(UTC).isoformat(),
        "host_name": socket.gethostname() or "Echo Host",
        "secrets_redacted": not include_secrets,
        "counts": counts,
        "sections": {
            "memory": memory_data,
            "prompts": prompt_entries,
            "mcp_servers": mcp_servers,
            "automations": automations,
            "appearance": appearance,
        },
    }


@dataclass
class _MergeCounts:
    memory_facts: int = 0
    memory_available: int = 0
    memory_duplicates: int = 0
    memory_over_capacity: int = 0
    prompts: int = 0
    prompt_conflicts: int = 0
    mcp_servers: int = 0
    mcp_updates: int = 0
    automations: int = 0
    automation_duplicates: int = 0
    appearance_keys: int = 0
    invalid_entries: int = 0
    restricted: int = 0


def _merge_memory(
    incoming: dict[str, Any], scope: TenantScope | None, counts: _MergeCounts, *, dry_run: bool
) -> None:
    facts = incoming.get("facts", [])
    if not isinstance(facts, list):
        counts.invalid_entries += 1
        return
    # Recompute under the same owner lock as add_fact. A preview reserves no slots.
    with nullcontext() if dry_run else user_store.memory_transaction(scope):
        current = user_store.read_memory(scope)
        local = current.setdefault("facts", [])
        limit = int(user_store.read_config(scope).get("max_facts") or user_store.DEFAULT_MAX_FACTS)
        counts.memory_available = max(0, limit - len(local))
        ids = {fact["id"] for fact in local}
        contents = {fact["content"] for fact in local}
        additions: list[dict[str, Any]] = []
        for fact in facts:
            if not isinstance(fact, dict) or not isinstance(fact.get("content"), str):
                counts.invalid_entries += 1
                continue
            # Match the store's punctuation, whitespace and length normalization.
            content = _clean_text(fact["content"])
            if not content:
                counts.invalid_entries += 1
                continue
            fact_id = str(fact.get("id") or "")
            if (fact_id and fact_id in ids) or content in contents:
                counts.memory_duplicates += 1
                continue
            if fact_id:
                ids.add(fact_id)
            contents.add(content)
            if len(additions) >= counts.memory_available:
                counts.memory_over_capacity += 1
                continue
            additions.append(fact)
        counts.memory_facts = len(additions)
        if additions and not dry_run:
            user_store.write_memory({**current, "facts": local + additions}, scope=scope)


def _merge_prompts(
    entries: list[Any], prompts_dir: Path, counts: _MergeCounts, *, dry_run: bool
) -> None:
    seen: set[Path] = set()
    for entry in entries:
        if not isinstance(entry, dict):
            counts.invalid_entries += 1
            continue
        name = str(entry.get("filename") or "").strip()
        content = entry.get("content")
        if (
            not _SAFE_PROMPT_FILENAME_RE.fullmatch(name)
            or ".." in name
            or not isinstance(content, str)
        ):
            counts.invalid_entries += 1
            continue
        target = prompts_dir / name
        if target in seen or target.is_symlink() or target.exists():
            counts.prompt_conflicts += 1
            continue
        seen.add(target)
        # Exclusive creation protects edits made after preview and concurrent imports.
        if dry_run or create_file_exclusive(target, content.encode("utf-8")):
            counts.prompts += 1
        else:
            counts.prompt_conflicts += 1


def _merge_mcp_servers(
    incoming: dict[str, Any],
    partition: McpConfigPartition | None,
    counts: _MergeCounts,
    *,
    dry_run: bool,
) -> None:
    if partition is None:
        counts.restricted += len(incoming)
        return
    with partition.lock:
        current = dict(partition.state.get("mcp_servers") or {})
        _apply_mcp_settings(incoming, current, counts)
        if counts.mcp_servers and not dry_run:
            partition.replace(current)


def _apply_mcp_settings(
    incoming: dict[str, Any], current: dict[str, Any], counts: _MergeCounts
) -> None:
    for name, cfg in incoming.items():
        if not isinstance(name, str) or not name.strip() or not isinstance(cfg, dict):
            counts.invalid_entries += 1
            continue
        cleaned = _strip_redacted_secrets(cfg)
        existing = current.get(name)
        if isinstance(existing, dict):
            # Preserve existing secret keys (e.g. env tokens / headers) when imported config is redacted.
            for subkey in ("env", "headers"):
                if isinstance(existing.get(subkey), dict) and isinstance(cleaned.get(subkey), dict):
                    combined = dict(existing[subkey])
                    combined.update(cleaned[subkey])
                    cleaned[subkey] = combined
            updated = dict(existing)
            updated.update(cleaned)
            if updated == existing:
                continue
            counts.mcp_updates += 1
            current[name] = updated
        else:
            current[name] = cleaned
        counts.mcp_servers += 1


def _merge_automations(
    entries: list[Any],
    store: AutomationsStore,
    scope: TenantScope | None,
    counts: _MergeCounts,
    *,
    dry_run: bool,
) -> None:
    existing_names = {str(item.get("name") or "").strip() for item in store.list_automations(scope)}
    for item in entries:
        if not isinstance(item, dict):
            counts.invalid_entries += 1
            continue
        name = str(item.get("name") or "").strip()
        prompt = str(item.get("prompt") or "").strip()
        if not name or not prompt:
            counts.invalid_entries += 1
            continue
        if name in existing_names:
            counts.automation_duplicates += 1
            continue
        try:
            if dry_run:
                compute_next_run_iso(
                    str(item.get("cron_expression") or "0 9 * * *").strip(),
                    str(item.get("timezone") or "Asia/Shanghai").strip(),
                )
            else:
                store.create_automation(item, scope)
        except ValueError:
            counts.invalid_entries += 1
            continue
        existing_names.add(name)
        counts.automations += 1


def create_vault_portability_router(
    *,
    prompts_dir: Path | None = None,
    automations_store: AutomationsStore | None = None,
    appearance_path: Path | None = None,
    mcp_config_state: dict[str, Any] | None = None,
    mcp_config_for_tenant: Callable[[str | None], McpConfigPartition] | None = None,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> Any:
    """Build ``/api/vault/export`` and ``/api/vault/import`` portability router."""
    require_fastapi(__name__)

    resolved_prompts_dir = prompts_dir or (app_paths().data_dir / "prompt_templates")
    resolved_automations = automations_store or AutomationsStore()
    resolved_appearance_path = appearance_path or (app_paths().data_dir / "vault_appearance.json")

    def _auth_dep(request: Request) -> None:
        from runtime.safety.auth.principal import resolve_principal

        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        request.state.vault_scope = scope_from_principal(principal)

    def _admin_dep(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin",),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _scope(request: Request) -> TenantScope | None:
        return getattr(request.state, "vault_scope", None)

    def _allowed(request: Request, *roles: str) -> bool:
        principal = getattr(request.state, "principal", None)
        return not require_auth or bool(set(roles).intersection(getattr(principal, "roles", ())))

    def _mcp_config(request: Request) -> McpConfigPartition | None:
        # A scoped request must never fall back to the legacy host dictionary.
        if not _allowed(request, "operator", "admin"):
            return None
        scope = _scope(request)
        resolver = mcp_config_for_tenant or getattr(
            request.app.state, "mcp_config_for_tenant", None
        )
        if resolver is not None:
            return resolver(scope.tenant_id if scope else None)
        if scope is not None:
            return None
        legacy = (
            mcp_config_state
            if mcp_config_state is not None
            else getattr(request.app.state, "mcp_config_state", None)
        )
        return McpConfigPartition(legacy) if legacy is not None else None

    router = APIRouter(prefix="/api/vault", tags=["vault"], dependencies=[Depends(_auth_dep)])

    @router.get("/export")
    def export_vault(
        request: Request,
        include_secrets: bool = False,
        download: bool = False,
    ) -> Response:
        if include_secrets:
            _admin_dep(request)
        partition = _mcp_config(request)
        payload = _build_export_payload(
            scope=_scope(request),
            include_secrets=include_secrets,
            prompts_dir=resolved_prompts_dir,
            mcp_config_state=partition.state if partition is not None else None,
            automations_store=resolved_automations,
            appearance_path=resolved_appearance_path,
        )
        headers: dict[str, str] = {}
        if download:
            headers["Content-Disposition"] = 'attachment; filename="echo-vault.echovault"'
        return Response(
            content=json.dumps(payload, ensure_ascii=False, indent=2),
            media_type="application/json",
            headers=headers,
        )

    @router.post("/import")
    def import_vault(body: VaultImportBody, request: Request) -> dict[str, Any]:
        vault = body.vault
        encoded_size = len(json.dumps(vault, ensure_ascii=False).encode("utf-8"))
        if encoded_size > MAX_VAULT_IMPORT_BYTES:
            raise HTTPException(413, "vault payload exceeds 5 MiB limit")
        if vault.get("schema") != ECHO_VAULT_SCHEMA:
            raise HTTPException(400, f"unsupported vault schema; expected {ECHO_VAULT_SCHEMA}")
        sections = vault.get("sections")
        if not isinstance(sections, dict):
            raise HTTPException(400, "vault.sections must be an object")

        selected = (
            set(body.sections).intersection(_KNOWN_SECTIONS)
            if body.sections is not None
            else set(_KNOWN_SECTIONS)
        )
        sections = {key: value for key, value in sections.items() if key in selected}
        for key, value in sections.items():
            expected = list if key in {"prompts", "automations"} else dict
            if not isinstance(value, expected):
                raise HTTPException(400, f"invalid vault section: {key}")
        scope = _scope(request)
        counts = _MergeCounts()
        if "memory" in sections:
            _merge_memory(sections["memory"], scope, counts, dry_run=body.dry_run)
        if "prompts" in sections:
            if _allowed(request, "admin"):
                _merge_prompts(
                    sections["prompts"], resolved_prompts_dir, counts, dry_run=body.dry_run
                )
                registry = getattr(request.app.state, "prompt_registry", None)
                if not body.dry_run and counts.prompts and registry is not None:
                    registry.reload()
            else:
                counts.restricted += len(sections["prompts"])
        if "mcp_servers" in sections:
            _merge_mcp_servers(
                sections["mcp_servers"], _mcp_config(request), counts, dry_run=body.dry_run
            )
        if "automations" in sections:
            _merge_automations(
                sections["automations"], resolved_automations, scope, counts, dry_run=body.dry_run
            )
        if sections.get("appearance"):
            existing_app = _read_appearance(resolved_appearance_path)
            updates = {k: v for k, v in sections["appearance"].items() if existing_app.get(k) != v}
            counts.appearance_keys = len(updates)
            if updates and not body.dry_run:
                atomic_write_json(resolved_appearance_path, {**existing_app, **updates})
        result_key = "preview" if body.dry_run else "imported"
        return {"ok": True, "dry_run": body.dry_run, result_key: asdict(counts)}

    return router


__all__ = [
    "ECHO_VAULT_SCHEMA",
    "VaultImportBody",
    "create_vault_portability_router",
]
