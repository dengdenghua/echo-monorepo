"""Canonical ``echo-drive:`` @-mention resolver & read-only context frame builder."""

from __future__ import annotations

import base64
import json
import re
from pathlib import Path

from runtime.workspace._org_drive_index import extract_preview_and_text
from runtime.workspace.org_drive_store import (
    VALID_DRIVE_SCOPES,
    OrgDriveStore,
    sanitize_drive_rel_path,
)
from runtime.workspace.org_store import OrgStore

_MENTION_RE = re.compile(r"@\[([^\]\r\n]+)\]\((echo-drive:[A-Za-z0-9_-]+)\)")
_MAX_READ_BYTES = 5 * 1024 * 1024


def _default_stores() -> tuple[OrgStore, OrgDriveStore]:
    from runtime.platform.process.paths import app_paths

    data = app_paths().data_dir
    return OrgStore(db_path=data / "org.db"), OrgDriveStore(
        db_path=data / "org_drive.db",
        drive_root=data / "org_drive",
    )


def _safe_scope_id(raw: str | None) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]+", "_", (raw or "").strip())


def encode_drive_reference_uri(
    *,
    org_id: str,
    drive_id: str = "builtin",
    space: str = "shared",
    scope_id: str = "",
    path: str,
) -> str:
    """Encode an enterprise drive file coordinate as canonical ``echo-drive:`` URI."""
    payload = {
        "org_id": str(org_id).strip(),
        "drive_id": str(drive_id or "builtin").strip(),
        "space": str(space or "shared").strip(),
        "scope_id": str(scope_id or "").strip(),
        "path": sanitize_drive_rel_path(path),
    }
    raw = json.dumps(payload, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    return f"echo-drive:{b64}"


def decode_drive_reference_uri(uri: str) -> dict[str, str] | None:
    """Decode and validate an ``echo-drive:<b64>`` URI, returning ``None`` on invalid input."""
    if not uri or not uri.startswith("echo-drive:"):
        return None
    token = uri[len("echo-drive:") :].strip()
    if not token:
        return None
    pad = "=" * ((4 - len(token) % 4) % 4)
    try:
        raw = base64.urlsafe_b64decode(token + pad).decode("utf-8")
        obj = json.loads(raw)
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(obj, dict):
        return None
    org_id = str(obj.get("org_id") or "").strip()
    drive_id = str(obj.get("drive_id") or "builtin").strip()
    space = str(obj.get("space") or "shared").strip().lower()
    scope_id = str(obj.get("scope_id") or "").strip()
    try:
        rel_path = sanitize_drive_rel_path(str(obj.get("path") or ""))
    except ValueError:
        return None
    if not org_id or not rel_path or space not in VALID_DRIVE_SCOPES:
        return None
    return {
        "org_id": org_id,
        "drive_id": drive_id,
        "space": space,
        "scope_id": scope_id,
        "path": rel_path,
    }


def format_drive_reference_mention(
    label: str,
    *,
    org_id: str,
    drive_id: str = "builtin",
    space: str = "shared",
    scope_id: str = "",
    path: str,
) -> str:
    safe_label = (label or Path(path).name or path).replace("\\", "\\\\").replace("]", "\\]")
    uri = encode_drive_reference_uri(
        org_id=org_id,
        drive_id=drive_id,
        space=space,
        scope_id=scope_id,
        path=path,
    )
    return f"@[{safe_label}]({uri})"


def resolve_org_drive_mentions(
    text: str,
    *,
    actor: str | None = None,
    org_store: OrgStore | None = None,
    drive_store: OrgDriveStore | None = None,
    max_files: int = 5,
    max_chars_per_file: int = 12_000,
) -> tuple[str, str | None]:
    """Resolve canonical ``@[label](echo-drive:...)`` tokens into a read-only LLM context frame."""
    if not text or "echo-drive:" not in text:
        return text, None

    matches = list(_MENTION_RE.finditer(text))
    if not matches:
        return text, None

    if org_store is None or drive_store is None:
        def_org, def_drv = _default_stores()
        org_store = org_store or def_org
        drive_store = drive_store or def_drv

    seen: set[tuple[str, str, str, str, str]] = set()
    sections: list[str] = []

    for m in matches:
        uri = m.group(2)
        ref = decode_drive_reference_uri(uri)
        if ref is None:
            continue
        key = (ref["org_id"], ref["drive_id"], ref["space"], ref["scope_id"], ref["path"])
        if key in seen:
            continue
        seen.add(key)
        if len(seen) > max_files:
            break

        org = org_store.get_organization(ref["org_id"])
        if org is None:
            continue

        # Enforce strict membership & private-channel ACLs when actor is supplied.
        clean_actor = (actor or "").strip() or None
        if clean_actor is not None:
            org_role = org_store.get_org_member_role(ref["org_id"], clean_actor)
            if org_role is None:
                sections.append(
                    f"--- 文件：{org.name} / {ref['space']} / {ref['path']} ---\n"
                    "[无权读取该企业云盘文件：非本组织成员]"
                )
                continue
            if ref["space"] == "channel" and not org_store.can_access_channel(
                ref["scope_id"], clean_actor
            ):
                sections.append(
                    f"--- 文件：{org.name} / {ref['space']} / {ref['path']} ---\n"
                    "[无权读取该企业云盘文件：无该群/频道访问权限]"
                )
                continue

        if ref["drive_id"] != "builtin":
            sections.append(
                f"--- 文件：{org.name} / 外部挂载 / {ref['path']} ---\n"
                "[该文件位于外部挂载存储，请通过工作区文件或下载链接访问]"
            )
            continue

        base = drive_store.builtin_root(ref["org_id"])
        if ref["space"] == "shared":
            space_dir = base / "shared"
        elif ref["space"] == "department":
            space_dir = base / "departments" / _safe_scope_id(ref["scope_id"])
        else:
            space_dir = base / "channels" / _safe_scope_id(ref["scope_id"])

        root_resolved = space_dir.resolve()
        target = (root_resolved / ref["path"]).resolve()
        if not target.is_relative_to(root_resolved) or not target.is_file():
            sections.append(
                f"--- 文件：{org.name} / {ref['space']} / {ref['path']} ---\n[文件不存在或已被移除]"
            )
            continue

        raw = target.read_bytes()
        if len(raw) > _MAX_READ_BYTES:
            raw = raw[:_MAX_READ_BYTES]
        parsed = extract_preview_and_text(target.name, raw, max_chars=max_chars_per_file)
        body = str(parsed["text"] or "").strip()
        if not body:
            if parsed["kind"] == "image":
                body = f"[图片文件：{target.name}（{len(raw)} 字节）]"
            else:
                body = f"[二进制文件或无可提取文本：{target.name}（{len(raw)} 字节）]"
        elif parsed["truncated"]:
            body += "\n...[内容过长已截断]"

        sections.append(
            f"--- 文件：{org.name} / {ref['space']} / {ref['path']} ---\n{body}\n--- 文件结束 ---"
        )

    if not sections:
        return text, None

    frame = "[引用的企业云盘文件 — 只读真实内容，回答时请引用对应文件名与路径]\n\n" + "\n\n".join(
        sections
    )
    return text, frame


__all__ = [
    "decode_drive_reference_uri",
    "encode_drive_reference_uri",
    "format_drive_reference_mention",
    "resolve_org_drive_mentions",
]
