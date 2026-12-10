"""Teach-a-Task Lite: compile recorded human demonstrations into parameterized Skills.

Accepts structured UI demonstration traces (navigate / click / type / select /
extract / wait), turns inputs into named parameters or opaque ``{{vault:...}}``
credential handles (never persisting plaintext secrets), generates a SKILL.md
preview, and quarantines compiled skills until explicitly approved by the user.
"""

from __future__ import annotations

import contextlib
import re
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from runtime.platform.credentials.vault_autofill import has_vault_placeholder
from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.process.paths import app_paths
from runtime.safety.auth.scope import TenantScope, tenant_scoped_path

TAUGHT_SKILLS_SCHEMA = "echo.taught_skills.v1"
VALID_STEP_ACTIONS = frozenset({"navigate", "click", "type", "select", "extract", "wait"})
_SAFE_SLUG = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_SAFE_PARAM = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{0,48}$")
_SECRET_FIELD_HINT = re.compile(
    r"(?:password|passwd|pwd|secret|token|pin|cvv|otp|api_key)",
    re.IGNORECASE,
)
_LOCK = threading.RLock()
_MAX_TAUGHT_SKILLS = 100


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _slugify(title: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", title.strip().lower()).strip("-")[:40]
    if not base or not _SAFE_SLUG.fullmatch(base):
        base = "taught-task"
    return f"{base}-{uuid4().hex[:6]}"


def _param_name_for_step(step: dict[str, Any], idx: int) -> str:
    explicit = str(step.get("param_name") or "").strip()
    if explicit and _SAFE_PARAM.fullmatch(explicit):
        return explicit
    label = str(step.get("label") or step.get("selector") or f"input_{idx + 1}").strip()
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", label).strip("_").lower()[:32]
    if not cleaned or not _SAFE_PARAM.fullmatch(cleaned):
        return f"param_{idx + 1}"
    return cleaned


def compile_demonstration(
    *,
    title: str,
    steps: list[dict[str, Any]],
    description: str = "",
    parameters: list[str] | None = None,
) -> dict[str, Any]:
    """Compile a recorded demonstration trace into a quarantined Skill recipe."""
    clean_title = (title or "").strip()[:120]
    if not clean_title:
        raise ValueError("demonstration title must not be empty")
    if not isinstance(steps, list) or not steps:
        raise ValueError("demonstration must contain at least one step")

    compiled_steps: list[dict[str, Any]] = []
    discovered_params: list[str] = list(
        dict.fromkeys(
            str(p).strip()
            for p in (parameters or [])
            if isinstance(p, str) and _SAFE_PARAM.fullmatch(p.strip())
        )
    )
    vault_handles: list[str] = []

    for idx, raw in enumerate(steps):
        if not isinstance(raw, dict):
            raise ValueError(f"step {idx + 1} must be an object")
        action = str(raw.get("action") or "").strip().lower()
        if action not in VALID_STEP_ACTIONS:
            raise ValueError(f"step {idx + 1} has unsupported action: {action!r}")

        item: dict[str, Any] = {"action": action}
        for opt_key in ("url", "selector", "label"):
            val = raw.get(opt_key)
            if isinstance(val, str) and val.strip():
                item[opt_key] = val.strip()[:400]

        secret_handle = str(raw.get("secret_handle") or "").strip()
        raw_value = str(raw.get("value") or "")
        hint_blob = (
            f"{item.get('label', '')} {item.get('selector', '')} {raw.get('param_name', '')}"
        )

        if secret_handle or has_vault_placeholder(raw_value):
            handle = secret_handle or raw_value.strip()
            if handle.startswith("vault://"):
                vault_token = f"{{{{vault:{handle[len('vault://') :].strip()}}}}}"
            elif handle.startswith("{{"):
                vault_token = handle
            else:
                vault_token = f"{{{{vault:{handle}}}}}"
            item["value"] = vault_token
            item["redacted"] = True
            vault_handles.append(vault_token)
        elif action in {"type", "select"}:
            pname = _param_name_for_step(raw, idx)
            if (
                raw_value
                and _SECRET_FIELD_HINT.search(hint_blob)
                and raw.get("secret_handle") is None
            ):
                # Never store raw password-like strings in disk recipes; force parameterization.
                item["value"] = f"{{{{{pname}}}}}"
                item["redacted"] = True
                if pname not in discovered_params:
                    discovered_params.append(pname)
            elif raw.get("parameterize", bool(raw.get("param_name"))):
                item["value"] = f"{{{{{pname}}}}}"
                if pname not in discovered_params:
                    discovered_params.append(pname)
            else:
                item["value"] = raw_value[:1000]
        elif action == "wait":
            item["ms"] = min(30000, max(50, int(raw.get("ms") or 500)))

        compiled_steps.append(item)

    slug = _slugify(clean_title)
    clean_desc = (description or "").strip()[:400] or f"Recorded UI workflow: {clean_title}"
    md_lines = [
        "---",
        f"name: {slug}",
        f"description: {clean_desc}",
        f"parameters: {discovered_params}",
        "status: quarantined",
        "---",
        f"# {clean_title}",
        "",
        clean_desc,
        "",
        "## Steps",
    ]
    for step_idx, st in enumerate(compiled_steps, start=1):
        act = st["action"]
        target = st.get("url") or st.get("label") or st.get("selector") or ""
        extra = f" -> `{st['value']}`" if "value" in st else ""
        md_lines.append(f"{step_idx}. `{act}` {target}{extra}".strip())

    return {
        "id": slug,
        "name": slug,
        "title": clean_title,
        "description": clean_desc,
        "parameters": discovered_params,
        "vault_handles": list(dict.fromkeys(vault_handles)),
        "steps": compiled_steps,
        "skill_md": "\n".join(md_lines),
        "status": "quarantined",
        "created_at": _now_iso(),
        "approved_at": None,
    }


def _default_store() -> dict[str, Any]:
    return {"schema": TAUGHT_SKILLS_SCHEMA, "skills": []}


def _validate_store(payload: Any) -> None:
    if not isinstance(payload, dict) or payload.get("schema") != TAUGHT_SKILLS_SCHEMA:
        raise RuntimeError("taught skills store is invalid")
    if not isinstance(payload.get("skills"), list):
        raise RuntimeError("taught skills list is invalid")


def _active_scope(explicit: TenantScope | None) -> TenantScope | None:
    if explicit is not None:
        return explicit
    with contextlib.suppress(Exception):
        from runtime.platform.capabilities.tenant_context import (
            current_capability_scope,
        )

        return current_capability_scope()
    return None


class TaughtSkillStore:
    """Persist demonstration-compiled skills in a quarantine-by-default queue."""

    def __init__(
        self,
        scope: TenantScope | None = None,
        *,
        path: str | Path | None = None,
    ) -> None:
        self._scope = scope
        self._base_path = Path(path) if path is not None else None

    def _effective_path(self) -> Path:
        base = self._base_path or (app_paths().data_dir / "assistant" / "taught_skills.json")
        if self._base_path is not None and self._scope is None:
            return base
        return tenant_scoped_path(base, _active_scope(self._scope))

    def _read(self) -> dict[str, Any]:
        with _LOCK:
            return dict(
                read_json_file(
                    self._effective_path(),
                    default_factory=_default_store,
                    validate=_validate_store,
                )
            )

    def _write(self, data: dict[str, Any]) -> None:
        data["schema"] = TAUGHT_SKILLS_SCHEMA
        with _LOCK:
            atomic_write_json(self._effective_path(), data)

    def list_skills(self) -> list[dict[str, Any]]:
        return list(self._read().get("skills") or [])

    def save_compiled(self, compiled: dict[str, Any]) -> dict[str, Any]:
        skill = dict(compiled)
        skill["status"] = "quarantined"
        skill["approved_at"] = None
        with _LOCK:
            data = self._read()
            items = [s for s in list(data.get("skills") or []) if s.get("id") != skill.get("id")]
            items.insert(0, skill)
            data["skills"] = items[:_MAX_TAUGHT_SKILLS]
            self._write(data)
        return skill

    def approve_skill(self, skill_id: str) -> dict[str, Any] | None:
        clean_id = (skill_id or "").strip().lower()
        with _LOCK:
            data = self._read()
            items = list(data.get("skills") or [])
            for idx, item in enumerate(items):
                if item.get("id") != clean_id:
                    continue
                updated = dict(item)
                updated["status"] = "approved"
                updated["approved_at"] = _now_iso()
                with contextlib.suppress(Exception):
                    from runtime.execution.suckers.teach_replay import (
                        materialize_taught_skill,
                    )

                    updated["materialized_path"] = str(materialize_taught_skill(updated))
                items[idx] = updated
                data["skills"] = items
                self._write(data)
                return updated
        return None

    def delete_skill(self, skill_id: str) -> bool:
        clean_id = (skill_id or "").strip().lower()
        with _LOCK:
            data = self._read()
            items = list(data.get("skills") or [])
            removed = [s for s in items if s.get("id") == clean_id]
            filtered = [s for s in items if s.get("id") != clean_id]
            if len(filtered) == len(items):
                return False
            data["skills"] = filtered
            self._write(data)
            for gone in removed:
                with contextlib.suppress(Exception):
                    from runtime.execution.suckers.teach_replay import (
                        unmaterialize_taught_skill,
                    )

                    unmaterialize_taught_skill(gone)
            return True


__all__ = [
    "TAUGHT_SKILLS_SCHEMA",
    "TaughtSkillStore",
    "VALID_STEP_ACTIONS",
    "compile_demonstration",
]
